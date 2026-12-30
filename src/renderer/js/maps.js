/* global api, $, esc, uiIcon, state, store, attempt, toast, modal, closeModal, setModalActions, confirmBox, promptText, renderMd, folderLabel, cardLabel, setView, selectFolder, openCard, refreshTree, reloadList, runStudy, renderMap, clearMapStage, fitMap, focusMapNode, mapFreeSpot, mapBounds, mapForest, closeLinkBox */
// Mapas mentais: lista da pasta, abrir, salvar e colocar cartões. O desenho fica em map-canvas.js.
'use strict';

const maps = {
  list: [],
  cards: new Map(), // id do cartão -> [cartões] (o normal é um só; ids repetidos vêm de vaults juntados)
  open: null, // { path, folder, name, mtime, data: { nodes, links } }
  dirty: false,
  saveTimer: null,
  saveChain: Promise.resolve(),
  loading: 0,
  undo: [],
  redo: [],
  quiz: false,
  revealed: new Set(), // ligações já reveladas no modo "Testar"
};

const newMapId = () => Math.random().toString(36).slice(2, 10);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ---------- Cartões do mapa ----------
function cardOfNode(n) {
  if (!n || n.type !== 'card') return null;
  const found = maps.cards.get(n.card) || [];
  return found.find((c) => c.path === n.path) || found[0] || null;
}
function nodeOfCard(card) {
  if (!maps.open) return null;
  return maps.open.data.nodes.find((n) => {
    const c = cardOfNode(n);
    return !!c && c.path === card.path;
  }) || null;
}
function nodeTitle(n) {
  if (n.type === 'note') return cardLabel(n.text).replace('Cartão vazio', 'Nota vazia');
  const c = cardOfNode(n);
  return c ? cardLabel(c.front) : n.title || 'Cartão não encontrado';
}

// ---------- Lista de mapas ----------
async function refreshMapsPane() {
  const turn = ++maps.loading;
  await maps.saveChain;
  const [list, cards] = await Promise.all([api.listMaps(state.folder), api.listCards('', true)]);
  if (turn !== maps.loading) return; // outra atualização começou depois
  maps.list = list;
  maps.cards = new Map();
  for (const c of cards) {
    if (c.id === null) continue;
    if (!maps.cards.has(c.id)) maps.cards.set(c.id, []);
    maps.cards.get(c.id).push(c);
  }
  renderMapList();
  if (!maps.open) return renderMap();

  // O mapa aberto pode ter mudado por fora (outro programa, outra aba ou a nuvem)
  const m = maps.open;
  if (!maps.dirty) {
    const fresh = await api.readMap(m.path).catch(() => null);
    if (turn !== maps.loading || maps.open !== m) return;
    if (!fresh) {
      closeMap();
      toast(`O mapa “${m.name}” não está mais disponível`, true);
      return;
    }
    if (!maps.dirty && fresh.mtime !== m.mtime && JSON.stringify(fresh.data) !== JSON.stringify(m.data)) {
      m.data = fresh.data;
      maps.undo = [];
      maps.redo = [];
    }
    if (!maps.dirty) m.mtime = fresh.mtime;
  }
  renderMap();
}

function renderMapList() {
  const box = $('mapList');
  box.innerHTML = '';
  if (!maps.list.length) {
    box.innerHTML = `<div class="empty-list">Nenhum mapa ${state.folder ? 'nesta pasta' : 'ainda'}. Crie o primeiro em “Novo mapa”.</div>`;
    return;
  }
  for (const m of maps.list) box.appendChild(renderMapItem(m));
}

function renderMapItem(m) {
  const el = document.createElement('div');
  const isOpen = !!maps.open && maps.open.path === m.path;
  el.className = 'map-item' + (isOpen ? ' active' : '');
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', 'Mapa ' + m.name);
  el.setAttribute('aria-current', String(isOpen));
  const info = m.broken ? 'arquivo danificado' : `${plural(m.cards, 'cartão', 'cartões')} · ${plural(m.links, 'ligação', 'ligações')}`;
  const act = (a, label, icon) => `<button data-a="${a}" title="${label}" aria-label="${label}">${uiIcon(icon)}</button>`;
  el.innerHTML = `
    <span class="folder-icon">${uiIcon('map')}</span>
    <span class="map-item-text"><span class="nm" title="${esc(m.name)}">${esc(m.name)}</span>
      <small>${m.folder !== state.folder ? esc(folderLabel(m.folder)) + ' · ' : ''}${info}</small></span>
    <span class="acts">${act('ren', 'Renomear', 'edit')}${m.broken ? '' : act('dup', 'Duplicar', 'copy')}${act('del', 'Excluir', 'trash')}</span>`;
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return openMap(m.path);
    if (b.dataset.a === 'ren') return renameMap(m);
    if (b.dataset.a === 'dup') return duplicateMap(m);
    return deleteMap(m);
  });
  el.addEventListener('keydown', (e) => {
    if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openMap(m.path); }
  });
  el.draggable = true;
  el.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('application/x-map', m.path);
    e.dataTransfer.effectAllowed = 'move';
  });
  return el;
}

