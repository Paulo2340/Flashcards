/* global api, uiIcon */
'use strict';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* ignora */ } },
};

const state = {
  config: null,
  tree: null,
  folder: '',
  expanded: new Set(store.get('expanded', [''])),
  cards: [],
  searchQuery: '',
  card: null, // { path, folder, front, back, tags, ankiId }
  dirty: false,
  saveTimer: null,
  saveChain: Promise.resolve(),
  lastTextarea: null,
  mode: 'split',
};

// ---------- Utilidades de UI ----------
let toastTimer;
function toast(msg, isError) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('error', !!isError);
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), isError ? 6000 : 2600);
}

async function attempt(fn) {
  try { return await fn(); } catch (e) { toast(e.message, true); return undefined; }
}

let modalResolve = null;
function modal({ title, body, actions, onOpen }) {
  return new Promise((resolve) => {
    closeModal(undefined);
    modalResolve = resolve;
    $('modalTitle').textContent = title;
    const mb = $('modalBody');
    mb.innerHTML = '';
    if (typeof body === 'string') mb.innerHTML = body; else if (body) mb.appendChild(body);
    const ma = $('modalActions');
    ma.innerHTML = '';
    for (const a of actions || [{ label: 'OK', value: true, primary: true }]) {
      const b = document.createElement('button');
      b.className = 'btn' + (a.primary ? ' primary' : '') + (a.danger ? ' danger' : '');
      b.textContent = a.label;
      b.onclick = async () => {
        const v = typeof a.value === 'function' ? await a.value() : a.value;
        if (v === false && a.keepOpen) return;
        closeModal(v);
      };
      ma.appendChild(b);
    }
    $('modalBackdrop').classList.remove('hidden');
    if (onOpen) onOpen(mb, ma);
    const first = mb.querySelector('input, select, textarea') || ma.querySelector('.primary');
    if (first) setTimeout(() => first.focus(), 20);
  });
}
function closeModal(value) {
  $('modalBackdrop').classList.add('hidden');
  if (modalResolve) { const r = modalResolve; modalResolve = null; r(value); }
}
function setModalActions(actions) {
  const ma = $('modalActions');
  ma.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = 'btn' + (a.primary ? ' primary' : '');
    b.textContent = a.label;
    b.onclick = () => closeModal(a.value);
    ma.appendChild(b);
  }
}

async function promptText(title, label, value = '') {
  const wrap = document.createElement('div');
  wrap.innerHTML = `<div class="field"><label>${esc(label)}</label><input type="text"></div>`;
  const input = wrap.querySelector('input');
  input.value = value;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); closeModal(input.value.trim()); }
  });
  const r = await modal({
    title, body: wrap,
    actions: [{ label: 'Cancelar', value: null }, { label: 'OK', primary: true, value: () => input.value.trim() }],
    onOpen: () => setTimeout(() => input.select(), 30),
  });
  return r || null;
}

function confirmBox(title, text, okLabel = 'Confirmar', danger = false) {
  return modal({
    title, body: `<p>${text}</p>`,
    actions: [{ label: 'Cancelar', value: false }, { label: okLabel, value: true, primary: !danger, danger }],
  });
}

function renderMd(text, cardDir) {
  if (!text || !text.trim()) return '<p class="empty">vazio</p>';
  try { return api.renderMarkdown(text, cardDir || ''); } catch (e) { return `<pre>${esc(e.message)}</pre>`; }
}

function folderLabel(rel) {
  return rel ? rel.split('/').join(' › ') : (state.tree ? state.tree.name : 'Vault');
}

function applyTheme() {
  const appearance = state.config.appearance === 'classic' ? 'classic' : 'mint';
  document.documentElement.dataset.appearance = appearance;
  $('appearanceStyles').disabled = appearance === 'classic';
  const t = state.config.theme;
  document.documentElement.dataset.theme = (t === 'light' || t === 'dark')
    ? t : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}

// ---------- Inicialização ----------
async function init() {
  state.config = await api.getConfig();
  applyTheme();
  state.mode = state.config.editorMode || 'split';
  const info = await api.vaultInfo();
  if (!info) return showWelcome();
  await showApp();
}

function showWelcome() {
  $('app').classList.add('hidden');
  $('welcome').classList.remove('hidden');
}

async function showApp() {
  $('welcome').classList.add('hidden');
  $('app').classList.remove('hidden');
  const info = await api.vaultInfo();
  $('vaultName').title = info.root + '\n(clique para abrir no Explorer)';
  state.folder = store.get('folder', '');
  $('chkRecursive').checked = store.get('recursive', false);
  setMode(state.mode);
  await refreshTree();
  if (!findNode(state.tree, state.folder)) state.folder = '';
  await selectFolder(state.folder);
  if (store.get('view', 'cards') === 'graph') setView('graph');
}

// ---------- Árvore ----------
function findNode(node, rel) {
  if (!node) return null;
  if (node.path === rel) return node;
  for (const c of node.children) { const r = findNode(c, rel); if (r) return r; }
  return null;
}

async function refreshTree() {
  state.tree = await api.tree();
  renderTree();
}

function renderTree() {
  const root = $('tree');
  root.innerHTML = '';
  root.appendChild(renderNode(state.tree, 0, true));
}

