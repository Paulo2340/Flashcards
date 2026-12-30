// window.api da versão web.
//
// No desktop, src/preload.js expõe window.api e o processo principal do Electron
// responde usando o disco. Aqui a mesma interface é implementada no navegador:
// o vault (src/main/vault.js) e o Anki (src/main/anki.js) são os mesmos módulos,
// rodando sobre o sistema de arquivos virtual de memfs.js (IndexedDB).
import * as memfs from './memfs.js';
import { Vault } from '../../src/main/vault.js';
import * as anki from '../../src/main/anki.js';
import { render, renderHtmlMath, ASSETS_DIR } from '../../src/shared/markdown.js';
import { exportZip, importEntriesFromFiles, importEntriesFromZip } from './backup.js';
import { createAccount } from './account.js';

const VAULT_ROOT = '/vault';
const TRASH_DIR = '_lixeira';
const CONFIG_KEY = 'flashcards-web:config';
const DEFAULTS = {
  ankiUrl: 'http://127.0.0.1:8765',
  rootDeck: '',
  defaultDeck: 'Flashcards',
  ankiModel: '',
  editorMode: 'edit',
  theme: 'dark',
  appearance: 'mint',
};

let config = { ...DEFAULTS };
let vault = null;
let vaultName = null;
const progressListeners = new Set();

// ---------- Inicialização ----------
const ready = (async () => {
  try { config = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}') }; } catch (_) { /* padrão */ }
  await memfs.init();
  const meta = await memfs.getMeta('vault');
  if (meta && meta.name) openVault(meta.name);
  account.init();
})();

function saveConfig() {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
}
function openVault(name) {
  vault = new Vault(VAULT_ROOT, { deckForFolder: (f) => anki.deckForFolder(f, config) });
  vaultName = name;
}
async function createVault(name, entries) {
  if (entries) await memfs.replaceTree(VAULT_ROOT, entries);
  else await memfs.promises.mkdir(VAULT_ROOT, { recursive: true });
  await memfs.setMeta('vault', { name, created: Date.now() });
  openVault(name);
  // Pede ao navegador para não apagar estes dados quando faltar espaço.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  return name;
}
function requireVault() {
  if (!vault) throw new Error('Nenhum vault aberto');
  return vault;
}
const isTrash = (rel) => rel === TRASH_DIR || rel.startsWith(TRASH_DIR + '/');