// ---------- Abrir, criar, renomear, mover, excluir ----------
async function openMap(path, quiet) {
  if (maps.open && maps.open.path === path) return;
  await flushMap();
  let m;
  try { m = await api.readMap(path); } catch (e) {
    if (!quiet) toast(e.message, true);
    return;
  }
  closeMap();
  maps.open = m;
  store.set('map', path);
  $('mapSaveState').textContent = '';
  renderMapList();
  renderMap();
  fitMap();
}

function closeMap() {
  clearTimeout(maps.saveTimer);
  maps.saveTimer = null;
  maps.dirty = false;
  maps.open = null;
  maps.undo = [];
  maps.redo = [];
  maps.revealed.clear();
  setMapQuiz(false);
  clearMapStage();
  renderMapList();
  renderMap();
}

async function newMap() {
  const name = await promptText('Novo mapa mental', `Nome do mapa, em “${folderLabel(state.folder)}”`);
  if (!name) return;
  const m = await attempt(() => api.createMap(state.folder, name));
  if (!m) return;
  await openMap(m.path);
  await attempt(refreshMapsPane);
  refreshTree();
}

async function renameMap(m) {
  const name = await promptText('Renomear mapa', 'Novo nome', m.name);
  if (!name || name === m.name) return;
  await relocateMap(m.path, () => api.renameMap(m.path, name));
}

async function moveMapTo(path, folder) {
  if (await relocateMap(path, () => api.moveMap(path, folder))) toast('Mapa movido para ' + folderLabel(folder));
}

async function relocateMap(path, fn) {
  return attempt(async () => {
    await flushMap();
    remapOpenMap(path, await fn());
    await refreshMapsPane();
    refreshTree();
    return true;
  });
}

// Uma pasta (ou o próprio mapa) mudou de lugar: o mapa aberto acompanha
function remapOpenMap(from, to) {
  const m = maps.open;
  if (!m || (m.path !== from && !m.path.startsWith(from + '/'))) return;
  m.path = to + m.path.slice(from.length);
  m.folder = m.path.split('/').slice(0, -1).join('/');
  m.name = m.path.split('/').pop().replace(/\.mapa\.json$/i, '');
  store.set('map', m.path);
}