function renderNode(node, depth, isRoot) {
  const wrap = document.createElement('div');
  const row = document.createElement('div');
  row.className = 'node' + (node.path === state.folder ? ' active' : '');
  row.dataset.path = node.path;
  row.tabIndex = 0;
  row.setAttribute('role', 'button');
  row.setAttribute('aria-label', (isRoot ? 'Todos os assuntos' : node.name) + ', ' + node.total + ' cartões');
  row.setAttribute('aria-current', node.path === state.folder ? 'true' : 'false');
  const open = state.expanded.has(node.path) || isRoot;
  const hasKids = node.children.length > 0;
  row.innerHTML = `
    <button class="tw ${open ? 'open' : ''}" tabindex="-1" title="${open ? 'Recolher' : 'Expandir'}" ${hasKids && !isRoot ? '' : 'disabled'}>${hasKids && !isRoot ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>' : ''}</button>
    <span class="folder-icon">${uiIcon(isRoot ? 'layers' : (node.path === state.folder ? 'cap' : 'folder'))}</span>
    <span class="nm">${isRoot ? 'Todos os assuntos' : esc(node.name)}</span>
    <span class="ct">${node.total || ''}</span>
    <span class="acts">
      <button data-a="add" title="Nova subpasta">+</button>
      ${isRoot ? '' : '<button data-a="ren" title="Renomear">✎</button><button data-a="del" title="Excluir">✕</button>'}
    </span>`;
  row.addEventListener('click', (e) => {
    const a = e.target.closest('button') && e.target.closest('button').dataset.a;
    if (a === 'add') return newFolder(node.path);
    if (a === 'ren') return renameFolder(node);
    if (a === 'del') return deleteFolder(node);
    if (e.target.closest('.tw') && hasKids) return toggle(node.path);
    selectFolder(node.path);
  });
  row.addEventListener('dblclick', () => hasKids && !isRoot && toggle(node.path));
  row.addEventListener('keydown', (e) => {
    if (e.target !== row) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectFolder(node.path); }
    if (hasKids && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      if ((e.key === 'ArrowRight') !== open) toggle(node.path);
    }
  });

  // arrastar e soltar
  if (!isRoot) {
    row.draggable = true;
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('application/x-folder', node.path);
      e.dataTransfer.effectAllowed = 'move';
    });
  }
  row.addEventListener('dragover', (e) => {
    const t = e.dataTransfer.types;
    if (t.includes('application/x-card') || t.includes('application/x-folder')) {
      e.preventDefault();
      row.classList.add('drop');
    }
  });
  row.addEventListener('dragleave', () => row.classList.remove('drop'));
  row.addEventListener('drop', async (e) => {
    e.preventDefault();
    row.classList.remove('drop');
    const card = e.dataTransfer.getData('application/x-card');
    const folder = e.dataTransfer.getData('application/x-folder');
    if (card) await moveCardTo(card, node.path);
    else if (folder && folder !== node.path) {
      await attempt(async () => {
        await api.moveFolder(folder, node.path);
        state.expanded.add(node.path);
        await refreshTree();
        await reloadList();
      });
    }
  });

  wrap.appendChild(row);
  if (hasKids && open) {
    const kids = document.createElement('div');
    kids.className = isRoot ? '' : 'children';
    for (const c of node.children) kids.appendChild(renderNode(c, depth + 1, false));
    wrap.appendChild(kids);
  }
  return wrap;
}

function toggle(rel) {
  if (state.expanded.has(rel)) state.expanded.delete(rel); else state.expanded.add(rel);
  store.set('expanded', [...state.expanded]);
  renderTree();
}

async function newFolder(parent) {
  const name = await promptText('Nova pasta', parent ? `Dentro de "${folderLabel(parent)}"` : 'Nome do assunto');
  if (!name) return;
  await attempt(async () => {
    const rel = await api.createFolder(parent, name);
    state.expanded.add(parent);
    store.set('expanded', [...state.expanded]);
    await refreshTree();
    await selectFolder(rel);
  });
}

async function renameFolder(node) {
  const name = await promptText('Renomear pasta', 'Novo nome', node.name);
  if (!name || name === node.name) return;
  await attempt(async () => {
    await flushSave();
    const rel = await api.renameFolder(node.path, name);
    const wasInside = state.folder === node.path || state.folder.startsWith(node.path + '/');
    if (wasInside) state.folder = rel + state.folder.slice(node.path.length);
    if (state.card && (state.card.folder === node.path || state.card.folder.startsWith(node.path + '/'))) {
      state.card.folder = rel + state.card.folder.slice(node.path.length);
      state.card.path = state.card.folder + '/' + state.card.path.split('/').pop();
    }
    await refreshTree();
    await selectFolder(state.folder, true);
  });
}

async function deleteFolder(node) {
  const ok = await confirmBox(
    'Excluir pasta',
    `A pasta <b>${esc(node.name)}</b> e seus <b>${node.total}</b> cartão(ões) serão enviados para a Lixeira do Windows.`,
    'Mover para a Lixeira', true
  );
  if (!ok) return;
  await attempt(async () => {
    await flushSave();
    if (state.card && (state.card.folder === node.path || state.card.folder.startsWith(node.path + '/'))) closeEditor();
    await api.deleteFolder(node.path);
    if (state.folder === node.path || state.folder.startsWith(node.path + '/')) state.folder = node.path.split('/').slice(0, -1).join('/');
    await refreshTree();
    await selectFolder(state.folder);
  });
}

async function selectFolder(rel, keepCard) {
  state.folder = rel;
  state.searchQuery = '';
  $('searchInput').value = '';
  store.set('folder', rel);
  // expande os ancestrais
  const parts = rel ? rel.split('/') : [];
  for (let i = 0; i < parts.length; i++) state.expanded.add(parts.slice(0, i).join('/'));
  renderTree();
  await reloadList();
  if (!keepCard && state.card && !state.cards.some((c) => c.path === state.card.path)) {
    await leaveCard();
    closeEditor();
  }
}

// ---------- Lista de cartões ----------
async function reloadList() {
  if (state.searchQuery) {
    state.cards = await api.search(state.searchQuery);
    $('listTitle').textContent = `Busca: "${state.searchQuery}"`;
  } else {
    const recursive = $('chkRecursive').checked;
    state.cards = await api.listCards(state.folder, recursive);
    $('listTitle').textContent = folderLabel(state.folder);
  }
  renderList();
  $('listTitle').title = $('listTitle').textContent;
}

function renderList() {
  const box = $('cards');
  $('cardCount').textContent = `${state.cards.length} ${state.cards.length === 1 ? 'cartão' : 'cartões'}`;
  box.innerHTML = '';
  if (!state.cards.length) {
    box.innerHTML = `<div class="empty-list">${state.searchQuery ? 'Nada encontrado.' : 'Nenhum cartão aqui.<br>Clique em “+ Cartão”.'}</div>`;
    return;
  }
  const showFolder = state.searchQuery || $('chkRecursive').checked;
  for (const c of state.cards) box.appendChild(renderCardItem(c, showFolder));
}

