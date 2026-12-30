const { app, BrowserWindow, ipcMain, dialog, protocol, net, shell, Menu, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { Vault } = require('./vault');
const anki = require('./anki');

// Permite isolar os dados (útil para testes): FLASHCARDS_USERDATA=pasta
const classicConfigPath = path.join(app.getPath('appData'), 'Flashcards', 'config.json');
app.setPath('userData', process.env.FLASHCARDS_USERDATA || path.join(app.getPath('appData'), 'Flashcards Menta'));

protocol.registerSchemesAsPrivileged([
  { scheme: 'vaultimg', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// ---------- Configuração ----------
const configPath = () => path.join(app.getPath('userData'), 'config.json');
const DEFAULTS = {
  vaultPath: null,
  ankiUrl: 'http://127.0.0.1:8765',
  rootDeck: '',
  defaultDeck: 'Flashcards',
  ankiModel: '',
  editorMode: 'edit',
  theme: 'dark',
  appearance: 'mint',
};
let config = { ...DEFAULTS };

function loadConfig() {
  try {
    config = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(configPath(), 'utf8')) };
  } catch (_) {
    config = { ...DEFAULTS };
    // A nova edição reaproveita o vault, sem alterar as preferências da antiga.
    if (!process.env.FLASHCARDS_USERDATA) {
      try {
        const classic = JSON.parse(fs.readFileSync(classicConfigPath, 'utf8'));
        config = { ...DEFAULTS, ...classic, appearance: 'mint', theme: 'dark', editorMode: 'edit' };
      } catch (_) { /* primeira execução sem a edição clássica */ }
    }
  }
}
function saveConfig() {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

let vault = null;
async function openVault(p) {
  const v = new Vault(p, { deckForFolder: (f) => anki.deckForFolder(f, config) });
  await v.ensure();
  vault = v;
  config.vaultPath = v.root;
  saveConfig();
  return v.root;
}
function requireVault() {
  if (!vault) throw new Error('Nenhum vault aberto');
  return vault;
}

// ---------- Janela ----------
let win;
function chromeColors() {
  const dark = config.theme === 'dark' || (config.theme !== 'light' && nativeTheme.shouldUseDarkColors);
  // Mesmas cores e altura da barra do topo (src/renderer/styles/tokens.css)
  const classic = config.appearance === 'classic';
  const color = dark ? (classic ? '#1c1f24' : '#131c23') : (classic ? '#ffffff' : '#e9f1ee');
  return { color, symbolColor: dark ? '#edf3f5' : '#263c35', height: 55 };
}
function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 900,
    minHeight: 560,
    title: 'Flashcards Menta',
    show: process.env.FLASHCARDS_UI_VERIFY !== '1',
    backgroundColor: chromeColors().color,
    titleBarStyle: 'hidden',
    titleBarOverlay: chromeColors(),
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // links externos abrem no navegador padrão
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });
  win.webContents.session.setSpellCheckerLanguages(['pt-BR', 'en-US']);
  nativeTheme.on('updated', () => { if (!win.isDestroyed()) win.setTitleBarOverlay(chromeColors()); });
}

// ---------- IPC ----------
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  });
}