async function duplicateMap(m) {
  await attempt(async () => {
    await flushMap();
    const { data } = await api.readMap(m.path);
    const taken = new Set((await api.listMaps(m.folder)).filter((x) => x.folder === m.folder).map((x) => x.name.toLowerCase()));
    let name = m.name + ' (cópia)';
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${m.name} (cópia ${i})`;
    const copy = await api.createMap(m.folder, name, data);
    await openMap(copy.path);
    await refreshMapsPane();
    refreshTree();
  });
}

async function deleteMap(m) {
  const ok = await confirmBox('Excluir mapa',
    `O mapa <b>${esc(m.name)}</b> será enviado para a Lixeira do Windows.<br><small class="muted">Os cartões que estão nele continuam nas pastas.</small>`, 'Excluir', true);
  if (!ok) return;
  await attempt(async () => {
    await flushMap();
    await api.deleteMap(m.path);
    if (maps.open && maps.open.path === m.path) closeMap();
    await refreshMapsPane();
    refreshTree();
  });
}

// ---------- Alterar, desfazer e salvar ----------
function pushMapUndo() {
  maps.undo.push(JSON.stringify(maps.open.data));
  if (maps.undo.length > 100) maps.undo.shift();
  maps.redo = [];
}
function editMap(fn) {
  pushMapUndo();
  fn(maps.open.data);
  renderMap();
  mapChanged();
}
function stepMapHistory(from, to) {
  if (!maps.open || !from.length) return;
  closeLinkBox();
  to.push(JSON.stringify(maps.open.data));
  maps.open.data = JSON.parse(from.pop());
  renderMap();
  mapChanged();
}
const undoMap = () => stepMapHistory(maps.undo, maps.redo);
const redoMap = () => stepMapHistory(maps.redo, maps.undo);

function mapChanged() {
  maps.dirty = true;
  $('mapSaveState').textContent = 'Editando…';
  updateMapTools();
  clearTimeout(maps.saveTimer);
  maps.saveTimer = setTimeout(queueMapSave, 600);
}

function queueMapSave() {
  clearTimeout(maps.saveTimer);
  maps.saveTimer = null;
  const m = maps.open;
  if (!m || !maps.dirty) return maps.saveChain;
  maps.dirty = false;
  const data = JSON.parse(JSON.stringify(m.data));
  maps.saveChain = maps.saveChain.then(async () => {
    try {
      m.mtime = (await api.saveMap(m.path, data)).mtime;
      if (maps.open === m && !maps.dirty) $('mapSaveState').textContent = 'Salvo';
      const item = maps.list.find((x) => x.path === m.path);
      if (item) {
        item.cards = data.nodes.filter((n) => n.type === 'card').length;
        item.links = data.links.length;
        renderMapList();
      }
    } catch (e) {
      if (maps.open === m) {
        maps.dirty = true;
        $('mapSaveState').textContent = 'Erro ao salvar';
      }
      toast(e.message, true);
    }
  });
  return maps.saveChain;
}
const flushMap = () => (maps.dirty ? queueMapSave() : maps.saveChain);

function updateMapTools() {
  $('mapUndo').disabled = !maps.undo.length;
  $('mapRedo').disabled = !maps.redo.length;
  const d = maps.open && maps.open.data;
  $('mapStudy').disabled = !d || !d.nodes.some(cardOfNode);
  $('mapQuiz').disabled = !d || !d.links.some((l) => l.label);
  $('mapArrange').disabled = !d || d.nodes.length < 2;
}

// ---------- Colocar cartões ----------
const NODE_STEP = { x: 380, y: 200 };

async function addCardsToMap(cards, at) {
  const m = maps.open;
  if (!m) return toast('Abra ou crie um mapa para colocar o cartão');
  const fresh = cards.filter((c) => !nodeOfCard(c));
  if (!fresh.length) {
    if (!cards.length) return toast('Não há cartões aqui para adicionar');
    focusMapNode(nodeOfCard(cards[0]).id);
    return toast(cards.length === 1 ? 'Este cartão já está no mapa' : 'Esses cartões já estão no mapa');
  }
  // Um .md escrito à mão pode não ter id; salvar o cartão dá um a ele
  let numbered = false;
  for (let i = 0; i < fresh.length; i++) {
    if (fresh[i].id !== null) continue;
    const saved = await attempt(() => api.saveCard({ path: fresh[i].path }));
    if (!saved) return;
    fresh[i] = saved;
    numbered = true;
  }
  if (numbered) await reloadList();
  if (maps.open !== m) return;

  const cols = Math.ceil(Math.sqrt(fresh.length));
  const rows = Math.ceil(fresh.length / cols);
  let origin = at;
  if (!origin && fresh.length === 1) origin = mapFreeSpot();
  if (!origin) {
    const b = mapBounds();
    origin = b ? { x: (b.x0 + b.x1) / 2, y: b.y1 + 60 + (rows * NODE_STEP.y) / 2 } : { x: 0, y: 0 };
  }
  editMap((d) => {
    fresh.forEach((c, i) => d.nodes.push({
      id: newMapId(), type: 'card', card: c.id, path: c.path, title: cardLabel(c.front),
      x: origin.x + ((i % cols) - (cols - 1) / 2) * NODE_STEP.x,
      y: origin.y + (Math.floor(i / cols) - (rows - 1) / 2) * NODE_STEP.y,
    }));
  });
  if (fresh.length > 1) {
    fitMap();
    toast(`${fresh.length} cartões adicionados ao mapa`);
  }
}

async function addFolderToMap(folder, at) {
  const cards = await attempt(() => api.listCards(folder, true));
  if (cards) await addManyToMap(cards, at);
}
async function addManyToMap(cards, at) {
  if (cards.length > 60 && !(await confirmBox('Adicionar muitos cartões', `Colocar <b>${cards.length}</b> cartões neste mapa? Mapas menores são mais fáceis de estudar.`, 'Adicionar'))) return;
  await addCardsToMap(cards, at);
}

async function newMapCard() {
  const folder = state.searchQuery ? maps.open.folder : state.folder;
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <div class="field"><label for="mcFront">Frente</label><textarea id="mcFront" rows="3" placeholder="Pergunta…"></textarea></div>
    <div class="field"><label for="mcBack">Verso</label><textarea id="mcBack" rows="5" placeholder="Resposta…"></textarea>
      <small>Aceita Markdown e fórmulas ($x$). Fica guardado em “${esc(folderLabel(folder))}”.</small></div>`;
  const front = wrap.querySelector('#mcFront');
  const back = wrap.querySelector('#mcBack');
  const res = await modal({
    title: 'Novo cartão no mapa',
    body: wrap,
    actions: [
      { label: 'Cancelar', value: null },
      {
        label: 'Criar cartão', primary: true, keepOpen: true,
        value: () => {
          if (front.value.trim()) return { front: front.value, back: back.value };
          toast('Escreva a frente do cartão', true);
          front.focus();
          return false;
        },
      },
    ],
  });
  if (!res) return;
  const card = await attempt(() => api.saveCard({ folder, tags: [], ...res }));
  if (!card) return;
  await reloadList();
  await addCardsToMap([card]);
  refreshTree();
}

// ---------- Ver o flashcard ----------
async function showFlashcard(card) {
  const node = nodeOfCard(card);
  const wrap = document.createElement('div');
  wrap.className = 'map-card';
  wrap.innerHTML = `
    <div class="map-card-face">
      <div class="md">${renderMd(card.front, card.folder)}</div>
      <div class="map-card-back hidden"><hr class="study-divider"><div class="md">${renderMd(card.back, card.folder)}</div></div>
    </div>
    ${node ? flashcardLinks(node) : ''}`;
  const edit = { label: 'Abrir no editor', value: 'edit' };
  const flip = () => {
    wrap.querySelector('.map-card-back').classList.remove('hidden');
    setModalActions([edit, { label: 'Fechar', value: null, primary: true }]);
    $('modalActions').querySelector('.primary').focus();
    return false;
  };
  for (const b of wrap.querySelectorAll('[data-go]')) b.onclick = () => closeModal({ go: b.dataset.go });
  const res = await modal({
    title: folderLabel(card.folder),
    body: wrap,
    actions: [edit, { label: 'Fechar', value: null }, { label: 'Mostrar resposta', primary: true, keepOpen: true, value: flip }],
  });
  if (res === 'edit') {
    setView('cards');
    await selectFolder(card.folder);
    await openCard(card.path);
  } else if (res && res.go) {
    const n = maps.open && maps.open.data.nodes.find((x) => x.id === res.go);
    if (!n) return;
    focusMapNode(n.id);
    const next = cardOfNode(n);
    if (next) await showFlashcard(next);
  }
}

// Para onde dá para ir a partir deste cartão, com o nome de cada ligação
function flashcardLinks(node) {
  const { nodes, links } = maps.open.data;
  const rows = links.filter((l) => l.from === node.id || l.to === node.id).map((l) => {
    const out = l.from === node.id;
    const other = nodes.find((n) => n.id === (out ? l.to : l.from));
    const arrow = l.dir === 'both' ? '↔' : l.dir === 'none' ? '—' : out ? '→' : '←';
    const label = maps.quiz && l.label && !maps.revealed.has(l.id) ? '?' : l.label;
    return `<button data-go="${esc(other.id)}"><span class="mc-arrow">${arrow}</span>${label ? `<i>${esc(label)}</i>` : ''}<span>${esc(nodeTitle(other))}</span></button>`;
  });
  return rows.length ? `<div class="map-card-links"><h3>Ligações</h3>${rows.join('')}</div>` : '';
}

// ---------- Estudar o mapa ----------
// Segue as ligações a partir do centro de cada grupo, em vez de embaralhar
async function studyMap() {
  const cards = [];
  const walk = (t) => {
    const c = cardOfNode(t.node);
    if (c) cards.push(c);
    t.children.forEach(walk);
  };
  mapForest().forEach(walk);
  if (!cards.length) return toast('Este mapa ainda não tem cartões');
  runStudy(cards, 'Mapa: ' + maps.open.name);
}

function setMapQuiz(on) {
  maps.quiz = on;
  maps.revealed.clear();
  $('mapQuiz').classList.toggle('on', on);
  $('mapQuiz').setAttribute('aria-pressed', String(on));
}

function setMapFull(on) {
  $('app').classList.toggle('map-full', on);
  $('mapFull').setAttribute('aria-pressed', String(on));
  const label = on ? 'Mostrar pastas e cartões' : 'Esconder pastas e cartões';
  $('mapFull').title = label;
  $('mapFull').setAttribute('aria-label', label);
  store.set('mapFull', on);
}

async function enterMaps() {
  await refreshMapsPane();
  if (maps.open) return;
  const last = store.get('map', null);
  if (last) await openMap(last, true);
}