function renderCardItem(c, showFolder) {
  const el = document.createElement('div');
  el.className = 'card-item' + (state.card && state.card.path === c.path ? ' active' : '');
  el.dataset.path = c.path;
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', c.front.replace(/[#*$`]/g, '').slice(0, 160) || 'Cartão vazio');
  el.draggable = true;
  const meta = [];
  if (showFolder) meta.push(`<span>${esc(folderLabel(c.folder))}</span>`);
  if (c.ankiId) meta.push('<span class="anki" title="Sincronizado com o Anki"><span class="anki-dot"></span>Anki</span>');
  if (c.tags && c.tags.length) meta.push(`<span>#${c.tags.map(esc).join(' #')}</span>`);
  el.innerHTML = (meta.length ? `<div class="meta">${meta.join('')}</div>` : '') + `<div class="md">${renderMd(c.front, c.folder)}</div>`;
  el.addEventListener('click', () => openCard(c.path));
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCard(c.path); }
  });
  el.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('application/x-card', c.path);
    e.dataTransfer.effectAllowed = 'move';
  });
  return el;
}

function updateListItem(card, oldPath) {
  const idx = state.cards.findIndex((c) => c.path === (oldPath || card.path));
  const showFolder = state.searchQuery || $('chkRecursive').checked;
  const el = $('cards').querySelector(`[data-path="${CSS.escape(oldPath || card.path)}"]`);
  if (idx >= 0) state.cards[idx] = card;
  if (el) el.replaceWith(renderCardItem(card, showFolder));
}

function markActive() {
  for (const el of $('cards').querySelectorAll('.card-item')) {
    el.classList.toggle('active', !!state.card && el.dataset.path === state.card.path);
  }
}

async function moveCardTo(path, dest) {
  await attempt(async () => {
    await flushSave();
    const newPath = await api.moveCard(path, dest);
    if (state.card && state.card.path === path) {
      state.card.path = newPath;
      state.card.folder = dest;
      updateCrumbs();
    }
    await refreshTree();
    await reloadList();
    markActive();
    toast('Cartão movido para ' + folderLabel(dest));
  });
}

// ---------- Editor ----------
function setMode(mode) {
  state.mode = mode;
  $('sides').className = 'sides mode-' + mode;
  for (const b of $('modeSeg').querySelectorAll('button')) {
    b.classList.toggle('on', b.dataset.mode === mode);
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  }
  if (state.config.editorMode !== mode) {
    state.config.editorMode = mode;
    api.setConfig({ editorMode: mode });
  }
}

function updateCrumbs() {
  if (!state.card) return;
  const name = state.card.path ? state.card.path.split('/').pop().replace(/\.md$/i, '') : 'novo cartão';
  $('crumbs').innerHTML = `${esc(folderLabel(state.card.folder))} › <b>${esc(name)}</b>`;
  $('crumbs').title = state.card.path || '';
}

function updatePreviews() {
  if (!state.card) return;
  $('frontPreview').innerHTML = renderMd($('frontInput').value, state.card.folder);
  $('backPreview').innerHTML = renderMd($('backInput').value, state.card.folder);
}

async function openCard(path) {
  if (typeof graph !== 'undefined' && graph.active) setView('cards');
  if (state.card && state.card.path === path) return;
  await leaveCard();
  const card = await attempt(() => api.readCard(path));
  if (!card) return;
  state.card = card;
  state.dirty = false;
  $('emptyEditor').classList.add('hidden');
  $('editorInner').classList.remove('hidden');
  $('frontInput').value = card.front;
  $('backInput').value = card.back;
  $('tagsInput').value = (card.tags || []).join(' ');
  $('saveState').textContent = '';
  updateCrumbs();
  updatePreviews();
  markActive();
}

function closeEditor() {
  state.card = null;
  state.dirty = false;
  $('editorInner').classList.add('hidden');
  $('emptyEditor').classList.remove('hidden');
  markActive();
}

// Ao sair de um cartão: salva; se estiver completamente vazio, descarta
async function leaveCard() {
  if (!state.card) return;
  await flushSave();
  const c = state.card;
  if (c.path && !$('frontInput').value.trim() && !$('backInput').value.trim() && !c.ankiId) {
    await attempt(() => api.deleteCard(c.path));
    state.cards = state.cards.filter((x) => x.path !== c.path);
    renderList();
    refreshTree();
  }
}

async function newCard() {
  if (typeof graph !== 'undefined' && graph.active) setView('cards');
  await leaveCard();
  const folder = state.searchQuery ? '' : state.folder;
  if (state.searchQuery) { state.searchQuery = ''; $('searchInput').value = ''; }
  const card = await attempt(() => api.saveCard({ folder, front: '', back: '', tags: [] }));
  if (!card) return;
  state.card = null;
  await reloadList();
  await openCard(card.path);
  refreshTree();
  $('frontInput').focus();
}

function scheduleSave() {
  state.dirty = true;
  $('saveState').textContent = 'editando…';
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => queueSave(), 700);
}