// ---------- Backup ----------
function backupZip() {
  const list = memfs.listFiles(VAULT_ROOT).filter((f) => !isTrash(f.path));
  return { name: (vaultName || 'Flashcards') + '.zip', bytes: exportZip(vaultName || 'Flashcards', list) };
}
function downloadBackup() {
  const r = backupZip();
  const url = URL.createObjectURL(new Blob([r.bytes], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = r.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  localStorage.setItem('flashcards-web:lastBackup', String(Date.now()));
  return r.name;
}

// ---------- Conta (sincronização na nuvem) ----------
async function chooseFirstSync(info) {
  return window.modal({
    title: 'Cartões nos dois lugares',
    body: `<p>Sua conta já tem <b>${info.remoteCards}</b> cartão(ões) e este navegador tem <b>${info.localCards}</b>.
      O que fazer com eles?</p>
      <ul class="muted">
        <li><b>Usar os da conta</b>: os cartões deste navegador são trocados pelos da conta. Antes disso, baixamos um backup .zip deles.</li>
        <li><b>Juntar</b>: fica tudo nos dois lugares. Se os dois vaults começaram separados, pode haver cartões com o mesmo número (id), o que atrapalha o envio ao Anki.</li>
        <li><b>Usar os deste navegador</b>: os cartões da conta são trocados pelos daqui.</li>
      </ul>`,
    actions: [
      { label: 'Cancelar (sair)', value: null },
      { label: 'Usar os deste navegador', value: 'local' },
      { label: 'Juntar', value: 'merge' },
      { label: 'Usar os da conta', value: 'remote', primary: true },
    ],
  });
}
const account = createAccount({
  config: window.FLASHCARDS_CONFIG || {},
  memfs,
  root: VAULT_ROOT,
  skip: isTrash,
  ensureVault: async () => { if (!vault) await createVault('Flashcards'); },
  ui: { chooseFirstSync, downloadBackup: async () => { downloadBackup(); } },
});

function call(fn) {
  return async (...args) => {
    await ready;
    return fn(...args);
  };
}

// ---------- Lixeira (pasta oculta _lixeira dentro do vault) ----------
async function moveToTrash(rel) {
  const v = requireVault();
  const src = v.abs(rel);
  if (!memfs.existsSync(src)) throw new Error('Arquivo não encontrado: ' + rel);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const dest = `${VAULT_ROOT}/${TRASH_DIR}/${stamp}/${rel}`;
  await memfs.promises.rename(src, dest);
}

// ---------- Imagens: vaultimg://local/<caminho> vira blob: ----------
const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon',
};
const blobCache = new Map(); // caminho -> { mtime, url }

function findAsset(rel) {
  const direct = `${VAULT_ROOT}/${rel}`;
  if (memfs.fileData(direct)) return direct;
  const name = rel.split('/').pop().toLowerCase();
  const media = `${VAULT_ROOT}/${ASSETS_DIR}/${name}`;
  if (memfs.fileData(media)) return media;
  const hit = memfs.listFiles(VAULT_ROOT).find((f) => f.path.split('/').pop().toLowerCase() === name);
  return hit ? `${VAULT_ROOT}/${hit.path}` : null;
}
function blobUrl(rel) {
  const p = findAsset(rel);
  if (!p) return '';
  const f = memfs.fileData(p);
  const cached = blobCache.get(p);
  if (cached && cached.mtime === f.mtime) return cached.url;
  if (cached) URL.revokeObjectURL(cached.url);
  const ext = p.split('.').pop().toLowerCase();
  const url = URL.createObjectURL(new Blob([f.data], { type: MIME[ext] || 'application/octet-stream' }));
  blobCache.set(p, { mtime: f.mtime, url });
  return url;
}
function withBlobImages(html) {
  return html.replace(/vaultimg:\/\/local\/([^"'\s)]+)/g, (_m, enc) => {
    let rel = enc;
    try { rel = enc.split('/').map(decodeURIComponent).join('/'); } catch (_) { /* mantém */ }
    return blobUrl(rel) || 'data:,';
  });
}

// ---------- Seletores de arquivo ----------
function pickFiles({ accept = '', multiple = false, directory = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    if (directory) input.webkitdirectory = true;
    input.style.display = 'none';
    input.addEventListener('change', () => { resolve([...input.files]); input.remove(); });
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.appendChild(input);
    input.click();
  });
}

async function chooseImportSource() {
  // modal() e confirmBox() são funções globais de src/renderer/js/dialogs.js
  const choice = await window.modal({
    title: 'Importar um vault',
    body: `<p>Escolha a pasta do vault do app desktop (a que tem as subpastas e a pasta <code>media</code>)
      ou um backup <code>.zip</code> baixado daqui.</p>
      <p class="muted">Os cartões passam a ficar guardados neste navegador.</p>`,
    actions: [
      { label: 'Cancelar', value: null },
      { label: 'Arquivo .zip…', value: 'zip' },
      { label: 'Pasta…', value: 'dir', primary: true },
    ],
  });
  if (!choice) return null;
  if (choice === 'zip') {
    const [file] = await pickFiles({ accept: '.zip,application/zip' });
    if (!file) return null;
    return { name: file.name.replace(/\.zip$/i, ''), entries: importEntriesFromZip(new Uint8Array(await file.arrayBuffer())) };
  }
  const list = await pickFiles({ directory: true });
  if (!list.length) return null;
  return importEntriesFromFiles(list);
}

async function hasCards() {
  return !!vault && memfs.listFiles(VAULT_ROOT).some((f) => /\.(md|mapa\.json)$/i.test(f.path) && !f.path.startsWith(TRASH_DIR + '/'));
}

// ---------- Anki ----------
function ankiErrorHint(e) {
  if (!/conectar ao Anki/i.test(e.message)) return e;
  return new Error(
    e.message +
      ` Na versão web, o AnkiConnect também precisa aceitar este site: no Anki, Ferramentas › Complementos › AnkiConnect › Configuração, adicione "${location.origin}" em "webCorsOriginList" e reinicie o Anki.`
  );
}
function withAnki(fn) {
  return call(async (...args) => {
    try { return await fn(...args); } catch (e) { throw ankiErrorHint(e); }
  });
}
function progress(p) {
  for (const cb of progressListeners) cb(p);
}

// ---------- API ----------
const api = {
  ready,
  renderMarkdown: (text, cardDir) => withBlobImages(render(text, { mode: 'preview', cardDir }).html),
  renderAnkiHtml: (html) => renderHtmlMath(html),

  getConfig: call(() => ({ ...config })),
  setConfig: call((patch) => {
    Object.assign(config, patch || {});
    saveConfig();
    return { ...config };
  }),

  chooseVault: call(async () => {
    const src = await chooseImportSource();
    if (!src) return null;
    const cards = src.entries.filter((e) => e.path.toLowerCase().endsWith('.md')).length;
    if (!cards && !(await window.confirmBox('Nenhum cartão encontrado', 'Não há arquivos <code>.md</code> no que foi escolhido. Importar mesmo assim?', 'Importar'))) return null;
    if (await hasCards()) {
      const where = account.status.user ? ' e da sua conta na nuvem' : ' deste navegador';
      const ok = await window.confirmBox(
        'Substituir o vault' + where + '?',
        `Os cartões atuais${where} serão trocados pelos <b>${cards}</b> cartão(ões) de <b>${src.name}</b>. Baixe um backup antes, se quiser guardá-los.`,
        'Substituir', true
      );
      if (!ok) return null;
    }
    return createVault(src.name || 'Flashcards', src.entries);
  }),
  createDefaultVault: call(() => createVault('Flashcards')),
  vaultInfo: call(() => (vault ? { root: vaultName + ' (neste navegador)', name: vaultName } : null)),
  reveal: call(() => true),

  tree: call(async () => {
    const t = await requireVault().tree();
    t.name = vaultName;
    return t;
  }),
  listCards: call((folder, recursive) => requireVault().listCards(folder || '', !!recursive)),
  readCard: call((rel) => requireVault().readCard(rel)),
  saveCard: call((card) => requireVault().saveCard(card)),
  deleteCard: call(async (rel) => { await moveToTrash(rel); return true; }),
  moveCard: call((rel, dest) => requireVault().moveCard(rel, dest || '')),
  createFolder: call((parent, name) => requireVault().createFolder(parent || '', name)),
  renameFolder: call((rel, name) => requireVault().renameFolder(rel, name)),
  moveFolder: call((rel, dest) => requireVault().moveFolder(rel, dest || '')),
  deleteFolder: call(async (rel) => {
    if (!rel) throw new Error('Não é possível excluir a raiz do vault');
    await moveToTrash(rel);
    return true;
  }),
  search: call((q) => requireVault().search(q || '')),

  listMaps: call((folder) => requireVault().listMaps(folder || '')),
  readMap: call((rel) => requireVault().readMap(rel)),
  createMap: call((folder, name, data) => requireVault().createMap(folder || '', name, data)),
  saveMap: call((rel, data) => requireVault().saveMap(rel, data)),
  renameMap: call((rel, name) => requireVault().renameMap(rel, name)),
  moveMap: call((rel, dest) => requireVault().moveMap(rel, dest || '')),
  deleteMap: call(async (rel) => {
    requireVault().mapAbs(rel); // recusa o que não é mapa
    await moveToTrash(rel);
    return true;
  }),

  pickImages: call(async () => {
    const list = await pickFiles({ accept: 'image/*', multiple: true });
    const names = [];
    for (const f of list) names.push(await requireVault().saveAsset(f.name, new Uint8Array(await f.arrayBuffer())));
    return names;
  }),
  saveImage: call((name, bytes) => requireVault().saveAsset(name, bytes)),

  ankiStatus: withAnki(() => anki.status(config)),
  ankiDecks: withAnki(() => anki.listDecks(config)),
  ankiImport: withAnki((decks) => anki.importFromAnki({ vault: requireVault(), settings: config, decks, progress })),
  ankiExport: withAnki((folder) => anki.exportToAnki({ vault: requireVault(), settings: config, folderRel: folder || '', progress })),
  ankiDueDecks: withAnki(() => anki.dueDecks(config)),
  ankiReviewQueue: withAnki((deck, includeNew, exclude) =>
    anki.reviewQueue({ vault, settings: config, deck, includeNew, exclude: exclude || [] })
  ),
  ankiAnswer: withAnki((cardId, ease) => anki.answerCard(config, cardId, ease)),
  onAnkiProgress: (cb) => {
    progressListeners.add(cb);
    return () => progressListeners.delete(cb);
  },

  openExternal: async (url) => {
    if (/^https?:/i.test(url)) window.open(url, '_blank', 'noopener');
    return true;
  },

  // ---------- Só na web: conta e sincronização ----------
  account: {
    get enabled() { return account.status.enabled; },
    get status() { return account.status; },
    onStatus: account.onStatus,
    signInEmail: call((email) => account.signInEmail(email)),
    signInGoogle: call(() => account.signInGoogle()),
    signOut: call((opts) => account.signOut(opts)),
    syncNow: call(() => account.syncNow()),
    pendingCount: call(() => account.pendingCount()),
  },

  // ---------- Só na web: dados, backup e lixeira ----------
  web: {
    onChange: memfs.onChange,
    exportZip: call(() => backupZip()),
    downloadBackup: call(() => downloadBackup()),
    storageInfo: call(async () => {
      const all = memfs.listFiles(VAULT_ROOT);
      const isTrash = (f) => f.path.startsWith(TRASH_DIR + '/');
      const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate().catch(() => null) : null;
      const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted().catch(() => false) : false;
      return {
        name: vaultName,
        cards: all.filter((f) => !isTrash(f) && f.path.endsWith('.md')).length,
        images: all.filter((f) => !isTrash(f) && f.path.startsWith(ASSETS_DIR + '/')).length,
        trash: all.filter((f) => isTrash(f) && /\.(md|mapa\.json)$/i.test(f.path)).length,
        usage: est ? est.usage : null,
        quota: est ? est.quota : null,
        persisted,
      };
    }),
    requestPersist: () => (navigator.storage && navigator.storage.persist ? navigator.storage.persist() : Promise.resolve(false)),
    emptyTrash: call(() => memfs.promises.rm(`${VAULT_ROOT}/${TRASH_DIR}`, { recursive: true, force: true })),
  },
};

window.api = api;