function registerIpc() {
  handle('config:get', () => ({ ...config }));
  handle('config:set', (patch) => {
    Object.assign(config, patch || {});
    saveConfig();
    if (win && !win.isDestroyed()) win.setTitleBarOverlay(chromeColors());
    return { ...config };
  });

  handle('vault:choose', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Escolha (ou crie) a pasta do vault',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return openVault(r.filePaths[0]);
  });
  handle('vault:createDefault', () => openVault(path.join(app.getPath('documents'), 'Flashcards Vault')));
  handle('vault:info', () => (vault ? { root: vault.root, name: path.basename(vault.root) } : null));
  handle('vault:reveal', (rel) => shell.openPath(requireVault().abs(rel || '')));

  handle('vault:tree', () => requireVault().tree());
  handle('vault:listCards', (folder, recursive) => requireVault().listCards(folder || '', !!recursive));
  handle('vault:readCard', (rel) => requireVault().readCard(rel));
  handle('vault:saveCard', (card) => requireVault().saveCard(card));
  handle('vault:deleteCard', async (rel) => {
    await shell.trashItem(requireVault().abs(rel));
    return true;
  });
  handle('vault:moveCard', (rel, dest) => requireVault().moveCard(rel, dest || ''));
  handle('vault:createFolder', (parent, name) => requireVault().createFolder(parent || '', name));
  handle('vault:renameFolder', (rel, name) => requireVault().renameFolder(rel, name));
  handle('vault:moveFolder', (rel, dest) => requireVault().moveFolder(rel, dest || ''));
  handle('vault:deleteFolder', async (rel) => {
    if (!rel) throw new Error('Não é possível excluir a raiz do vault');
    await shell.trashItem(requireVault().abs(rel));
    return true;
  });
  handle('map:list', (folder) => requireVault().listMaps(folder || ''));
  handle('map:read', (rel) => requireVault().readMap(rel));
  handle('map:create', (folder, name, data) => requireVault().createMap(folder || '', name, data));
  handle('map:save', (rel, data) => requireVault().saveMap(rel, data));
  handle('map:rename', (rel, name) => requireVault().renameMap(rel, name));
  handle('map:move', (rel, dest) => requireVault().moveMap(rel, dest || ''));
  handle('map:delete', async (rel) => {
    await shell.trashItem(requireVault().mapAbs(rel));
    return true;
  });
  handle('vault:search', (q) => requireVault().search(q || ''));

  handle('image:pick', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Inserir imagem',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'] }],
    });
    if (r.canceled) return [];
    const names = [];
    for (const f of r.filePaths) names.push(await requireVault().saveAsset(path.basename(f), fs.readFileSync(f)));
    return names;
  });
  handle('image:save', (name, bytes) => requireVault().saveAsset(name, Buffer.from(bytes)));

  handle('anki:status', () => anki.status(config));
  handle('anki:decks', () => anki.listDecks(config));
  handle('anki:import', (decks) =>
    anki.importFromAnki({ vault: requireVault(), settings: config, decks, progress: (p) => win.webContents.send('anki:progress', p) })
  );
  handle('anki:export', (folder) =>
    anki.exportToAnki({ vault: requireVault(), settings: config, folderRel: folder || '', progress: (p) => win.webContents.send('anki:progress', p) })
  );

  handle('anki:dueDecks', () => anki.dueDecks(config));
  handle('anki:reviewQueue', (deck, includeNew, exclude) =>
    anki.reviewQueue({ vault, settings: config, deck, includeNew, exclude: exclude || [] })
  );
  handle('anki:answer', (cardId, ease) => anki.answerCard(config, cardId, ease));

  handle('app:openExternal', (url) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return true;
  });
}

// ---------- Protocolo de imagens do vault ----------
function registerProtocol() {
  protocol.handle('vaultimg', async (request) => {
    try {
      if (!vault) return new Response('sem vault', { status: 404 });
      const u = new URL(request.url);
      const rel = decodeURIComponent(u.pathname.replace(/^\/+/, ''));
      let abs = vault.abs(rel);
      if (!fs.existsSync(abs)) {
        const found = await vault.findFile(path.basename(rel));
        if (!found) return new Response('não encontrado', { status: 404 });
        abs = found;
      }
      return net.fetch(pathToFileURL(abs).toString());
    } catch (e) {
      return new Response(String(e.message), { status: 400 });
    }
  });
}

// ---------- Ciclo de vida ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    loadConfig();
    if (config.vaultPath && fs.existsSync(config.vaultPath)) {
      try { await openVault(config.vaultPath); } catch (_) { vault = null; }
    }
    Menu.setApplicationMenu(null);
    registerProtocol();
    registerIpc();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