function queueSave() {
  clearTimeout(state.saveTimer);
  state.saveTimer = null;
  if (!state.card || !state.dirty) return state.saveChain;
  const card = state.card;
  state.dirty = false;
  const snapshot = {
    front: $('frontInput').value,
    back: $('backInput').value,
    tags: $('tagsInput').value.split(/[\s,]+/).map((t) => t.replace(/^#/, '')).filter(Boolean),
  };
  state.saveChain = state.saveChain.then(async () => {
    $('saveState').textContent = 'salvando…';
    try {
      const oldPath = card.path;
      const saved = await api.saveCard({ path: card.path, folder: card.folder, ...snapshot });
      card.path = saved.path;
      card.ankiId = saved.ankiId;
      if (state.card === card) {
        $('saveState').textContent = 'salvo';
        updateCrumbs();
      }
      updateListItem(saved, oldPath);
      markActive();
    } catch (e) {
      state.dirty = true;
      $('saveState').textContent = 'erro ao salvar';
      toast(e.message, true);
    }
  });
  return state.saveChain;
}

function flushSave() {
  if (state.saveTimer || state.dirty) return queueSave();
  return state.saveChain;
}

async function deleteCurrentCard() {
  if (!state.card) return;
  const extra = state.card.ankiId ? '<br><small class="muted">A nota correspondente no Anki não será apagada.</small>' : '';
  const ok = await confirmBox('Excluir cartão', 'O cartão será enviado para a Lixeira do Windows.' + extra, 'Excluir', true);
  if (!ok) return;
  clearTimeout(state.saveTimer);
  state.dirty = false;
  await state.saveChain;
  const p = state.card.path;
  await attempt(async () => {
    await api.deleteCard(p);
    closeEditor();
    await reloadList();
    refreshTree();
  });
}

// ---------- Inserção de texto ----------
function activeTextarea() {
  const a = document.activeElement;
  if (a === $('frontInput') || a === $('backInput')) return a;
  return state.lastTextarea || $('frontInput');
}

function insertAt(ta, before, after = '', placeholder = '') {
  ta.focus();
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const sel = ta.value.slice(s, e) || placeholder;
  ta.setRangeText(before + sel + after, s, e, 'end');
  ta.selectionStart = s + before.length;
  ta.selectionEnd = s + before.length + sel.length;
  ta.dispatchEvent(new Event('input'));
}

function insertSnippet(kind) {
  const ta = activeTextarea();
  if (kind === 'inline-math') return insertAt(ta, '$', '$', 'x^2');
  if (kind === 'block-math') {
    const nl = ta.selectionStart > 0 && ta.value[ta.selectionStart - 1] !== '\n' ? '\n' : '';
    return insertAt(ta, nl + '$$\n', '\n$$\n', '\\int_a^b f(x)\\,dx');
  }
  if (kind === 'list') {
    const nl = ta.selectionStart > 0 && ta.value[ta.selectionStart - 1] !== '\n' ? '\n' : '';
    return insertAt(ta, nl + '- ', '', 'item');
  }
  if (kind === 'ordered-list') {
    const nl = ta.selectionStart > 0 && ta.value[ta.selectionStart - 1] !== '\n' ? '\n' : '';
    return insertAt(ta, nl + '1. ', '', 'item');
  }
  if (kind === 'link') return insertAt(ta, '[', '](https://)', 'texto do link');
  if (kind === 'image') return pickImage(ta);
}

function insertImages(ta, names) {
  if (!names || !names.length) return;
  const text = names.map((n) => `![](${n})`).join('\n');
  ta.focus();
  ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
  ta.dispatchEvent(new Event('input'));
}

async function pickImage(ta) {
  const names = await attempt(() => api.pickImages());
  insertImages(ta, names);
}

async function saveImageFiles(ta, files) {
  const names = [];
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue;
    const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
    const name = f.name && f.name !== 'image.png' ? f.name : `colado-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}.${ext}`;
    const buf = new Uint8Array(await f.arrayBuffer());
    const n = await attempt(() => api.saveImage(name, buf));
    if (n) names.push(n);
  }
  insertImages(ta, names);
}

function setupTextarea(ta) {
  ta.addEventListener('focus', () => { state.lastTextarea = ta; });
  ta.addEventListener('input', () => {
    if (!state.card) return;
    clearTimeout(ta._pv);
    ta._pv = setTimeout(updatePreviews, 120);
    scheduleSave();
  });
  ta.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData.files || [])].filter((f) => f.type.startsWith('image/'));
    if (files.length) {
      e.preventDefault();
      saveImageFiles(ta, files);
    }
  });
  ta.addEventListener('dragover', (e) => {
    if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); ta.classList.add('dragover'); }
  });
  ta.addEventListener('dragleave', () => ta.classList.remove('dragover'));
  ta.addEventListener('drop', (e) => {
    ta.classList.remove('dragover');
    const files = [...(e.dataTransfer.files || [])];
    if (files.length) {
      e.preventDefault();
      // posiciona o cursor onde soltou é difícil num textarea; insere na posição atual
      saveImageFiles(ta, files);
    }
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.ctrlKey) {
      e.preventDefault();
      ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    }
  });
}

// ---------- Busca ----------
let searchTimer;
function onSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    state.searchQuery = $('searchInput').value.trim();
    await reloadList();
  }, 200);
}

// ---------- Estudo ----------
const study = { list: [], i: 0, shown: false };
async function startStudy() {
  await flushSave();
  const cards = state.cards.filter((c) => c.front.trim() || c.back.trim());
  if (!cards.length) return toast('Não há cartões nesta pasta para estudar.');
  study.list = cards.slice().sort(() => Math.random() - 0.5);
  study.i = 0;
  $('studyTitle').textContent = state.searchQuery ? `Busca: ${state.searchQuery}` : folderLabel(state.folder);
  $('study').classList.remove('hidden');
  showStudyCard();
}
function showStudyCard() {
  const c = study.list[study.i];
  study.shown = false;
  $('studyCount').textContent = `${study.i + 1} / ${study.list.length}`;
  $('studyFront').innerHTML = renderMd(c.front, c.folder);
  $('studyBack').innerHTML = renderMd(c.back, c.folder);
  $('studyBack').classList.add('hidden');
  $('studyDivider').classList.add('hidden');
  $('btnStudyFlip').textContent = 'Mostrar resposta (Espaço)';
}
function flipStudy() {
  if (!study.shown) {
    study.shown = true;
    $('studyBack').classList.remove('hidden');
    $('studyDivider').classList.remove('hidden');
    $('btnStudyFlip').textContent = 'Próximo (Espaço)';
  } else nextStudy(1);
}
function nextStudy(d) {
  const n = study.i + d;
  if (n >= study.list.length) { closeStudy(); return toast('Fim da revisão!'); }
  if (n < 0) return;
  study.i = n;
  showStudyCard();
}
function closeStudy() { $('study').classList.add('hidden'); }

// ---------- Revisão com o Anki ----------
// O Anki decide quais cartões vencem e calcula a próxima revisão; aqui só mostramos e respondemos.
const EASE_LABEL = { 1: 'De novo', 2: 'Difícil', 3: 'Bom', 4: 'Fácil' };
const review = { deck: null, includeNew: true, items: [], i: 0, shown: false, busy: false, done: 0, stats: {}, learnLater: 0 };

async function openReview() {
  await flushSave();
  let decks;
  try { decks = await api.ankiDueDecks(); } catch (e) { return ankiHelp(e.message); }
  const last = store.get('reviewDeck', null);
  const total = (d) => d.newCount + d.learnCount + d.reviewCount;
  const num = (n, cls) => `<span class="n ${n ? cls : 'zero'}">${n}</span>`;
  const wrap = document.createElement('div');
  wrap.innerHTML = `<p class="muted">Escolha o baralho (inclui os subbaralhos). As respostas vão para o Anki, que agenda a próxima revisão.</p>
    <div class="deck-list deck-pick">
      <label class="hdr"><span></span><span>Baralho</span><span class="n c-new">Novos</span><span class="n c-learn">Apren.</span><span class="n c-review">Revisar</span></label>
      ${decks.map((d) => {
        const depth = d.name.split('::').length - 1;
        return `<label><input type="radio" name="rdeck" value="${esc(d.name)}"><span style="padding-left:${depth * 14}px">${esc(d.name.split('::').pop())}</span>${num(d.newCount, 'c-new')}${num(d.learnCount, 'c-learn')}${num(d.reviewCount, 'c-review')}</label>`;
      }).join('')}
    </div>
    <label style="display:flex;gap:8px;align-items:center;margin-top:10px;font-size:13px"><input type="checkbox" id="rIncludeNew"> Incluir cartões novos (até o limite diário do baralho)</label>`;
  const radios = [...wrap.querySelectorAll('input[name=rdeck]')];
  const pre = radios.find((r) => r.value === last) || radios.find((r, i) => total(decks[i]) > 0) || radios[0];
  if (pre) pre.checked = true;
  wrap.querySelector('#rIncludeNew').checked = store.get('reviewIncludeNew', true);
  radios.forEach((r) => r.addEventListener('dblclick', () => closeModal({ deck: r.value, includeNew: wrap.querySelector('#rIncludeNew').checked })));

  const choice = await modal({
    title: 'Revisar com o Anki',
    body: wrap,
    actions: [
      { label: 'Cancelar', value: null },
      {
        label: 'Começar', primary: true,
        value: () => {
          const r = radios.find((x) => x.checked);
          return r ? { deck: r.value, includeNew: wrap.querySelector('#rIncludeNew').checked } : null;
        },
      },
    ],
    onOpen: () => pre && pre.scrollIntoView({ block: 'nearest' }),
  });
  if (!choice) return;
  store.set('reviewDeck', choice.deck);
  store.set('reviewIncludeNew', choice.includeNew);
  await startReview(choice.deck, choice.includeNew);
}

async function startReview(deck, includeNew) {
  toast('Buscando cartões no Anki…');
  const q = await attempt(() => api.ankiReviewQueue(deck, includeNew, []));
  if (!q) return;
  Object.assign(review, { deck, includeNew, items: q.items, i: 0, done: 0, stats: { 1: 0, 2: 0, 3: 0, 4: 0 }, learnLater: q.learnLater });
  $('reviewTitle').textContent = deck.split('::').join(' › ');
  $('reviewLast').textContent = '';
  $('review').classList.remove('hidden');
  $('toast').classList.add('hidden');
  showReviewCard();
}

function reviewItem() { return review.items[review.i]; }

function updateReviewCounts() {
  const rest = review.items.slice(review.i);
  const cur = reviewItem() ? reviewItem().kind : null;
  const n = (k) => rest.filter((x) => x.kind === k).length;
  const span = (k, cls) => `<span class="${cls}${cur === k ? ' cur' : ''}">${n(k)}</span>`;
  $('reviewCounts').innerHTML = span('new', 'c-new') + span('learn', 'c-learn') + span('review', 'c-review');
}

function setReviewMode(mode) {
  // mode: 'question' | 'answer' | 'done'
  $('reviewCard').classList.toggle('hidden', mode === 'done');
  $('reviewShowBar').classList.toggle('hidden', mode !== 'question');
  $('reviewAnswerBar').classList.toggle('hidden', mode !== 'answer');
  $('reviewDone').classList.toggle('hidden', mode !== 'done');
}

function showReviewCard() {
  const it = reviewItem();
  if (!it) return finishReviewQueue();
  review.shown = false;
  updateReviewCounts();
  $('btnReviewEdit').classList.toggle('hidden', it.source !== 'vault');
  $('reviewFront').innerHTML = it.source === 'vault' ? renderMd(it.front, it.cardDir) : api.renderAnkiHtml(it.questionHtml);
  $('reviewBack').innerHTML = '';
  $('reviewBack').classList.add('hidden');
  $('reviewDivider').classList.add('hidden');
  $('reviewCard').scrollTop = 0;
  setReviewMode('question');
}

function showReviewAnswer() {
  const it = reviewItem();
  if (!it || review.shown) return;
  review.shown = true;
  if (it.source === 'vault') {
    $('reviewBack').innerHTML = renderMd(it.back, it.cardDir);
    $('reviewBack').classList.remove('hidden');
    $('reviewDivider').classList.remove('hidden');
  } else {
    // o HTML de resposta do Anki já inclui a pergunta
    $('reviewFront').innerHTML = api.renderAnkiHtml(it.answerHtml);
  }
  setReviewMode('answer');
}

async function answerReview(ease) {
  const it = reviewItem();
  if (!it || !review.shown || review.busy) return;
  review.busy = true;
  const btns = [...$('reviewAnswerBar').querySelectorAll('button')];
  btns.forEach((b) => { b.disabled = true; });
  try {
    const r = await api.ankiAnswer(it.cardId, ease);
    review.stats[ease]++;
    review.done++;
    $('reviewLast').textContent = `${EASE_LABEL[ease]} → próxima revisão ${r.next}`;
    review.i++;
    showReviewCard();
  } catch (e) {
    toast(e.message, true);
  } finally {
    review.busy = false;
    btns.forEach((b) => { b.disabled = false; });
  }
}

// Fim da fila: pergunta de novo ao Anki (cartões em aprendizado podem ter vencido)
async function finishReviewQueue() {
  const q = await attempt(() => api.ankiReviewQueue(review.deck, review.includeNew, []));
  if (q && q.items.length) {
    review.items = q.items;
    review.i = 0;
    review.learnLater = q.learnLater;
    return showReviewCard();
  }
  if (q) review.learnLater = q.learnLater;
  updateReviewCounts();
  const s = review.stats;
  const later = review.learnLater
    ? `<p>${review.learnLater} cartão(ões) em aprendizado voltam daqui a alguns minutos.</p>
       <button class="btn primary" id="btnReviewAgain">Verificar de novo</button>`
    : '';
  $('reviewDone').innerHTML = `
    <h2>${review.done ? 'Revisão concluída!' : 'Nada para revisar agora'}</h2>
    <p class="muted">${review.done
      ? `${review.done} resposta(s) enviada(s) ao Anki — De novo: ${s[1]} · Difícil: ${s[2]} · Bom: ${s[3]} · Fácil: ${s[4]}`
      : 'Este baralho não tem cartões vencidos no momento.'}</p>
    ${later}
    <button class="btn" id="btnReviewFinish">Fechar</button>`;
  setReviewMode('done');
  $('btnReviewFinish').onclick = closeReview;
  if ($('btnReviewAgain')) $('btnReviewAgain').onclick = () => finishReviewQueue();
}

function closeReview() {
  $('review').classList.add('hidden');
  if (review.done) toast(`${review.done} resposta(s) enviada(s) ao Anki.`);
}

async function editReviewCard() {
  const it = reviewItem();
  if (!it || it.source !== 'vault') return;
  closeReview();
  await selectFolder(it.cardDir);
  await openCard(it.path);
}

// ---------- Anki ----------
let progressOff = null;
function progressBody(text) {
  return `<p id="progText">${esc(text)}</p><div class="progress"><div id="progBar"></div></div><p class="muted" id="progLabel"></p>`;
}
function listenProgress() {
  if (progressOff) progressOff();
  progressOff = api.onAnkiProgress((p) => {
    const bar = $('progBar');
    if (!bar) return;
    bar.style.width = Math.round((p.done / Math.max(1, p.total)) * 100) + '%';
    $('progLabel').textContent = `${p.done}/${p.total} — ${p.label || ''}`;
  });
}
function showReport(title, lines, errors) {
  const errs = errors && errors.length
    ? `<p><b>${errors.length} aviso(s):</b></p><ul>${errors.slice(0, 200).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`
    : '';
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = `<div class="report"><p>${lines.join('<br>')}</p>${errs}</div>`;
  setModalActions([{ label: 'Fechar', value: true, primary: true }]);
}

async function ankiStatus() {
  try {
    const s = await api.ankiStatus();
    toast(`Conectado ao Anki (AnkiConnect v${s.version}, ${s.models.length} tipos de nota).`);
  } catch (e) {
    ankiHelp(e.message);
  }
}

// Só mostra "Anki não encontrado" quando realmente não há conexão;
// os demais erros aparecem com a mensagem que o Anki devolveu.
function ankiHelp(msg) {
  if (!/conectar ao Anki/i.test(msg)) {
    modal({
      title: 'O Anki respondeu com um erro',
      body: `<p>${esc(msg)}</p><p class="muted">O Anki está conectado; o erro aconteceu ao executar o pedido.</p>`,
      actions: [{ label: 'Fechar', value: true, primary: true }],
    });
    return;
  }
  modal({
    title: 'Anki não encontrado',
    body: `<p>${esc(msg)}</p>
      <ol class="muted">
        <li>Abra o Anki.</li>
        <li>Menu <b>Ferramentas › Complementos › Obter complementos…</b></li>
        <li>Digite o código <code>2055492159</code> (AnkiConnect) e reinicie o Anki.</li>
        <li>Deixe o Anki aberto enquanto importa ou envia cartões.</li>
      </ol>`,
    actions: [{ label: 'Fechar', value: true, primary: true }],
  });
}

async function ankiImport() {
  let decks;
  try { decks = await api.ankiDecks(); } catch (e) { return ankiHelp(e.message); }
  const wrap = document.createElement('div');
  const root = (state.config.rootDeck || '').trim();
  wrap.innerHTML = `<p class="muted">Cada baralho vira uma pasta (subbaralhos <code>A::B</code> viram subpastas${root ? `; o prefixo <code>${esc(root)}::</code> é removido` : ''}).
    Cartões já importados antes são atualizados, não duplicados.</p>
    <div style="display:flex;gap:8px;margin-bottom:6px"><button class="btn small" id="selAll">Marcar todos</button><button class="btn small" id="selNone">Desmarcar</button></div>
    <div class="deck-list">${decks.map((d) => {
      const depth = d.name.split('::').length - 1;
      return `<label style="padding-left:${4 + depth * 16}px"><input type="checkbox" value="${esc(d.name)}"> ${esc(d.name.split('::').pop())}<span class="n">${d.total ?? ''}</span></label>`;
    }).join('')}</div>`;
  wrap.querySelector('#selAll').onclick = () => wrap.querySelectorAll('input').forEach((i) => { i.checked = true; });
  wrap.querySelector('#selNone').onclick = () => wrap.querySelectorAll('input').forEach((i) => { i.checked = false; });
  // marcar um baralho marca os subbaralhos
  wrap.querySelectorAll('input').forEach((inp) => inp.addEventListener('change', () => {
    wrap.querySelectorAll('input').forEach((o) => { if (o.value.startsWith(inp.value + '::')) o.checked = inp.checked; });
  }));

  const chosen = await modal({
    title: 'Importar do Anki',
    body: wrap,
    actions: [
      { label: 'Cancelar', value: null },
      { label: 'Importar', primary: true, value: () => [...wrap.querySelectorAll('input:checked')].map((i) => i.value) },
    ],
  });
  if (!chosen || !chosen.length) return;
  // envia só os "topos" (o Anki já inclui subbaralhos na busca)
  const tops = chosen.filter((d) => !chosen.some((o) => d.startsWith(o + '::')));

  await flushSave();
  listenProgress();
  const p = modal({ title: 'Importando do Anki…', body: progressBody('Lendo notas do Anki…'), actions: [] });
  try {
    const r = await api.ankiImport(tops);
    showReport('Importação concluída', [
      `<b>${r.created}</b> cartão(ões) novos, <b>${r.updated}</b> atualizados`,
      `${r.folders} pasta(s), ${r.images} imagem(ns) baixadas`,
    ], r.errors);
  } catch (e) {
    showReport('Erro na importação', [esc(e.message)]);
  }
  await p;
  await refreshTree();
  await reloadList();
  if (state.card) {
    const p2 = state.card.path; state.card = null; await openCard(p2);
  }
}

async function ankiExport(all) {
  const folder = all ? '' : state.folder;
  const root = (state.config.rootDeck || '').trim();
  const example = folder ? (root ? root + '::' : '') + folder.split('/').join('::') : (root || state.config.defaultDeck || 'Flashcards');
  const ok = await confirmBox(
    'Enviar para o Anki',
    `Serão enviados todos os cartões de <b>${esc(all ? 'todo o vault' : folderLabel(folder))}</b> (incluindo subpastas).<br><br>
     As pastas viram baralhos — por exemplo <code>${esc(example)}</code>. Cartões já enviados antes são <b>atualizados</b> no Anki (inclusive se mudaram de pasta).
     As fórmulas vão como MathJax e as imagens são copiadas para a mídia do Anki.`,
    'Enviar'
  );
  if (!ok) return;
  await flushSave();
  listenProgress();
  const p = modal({ title: 'Enviando para o Anki…', body: progressBody('Preparando cartões…'), actions: [] });
  try {
    const r = await api.ankiExport(folder);
    showReport('Envio concluído', [
      `<b>${r.added}</b> cartão(ões) novos, <b>${r.updated}</b> atualizados, ${r.skipped} ignorados`,
      `${r.decks} baralho(s), ${r.images} imagem(ns) enviadas`,
    ], r.errors);
  } catch (e) {
    showReport('Erro no envio', [esc(e.message)]);
  }
  await p;
  await reloadList();
}

// ---------- Configurações ----------
async function openSettings() {
  const c = state.config;
  let models = [];
  try { models = (await api.ankiStatus()).models; } catch (_) { /* Anki fechado */ }
  const info = await api.vaultInfo();
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <div class="field">
      <label>Pasta do vault</label>
      <div style="display:flex;gap:8px"><input id="sVault" readonly style="flex:1"><button class="btn" id="sChange">Trocar…</button></div>
      <small>Onde os cartões (.md) e as imagens (pasta media) ficam guardados.</small>
    </div>
    <div class="field">
      <label for="sAppearance">Aparência</label>
      <select id="sAppearance"><option value="mint">Menta — novo visual</option><option value="classic">Clássica — visual anterior</option></select>
      <small>Você pode voltar à aparência clássica a qualquer momento.</small>
    </div>
    <div class="field">
      <label for="sTheme">Tema</label>
      <select id="sTheme"><option value="system">Seguir o Windows</option><option value="light">Claro</option><option value="dark">Escuro</option></select>
    </div>
    <div class="field">
      <label>Baralho-pai no Anki (opcional)</label>
      <input id="sRoot" placeholder="ex.: Faculdade">
      <small>Se preenchido, a pasta <code>Física/Mecânica</code> vira <code>Faculdade::Física::Mecânica</code>.</small>
    </div>
    <div class="field">
      <label>Baralho para cartões na raiz do vault</label>
      <input id="sDefault">
    </div>
    <div class="field">
      <label>Tipo de nota para cartões novos</label>
      ${models.length
        ? `<select id="sModel"><option value="">Automático (Básico)</option>${models.map((m) => `<option>${esc(m)}</option>`).join('')}</select>`
        : '<input id="sModel" placeholder="Automático (abra o Anki para listar)">'}
      <small>Os dois primeiros campos do tipo de nota recebem Frente e Verso.</small>
    </div>
    <div class="field">
      <label>Endereço do AnkiConnect</label>
      <input id="sUrl">
    </div>`;
  wrap.querySelector('#sVault').value = info.root;
  wrap.querySelector('#sTheme').value = c.theme || 'system';
  wrap.querySelector('#sAppearance').value = c.appearance || 'mint';
  wrap.querySelector('#sRoot').value = c.rootDeck || '';
  wrap.querySelector('#sDefault').value = c.defaultDeck || 'Flashcards';
  wrap.querySelector('#sModel').value = c.ankiModel || '';
  wrap.querySelector('#sUrl').value = c.ankiUrl || 'http://127.0.0.1:8765';
  wrap.querySelector('#sChange').onclick = async () => {
    await flushSave();
    const r = await attempt(() => api.chooseVault());
    if (r) {
      closeModal(null);
      closeEditor();
      state.folder = '';
      store.set('folder', '');
      await showApp();
      toast('Vault aberto: ' + r);
    }
  };
  const res = await modal({
    title: 'Configurações',
    body: wrap,
    actions: [
      { label: 'Cancelar', value: null },
      {
        label: 'Salvar', primary: true,
        value: () => ({
          theme: wrap.querySelector('#sTheme').value,
          appearance: wrap.querySelector('#sAppearance').value,
          rootDeck: wrap.querySelector('#sRoot').value.trim(),
          defaultDeck: wrap.querySelector('#sDefault').value.trim() || 'Flashcards',
          ankiModel: wrap.querySelector('#sModel').value.trim(),
          ankiUrl: wrap.querySelector('#sUrl').value.trim() || 'http://127.0.0.1:8765',
        }),
      },
    ],
  });
  if (!res) return;
  state.config = await api.setConfig(res);
  applyTheme();
  toast('Configurações salvas');
}

// ---------- Eventos ----------
function bind() {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (state.config && state.config.theme === 'system') applyTheme();
  });
  $('btnCreateDefault').onclick = async () => { if (await attempt(() => api.createDefaultVault())) showApp(); };
  $('btnChooseVault').onclick = async () => { if (await attempt(() => api.chooseVault())) showApp(); };
  $('vaultName').onclick = () => api.reveal(state.folder);
  $('vaultName').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); api.reveal(state.folder); } };
  $('btnNewRootFolder').onclick = () => newFolder('');
  $('btnNewCard').onclick = newCard;
  $('btnDeleteCard').onclick = deleteCurrentCard;
  $('chkRecursive').onchange = () => { store.set('recursive', $('chkRecursive').checked); reloadList(); };
  $('searchInput').addEventListener('input', onSearch);
  $('btnSettings').onclick = openSettings;

  for (const b of $('modeSeg').querySelectorAll('button')) b.onclick = () => setMode(b.dataset.mode);

  $('toolbar').addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  $('toolbar').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.wrap) insertAt(activeTextarea(), b.dataset.wrap, b.dataset.close || b.dataset.wrap, 'texto');
    if (b.dataset.insert) insertSnippet(b.dataset.insert);
  });
  $('tagsInput').addEventListener('input', () => state.card && scheduleSave());

  setupTextarea($('frontInput'));
  setupTextarea($('backInput'));

  // Anki
  $('btnAnki').onclick = (e) => {
    e.stopPropagation();
    $('ankiMenu').classList.toggle('hidden');
    $('btnAnki').setAttribute('aria-expanded', String(!$('ankiMenu').classList.contains('hidden')));
  };
  document.addEventListener('click', () => { $('ankiMenu').classList.add('hidden'); $('btnAnki').setAttribute('aria-expanded', 'false'); });
  $('ankiMenu').addEventListener('click', (e) => {
    const a = e.target.closest('button') && e.target.closest('button').dataset.act;
    $('ankiMenu').classList.add('hidden');
    if (a === 'review') openReview();
    if (a === 'import') ankiImport();
    if (a === 'export-folder') ankiExport(false);
    if (a === 'export-all') ankiExport(true);
    if (a === 'status') ankiStatus();
  });

  // Revisão com o Anki
  $('btnReview').onclick = openReview;
  $('btnReviewClose').onclick = closeReview;
  $('btnReviewShow').onclick = showReviewAnswer;
  $('btnReviewEdit').onclick = editReviewCard;
  $('reviewCard').onclick = (e) => { if (!review.shown && !e.target.closest('a')) showReviewAnswer(); };
  for (const b of $('reviewAnswerBar').querySelectorAll('button')) b.onclick = () => answerReview(Number(b.dataset.ease));

  // Estudo
  $('btnStudy').onclick = startStudy;
  $('btnStudyClose').onclick = closeStudy;
  $('btnStudyFlip').onclick = flipStudy;
  $('btnStudyNext').onclick = () => nextStudy(1);
  $('btnStudyPrev').onclick = () => nextStudy(-1);
  $('studyCard').onclick = flipStudy;

  $('modalBackdrop').addEventListener('mousedown', (e) => { if (e.target === $('modalBackdrop') && $('modalActions').children.length) closeModal(null); });

  // Links no preview abrem no navegador
  document.addEventListener('click', (e) => {
    const a = e.target.closest('.md a[href]');
    if (a) { e.preventDefault(); api.openExternal(a.href); }
  });

  document.addEventListener('keydown', (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (!$('review').classList.contains('hidden')) {
      if (!$('modalBackdrop').classList.contains('hidden')) return;
      if (e.key === 'Escape') closeReview();
      else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (review.shown) answerReview(3); else showReviewAnswer(); }
      else if (['1', '2', '3', '4'].includes(e.key)) answerReview(Number(e.key));
      return;
    }
    if (!$('study').classList.contains('hidden')) {
      if (e.key === 'Escape') closeStudy();
      else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flipStudy(); }
      else if (e.key === 'ArrowRight') nextStudy(1);
      else if (e.key === 'ArrowLeft') nextStudy(-1);
      return;
    }
    if (!$('modalBackdrop').classList.contains('hidden')) {
      if (e.key === 'Escape' && $('modalActions').children.length) closeModal(null);
      return;
    }
    if (ctrl && e.key.toLowerCase() === 'n') { e.preventDefault(); newCard(); }
    else if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); $('searchInput').focus(); $('searchInput').select(); }
    else if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); flushSave(); }
    else if (ctrl && e.key.toLowerCase() === 'b' && state.card) { e.preventDefault(); insertAt(activeTextarea(), '**', '**', 'texto'); }
    else if (ctrl && e.key.toLowerCase() === 'i' && state.card) { e.preventDefault(); insertAt(activeTextarea(), '*', '*', 'texto'); }
    else if (ctrl && e.key.toLowerCase() === 'm' && state.card) { e.preventDefault(); insertSnippet(e.shiftKey ? 'block-math' : 'inline-math'); }
    else if (e.key === 'Escape' && document.activeElement === $('searchInput')) { $('searchInput').value = ''; onSearch(); }
  });

  // Ao voltar para a janela, recarrega (o vault pode ter sido editado por fora)
  window.addEventListener('focus', async () => {
    if ($('app').classList.contains('hidden')) return;
    await refreshTree().catch(() => {});
    if (!state.dirty) await reloadList().catch(() => {});
  });
  window.addEventListener('beforeunload', () => { if (state.dirty) queueSave(); });
}

bind();
init().catch((e) => toast(e.message, true));
