/* global $, esc, uiIcon, state, store, attempt, api, toast, renderMd, maps, newMapId, cardOfNode, nodeOfCard, nodeTitle, editMap, pushMapUndo, mapChanged, updateMapTools, undoMap, redoMap, renameMap, newMap, newMapCard, addCardsToMap, addFolderToMap, addManyToMap, showFlashcard, studyMap, setMapQuiz, setMapFull, flushMap */
// Mapas mentais: desenho dos nós e das ligações, câmera, arrastar e atalhos.
// Os nós são HTML (para o Markdown e as fórmulas); as linhas são um SVG atrás deles.
'use strict';

const MAP_COLORS = [['red', 'Vermelho'], ['orange', 'Laranja'], ['yellow', 'Amarelo'], ['green', 'Verde'], ['blue', 'Azul'], ['purple', 'Roxo'], ['pink', 'Rosa']];
const SVG_NS = 'http://www.w3.org/2000/svg';

const mapUi = {
  cam: { x: 0, y: 0, k: 1 },
  els: new Map(), // id do nó -> elemento
  sizes: new Map(), // id do nó -> { w, h }
  links: new Map(), // id da ligação -> { g, hit, line, head, label }
  selected: new Set(),
  linkOpen: null, // ligação aberta na caixinha de edição
  pointer: null, // arraste em andamento
  connectFrom: null, // modo "Ligar": próximo nó clicado vira o destino
  editing: null, // nota em edição
};

const mapNode = (id) => maps.open && maps.open.data.nodes.find((n) => n.id === id);
const mapSize = (id) => mapUi.sizes.get(id) || { w: 220, h: 80 };

// ---------- Câmera ----------
function mapPoint(e) {
  const r = $('mapStage').getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
function toMapWorld(p) {
  const { cam } = mapUi;
  return { x: (p.x - cam.x) / cam.k, y: (p.y - cam.y) / cam.k };
}
function applyMapCam() {
  const { cam } = mapUi;
  const world = $('mapWorld');
  world.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})`;
  world.style.setProperty('--k', cam.k);
  const grid = 28 * cam.k * (cam.k < 0.5 ? 2 : 1);
  $('mapStage').style.backgroundSize = `${grid}px ${grid}px`;
  $('mapStage').style.backgroundPosition = `${cam.x}px ${cam.y}px`;
  placeLinkBox();
}
function zoomMap(factor, p) {
  const st = $('mapStage');
  const at = p || { x: st.clientWidth / 2, y: st.clientHeight / 2 };
  const w = toMapWorld(at);
  const k = Math.min(2.5, Math.max(0.12, mapUi.cam.k * factor));
  mapUi.cam = { k, x: at.x - w.x * k, y: at.y - w.y * k };
  applyMapCam();
}
function mapBounds() {
  if (!maps.open || !maps.open.data.nodes.length) return null;
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const n of maps.open.data.nodes) {
    const s = mapSize(n.id);
    b.x0 = Math.min(b.x0, n.x - s.w / 2); b.x1 = Math.max(b.x1, n.x + s.w / 2);
    b.y0 = Math.min(b.y0, n.y - s.h / 2); b.y1 = Math.max(b.y1, n.y + s.h / 2);
  }
  return b;
}
function fitMap() {
  const st = $('mapStage');
  const b = mapBounds();
  if (!b) mapUi.cam = { x: st.clientWidth / 2, y: st.clientHeight / 2, k: 1 };
  else {
    const pad = 56;
    const k = Math.min(1.1, Math.max(0.12, Math.min((st.clientWidth - pad * 2) / (b.x1 - b.x0), (st.clientHeight - pad * 2) / (b.y1 - b.y0))));
    mapUi.cam = { k, x: st.clientWidth / 2 - ((b.x0 + b.x1) / 2) * k, y: st.clientHeight / 2 - ((b.y0 + b.y1) / 2) * k };
  }
  applyMapCam();
}
function focusMapNode(id) {
  const n = mapNode(id);
  if (!n) return;
  const st = $('mapStage');
  const k = Math.max(mapUi.cam.k, 0.8);
  mapUi.cam = { k, x: st.clientWidth / 2 - n.x * k, y: st.clientHeight / 2 - n.y * k };
  selectMapNodes([id]);
  applyMapCam();
}
// Lugar livre mais perto do centro da tela
function mapFreeSpot() {
  const st = $('mapStage');
  const c = toMapWorld({ x: st.clientWidth / 2, y: st.clientHeight / 2 });
  const busy = (p) => maps.open.data.nodes.some((n) => {
    const s = mapSize(n.id);
    return Math.abs(n.x - p.x) < s.w / 2 + 130 && Math.abs(n.y - p.y) < s.h / 2 + 70;
  });
  for (let i = 0; i < 600; i++) {
    const a = i * 0.7;
    const p = { x: c.x + Math.cos(a) * i * 14, y: c.y + Math.sin(a) * i * 9 };
    if (!busy(p)) return p;
  }
  return c;
}

// ---------- Nós ----------
const mapResize = new ResizeObserver((entries) => {
  // Imagens e fontes terminam de carregar depois: as linhas acompanham o tamanho novo
  for (const e of entries) if (e.target.isConnected) measureMapNode(e.target);
  if (maps.open) drawMapLinks();
});
function measureMapNode(el) {
  if (el.offsetWidth) mapUi.sizes.set(el.dataset.node, { w: el.offsetWidth, h: el.offsetHeight });
}

function createMapNodeEl(n) {
  const el = document.createElement('div');
  el.dataset.node = n.id;
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  const act = (a, label, icon, cls = '') => `<button data-m="${a}" class="${cls}" title="${label}" aria-label="${label}">${icon}</button>`;
  el.innerHTML = `
    <div class="map-node-bar"><div class="map-node-acts">
      ${act('connect', 'Ligar a outro nó (L)', uiIcon('link'))}
      ${n.type === 'note' ? act('edit', 'Editar nota', uiIcon('edit')) : ''}
      ${act('colors', 'Cor', uiIcon('palette'))}
      ${act('remove', 'Tirar do mapa (Delete)', uiIcon('close'))}
    </div><div class="map-swatches hidden">
      ${act('color:', 'Sem cor', '', 'swatch none')}${MAP_COLORS.map(([id, label]) => act('color:' + id, label, '', 'swatch tint-' + id)).join('')}
    </div></div>
    <div class="map-node-body"></div>
    ${['top', 'right', 'bottom', 'left'].map((s) => `<span class="map-port ${s}" title="Arraste até outro nó para ligar"></span>`).join('')}`;
  $('mapNodes').appendChild(el);
  mapResize.observe(el);
  return el;
}

function fillMapNode(el, n, card) {
  const body = el.querySelector('.map-node-body');
  if (n.type === 'note') body.innerHTML = `<div class="md">${renderMd(n.text, maps.open.folder)}</div>`;
  else if (card) body.innerHTML = `<div class="md">${renderMd(card.front, card.folder)}</div>`;
  else body.innerHTML = `<b>Cartão não encontrado</b><p>${esc(n.title || 'Ele pode ter sido excluído.')}</p>`;
}

function renderMap() {
  const m = maps.open;
  $('mapNone').classList.toggle('hidden', !!m);
  $('mapTools').classList.toggle('hidden', !m);
  $('mapEmpty').classList.toggle('hidden', !m || m.data.nodes.length > 0);
  $('mapName').textContent = m ? m.name : 'Mapas mentais';
  $('mapName').disabled = !m;
  const nodes = m ? m.data.nodes : [];
  const alive = new Set(nodes.map((n) => n.id));
  for (const [id, el] of mapUi.els) {
    if (alive.has(id)) continue;
    mapResize.unobserve(el);
    el.remove();
    mapUi.els.delete(id);
    mapUi.sizes.delete(id);
  }
  for (const id of mapUi.selected) if (!alive.has(id)) mapUi.selected.delete(id);
  if (!alive.has(mapUi.connectFrom)) mapUi.connectFrom = null;

  // Com uma busca ativa, os nós que não combinam ficam apagados
  const hits = state.searchQuery ? new Set(state.cards.map((c) => c.path)) : null;
  const query = state.searchQuery.toLowerCase();
  for (const n of nodes) {
    const card = cardOfNode(n);
    if (card) { n.path = card.path; n.title = nodeTitle(n); }
    let el = mapUi.els.get(n.id);
    if (!el) { el = createMapNodeEl(n); mapUi.els.set(n.id, el); }
    const key = n.type === 'note' ? 'n' + n.text : card ? 'c' + card.path + card.mtime : 'x' + n.title;
    if (el._key !== key && mapUi.editing !== n.id) { fillMapNode(el, n, card); el._key = key; }
    const dim = hits && !(card ? hits.has(card.path) : (n.text || '').toLowerCase().includes(query));
    el.className = `map-node ${n.type}${n.type === 'card' && !card ? ' missing' : ''}${n.color ? ' tint-' + n.color : ''}${dim ? ' dim' : ''}`;
    el.setAttribute('aria-label', (n.type === 'note' ? 'Nota: ' : 'Cartão: ') + nodeTitle(n));
    placeMapNode(n);
  }
  for (const el of mapUi.els.values()) measureMapNode(el);
  paintMapSelection();
  drawMapLinks();
  if (mapUi.linkOpen && !(m && m.data.links.some((l) => l.id === mapUi.linkOpen.id))) closeLinkBox();
  updateMapTools();
  updateMapHint();
  markCardsInMap();
}
function placeMapNode(n) {
  mapUi.els.get(n.id).style.transform = `translate(${n.x}px, ${n.y}px) translate(-50%, -50%)`;
}
function clearMapStage() {
  mapUi.selected.clear();
  mapUi.connectFrom = null;
  mapUi.pointer = null;
  mapUi.editing = null;
  $('mapDraft').setAttribute('d', '');
  $('mapBox').classList.add('hidden');
  closeLinkBox();
}
function paintMapSelection() {
  for (const [id, el] of mapUi.els) {
    el.classList.toggle('selected', mapUi.selected.has(id));
    el.classList.toggle('source', mapUi.connectFrom === id);
    if (!mapUi.selected.has(id)) el.querySelector('.map-swatches').classList.add('hidden');
  }
}
function selectMapNodes(ids) {
  mapUi.selected = new Set(ids);
  paintMapSelection();
}

// Na lista de cartões, marca os que já estão no mapa aberto
function markCardsInMap() {
  const inside = new Set(maps.open ? maps.open.data.nodes.map(cardOfNode).filter(Boolean).map((c) => c.path) : []);
  for (const el of $('cards').querySelectorAll('.card-item')) {
    const b = el.querySelector('.map-add');
    if (!b) continue;
    const on = inside.has(el.dataset.path);
    el.classList.toggle('in-map', on);
    b.classList.toggle('hidden', !maps.open);
    const label = on ? 'Já está no mapa: mostrar' : 'Adicionar ao mapa';
    if (b.title === label) continue;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.innerHTML = uiIcon(on ? 'check' : 'plus');
  }
}

// ---------- Ligações ----------
// Ponto em que a reta do centro do nó até (tx, ty) cruza a borda dele
function nodeEdge(n, tx, ty, gap) {
  const s = mapSize(n.id);
  const dx = tx - n.x;
  const dy = ty - n.y;
  if (!dx && !dy) return { x: n.x, y: n.y };
  const t = Math.min((s.w / 2 + gap) / Math.max(Math.abs(dx), 1e-6), (s.h / 2 + gap) / Math.max(Math.abs(dy), 1e-6), 1);
  return { x: n.x + dx * t, y: n.y + dy * t };
}
function arrowHead(tip, from) {
  const a = Math.atan2(tip.y - from.y, tip.x - from.x);
  const wing = (d) => `${tip.x - Math.cos(a + d) * 11} ${tip.y - Math.sin(a + d) * 11}`;
  return `M${wing(0.45)}L${tip.x} ${tip.y}L${wing(-0.45)}Z`;
}

function drawMapLinks() {
  const { nodes, links } = maps.open ? maps.open.data : { nodes: [], links: [] };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const alive = new Set(links.map((l) => l.id));
  for (const [id, r] of mapUi.links) {
    if (alive.has(id)) continue;
    r.g.remove();
    r.label.remove();
    mapUi.links.delete(id);
  }
  // Várias ligações entre os mesmos nós saem em curvas separadas
  const pairs = new Map();
  for (const l of links) {
    const key = [l.from, l.to].sort().join('|');
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key).push(l.id);
  }
  for (const l of links) {
    let r = mapUi.links.get(l.id);
    if (!r) { r = createMapLinkEls(l.id); mapUi.links.set(l.id, r); }
    const a = byId.get(l.from);
    const b = byId.get(l.to);
    const twins = pairs.get([l.from, l.to].sort().join('|'));
    const bend = (twins.indexOf(l.id) - (twins.length - 1) / 2) * 90;
    const [p, q] = l.from < l.to ? [a, b] : [b, a];
    const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const c = { x: (a.x + b.x) / 2 - ((q.y - p.y) / len) * bend, y: (a.y + b.y) / 2 + ((q.x - p.x) / len) * bend };
    const s = nodeEdge(a, bend ? c.x : b.x, bend ? c.y : b.y, l.dir === 'both' ? 5 : 0);
    const e = nodeEdge(b, bend ? c.x : a.x, bend ? c.y : a.y, l.dir === 'none' ? 0 : 5);
    if (!bend) { c.x = (s.x + e.x) / 2; c.y = (s.y + e.y) / 2; }
    const d = `M${s.x} ${s.y}Q${c.x} ${c.y} ${e.x} ${e.y}`;
    r.hit.setAttribute('d', d);
    r.line.setAttribute('d', d);
    r.head.setAttribute('d', (l.dir === 'none' ? '' : arrowHead(e, c)) + (l.dir === 'both' ? arrowHead(s, c) : ''));
    r.mid = { x: (s.x + 2 * c.x + e.x) / 4, y: (s.y + 2 * c.y + e.y) / 4 };
    r.label.style.transform = `translate(${r.mid.x}px, ${r.mid.y}px) translate(-50%, -50%)`;
    const hidden = maps.quiz && !!l.label && !maps.revealed.has(l.id);
    const text = hidden ? '?' : l.label;
    if (r.label.textContent !== text) r.label.textContent = text;
    r.label.className = 'map-label' + (l.label ? '' : ' blank') + (hidden ? ' quiz' : '');
    const names = `${nodeTitle(a)} e ${nodeTitle(b)}`;
    r.label.setAttribute('aria-label', hidden ? `Revelar a ligação entre ${names}` : `Ligação ${l.label || 'sem nome'}, entre ${names}`);
    r.label.title = hidden ? 'Clique para revelar' : l.label ? 'Editar ligação' : 'Dar um nome a esta ligação';
    const on = !!mapUi.linkOpen && mapUi.linkOpen.id === l.id;
    r.g.classList.toggle('on', on);
    r.label.classList.toggle('on', on);
  }
  placeLinkBox();
}
function createMapLinkEls(id) {
  const g = document.createElementNS(SVG_NS, 'g');
  g.dataset.link = id;
  const [hit, line, head] = ['hit', 'line', 'head'].map((cls) => {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('class', cls);
    g.appendChild(p);
    return p;
  });
  $('mapLinks').insertBefore(g, $('mapDraft'));
  const label = document.createElement('button');
  label.dataset.link = id;
  $('mapLabels').appendChild(label);
  return { g, hit, line, head, label, mid: { x: 0, y: 0 } };
}

function connectMapNodes(from, to) {
  mapUi.connectFrom = null;
  if (from === to) { paintMapSelection(); updateMapHint(); return; }
  const id = newMapId();
  editMap((d) => d.links.push({ id, from, to, label: '', dir: 'to' }));
  openLinkBox(id);
}
function startConnect(id) {
  mapUi.connectFrom = id;
  paintMapSelection();
  updateMapHint();
}
function updateMapHint() {
  $('mapHint').textContent = mapUi.connectFrom ? 'Agora clique no nó de destino. Esc cancela.'
    : maps.quiz ? 'Tente lembrar o nome de cada ligação e clique no “?” para conferir.' : '';
}

// Caixinha para nomear, inverter ou excluir a ligação
function openLinkBox(id) {
  const l = maps.open.data.links.find((x) => x.id === id);
  if (!l) return;
  mapUi.linkOpen = { id, pushed: false };
  selectMapNodes([]);
  $('mapLinkLabel').value = l.label;
  const used = maps.open.data.links.map((x) => x.label).filter(Boolean);
  $('mapLinkNames').innerHTML = [...new Set([...used, 'causa', 'é um tipo de', 'faz parte de', 'depende de', 'exemplo de', 'prova', 'contrasta com'])]
    .map((t) => `<option value="${esc(t)}">`).join('');
  paintLinkDir(l.dir);
  $('mapLinkBox').classList.remove('hidden');
  drawMapLinks();
  $('mapLinkLabel').focus();
  $('mapLinkLabel').select();
}
function closeLinkBox() {
  if (!mapUi.linkOpen) return;
  mapUi.linkOpen = null;
  $('mapLinkBox').classList.add('hidden');
  drawMapLinks();
}
function paintLinkDir(dir) {
  for (const b of $('mapLinkDir').querySelectorAll('button')) {
    b.classList.toggle('on', b.dataset.dir === dir);
    b.setAttribute('aria-pressed', String(b.dataset.dir === dir));
  }
}
function placeLinkBox() {
  const r = mapUi.linkOpen && mapUi.links.get(mapUi.linkOpen.id);
  if (!r) return;
  const box = $('mapLinkBox');
  const st = $('mapStage');
  const { cam } = mapUi;
  const x = r.mid.x * cam.k + cam.x - box.offsetWidth / 2;
  const y = r.mid.y * cam.k + cam.y + 18;
  box.style.left = Math.max(8, Math.min(st.clientWidth - box.offsetWidth - 8, x)) + 'px';
  box.style.top = Math.max(8, Math.min(st.clientHeight - box.offsetHeight - 8, y)) + 'px';
}
// Digitar o nome conta como uma alteração só no desfazer
function changeOpenLink(fn, once) {
  const l = maps.open.data.links.find((x) => x.id === mapUi.linkOpen.id);
  if (!once || !mapUi.linkOpen.pushed) pushMapUndo();
  if (once) mapUi.linkOpen.pushed = true;
  fn(l);
  drawMapLinks();
  mapChanged();
}

// ---------- Notas ----------
function addMapNote(at) {
  const id = newMapId();
  const p = at || mapFreeSpot();
  editMap((d) => d.nodes.push({ id, type: 'note', text: '', x: p.x, y: p.y }));
  editMapNote(id, true);
}
function editMapNote(id, isNew) {
  const n = mapNode(id);
  const el = mapUi.els.get(id);
  if (!n || mapUi.editing === id) return;
  mapUi.editing = id;
  selectMapNodes([id]);
  const ta = document.createElement('textarea');
  ta.value = n.text;
  ta.placeholder = 'Título, ideia ou $fórmula$…';
  ta.setAttribute('aria-label', 'Texto da nota');
  const grow = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
  const finish = () => {
    if (mapUi.editing !== id) return;
    mapUi.editing = null;
    el._key = null;
    if (!mapNode(id)) return;
    const text = ta.value.trim();
    if (!text) {
      if (isNew) { // nota vazia recém-criada: some como se não tivesse existido
        maps.undo.pop();
        maps.open.data.nodes = maps.open.data.nodes.filter((x) => x.id !== id);
        renderMap();
        mapChanged();
      } else removeMapNodes([id]);
    } else if (text === n.text) renderMap();
    else if (isNew) { n.text = text; renderMap(); mapChanged(); } else editMap(() => { mapNode(id).text = text; });
  };
  ta.addEventListener('input', grow);
  ta.addEventListener('blur', finish);
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); ta.blur(); }
  });
  el.querySelector('.map-node-body').replaceChildren(ta);
  grow();
  ta.focus();
}

// ---------- Ações nos nós ----------
function removeMapNodes(ids) {
  const gone = new Set(ids);
  if (!gone.size) return;
  editMap((d) => {
    d.nodes = d.nodes.filter((n) => !gone.has(n.id));
    d.links = d.links.filter((l) => !gone.has(l.from) && !gone.has(l.to));
  });
}
function openMapNode(id) {
  const n = mapNode(id);
  if (!n) return;
  if (n.type === 'note') return editMapNote(id);
  const card = cardOfNode(n);
  if (card) return showFlashcard(card);
  return toast('Este cartão não está mais no vault. Tire-o do mapa ou restaure o arquivo.', true);
}
function mapNodeAction(id, action, el) {
  // Com vários nós selecionados, cor e remoção valem para todos
  const ids = mapUi.selected.has(id) ? [...mapUi.selected] : [id];
  if (action === 'connect') return startConnect(id);
  if (action === 'edit') return editMapNote(id);
  if (action === 'remove') return removeMapNodes(ids);
  if (action === 'colors') {
    if (!mapUi.selected.has(id)) selectMapNodes([id]);
    return el.querySelector('.map-swatches').classList.toggle('hidden');
  }
  if (action.startsWith('color:')) {
    const color = action.slice(6);
    editMap((d) => { for (const n of d.nodes) if (ids.includes(n.id)) { if (color) n.color = color; else delete n.color; } });
    el.querySelector('.map-swatches').classList.add('hidden');
  }
}

// ---------- Organizar ----------
// Transforma cada grupo ligado numa árvore a partir do nó mais central
function mapForest() {
  const { nodes, links } = maps.open.data;
  const near = new Map(nodes.map((n) => [n.id, []]));
  const incoming = new Map(nodes.map((n) => [n.id, 0]));
  for (const l of links) {
    near.get(l.from).push(l.to);
    near.get(l.to).push(l.from);
    if (l.dir === 'to') incoming.set(l.to, incoming.get(l.to) + 1);
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const seen = new Set();
  const forest = [];
  for (const start of nodes) {
    if (seen.has(start.id)) continue;
    const group = [start.id];
    seen.add(start.id);
    for (let i = 0; i < group.length; i++) for (const o of near.get(group[i])) if (!seen.has(o)) { seen.add(o); group.push(o); }
    // O nó com mais ligações; no empate, um que não receba setas
    const weight = (id) => near.get(id).length + (incoming.get(id) ? 0 : 0.5);
    const root = group.reduce((a, b) => (weight(b) > weight(a) ? b : a));
    const tree = { node: byId.get(root), children: [] };
    const queue = [tree];
    const used = new Set([root]);
    for (let i = 0; i < queue.length; i++) {
      const next = [...new Set(near.get(queue[i].node.id))].filter((id) => !used.has(id)).map((id) => byId.get(id)).sort((a, b) => a.y - b.y || a.x - b.x);
      for (const n of next) {
        used.add(n.id);
        const t = { node: n, children: [] };
        queue[i].children.push(t);
        queue.push(t);
      }
    }
    forest.push(tree);
  }
  return forest;
}

function arrangeMap() {
  const GAP_X = 170; // espaço para o nome da ligação
  const GAP_Y = 40;
  const forest = mapForest();
  const stack = (list) => list.reduce((s, t) => s + t.h, 0) + Math.max(0, list.length - 1) * GAP_Y;
  const measure = (t) => { t.children.forEach(measure); t.h = Math.max(mapSize(t.node.id).h, stack(t.children)); };
  const place = (t, x, y, side) => { // y = meio da faixa reservada para este ramo
    t.node.x = x;
    t.node.y = y;
    placeKids(t, t.children, side);
  };
  const placeKids = (t, kids, side) => {
    let top = t.node.y - stack(kids) / 2;
    for (const c of kids) {
      place(c, t.node.x + side * (mapSize(t.node.id).w / 2 + GAP_X + mapSize(c.node.id).w / 2), top + c.h / 2, side);
      top += c.h + GAP_Y;
    }
  };
  editMap(() => {
    let y = 0;
    forest.forEach(measure);
    for (const t of forest.filter((f) => f.children.length)) {
      // O nó central fica no meio: quem aponta para ele à esquerda, o resto à direita
      const { links } = maps.open.data;
      const leads = (c) => links.some((l) => l.dir === 'to' && l.from === c.node.id && l.to === t.node.id)
        && !links.some((l) => l.from === t.node.id && l.to === c.node.id);
      const left = t.children.filter(leads);
      const right = t.children.filter((c) => !leads(c));
      const [few, many] = left.length < right.length ? [left, right] : [right, left];
      while (many.length > 3 && many.length - few.length > 1) few.push(many.pop());
      const h = Math.max(mapSize(t.node.id).h, stack(right), stack(left));
      t.node.x = 0;
      t.node.y = y + h / 2;
      placeKids(t, right, 1);
      placeKids(t, left, -1);
      y += h + 100;
    }
    // Nós soltos: uma grade embaixo
    const loose = forest.filter((f) => !f.children.length);
    const cols = Math.max(3, Math.ceil(Math.sqrt(loose.length)));
    for (let i = 0; i < loose.length; i += cols) {
      const row = loose.slice(i, i + cols);
      const h = Math.max(...row.map((t) => t.h));
      row.forEach((t, j) => { t.node.x = (j - (Math.min(cols, loose.length) - 1) / 2) * 260; t.node.y = y + h / 2; });
      y += h + GAP_Y;
    }
  });
  fitMap();
}

// ---------- Mouse, caneta e toque ----------
function onMapPointerDown(e) {
  if (!maps.open || mapUi.pointer || e.button > 1) return;
  if (e.target.closest('textarea, input, .map-node-bar')) return;
  const nodeEl = e.target.closest('.map-node');
  if (e.button === 0 && !nodeEl && e.target.closest('[data-link]')) return; // tratado no clique
  const p = mapPoint(e);
  const base = { id: e.pointerId, sx: p.x, sy: p.y, moved: false };
  if (e.button === 1 || (!nodeEl && !e.shiftKey)) {
    if (e.button === 1) e.preventDefault();
    mapUi.pointer = { ...base, kind: 'pan', button: e.button, cam: { ...mapUi.cam } };
  } else if (!nodeEl) {
    mapUi.pointer = { ...base, kind: 'box', before: new Set(mapUi.selected) };
  } else if (e.target.closest('.map-port')) {
    mapUi.pointer = { ...base, kind: 'connect', node: nodeEl.dataset.node };
  } else {
    mapUi.pointer = { ...base, kind: 'node', node: nodeEl.dataset.node, shift: e.shiftKey };
  }
  if (!e.target.closest('#mapLinkBox')) closeLinkBox();
  $('mapStage').setPointerCapture(e.pointerId);
}

function onMapPointerMove(e) {
  const p = mapPoint(e);
  const ptr = mapUi.pointer;
  if (!ptr) {
    if (mapUi.connectFrom) drawMapDraft(mapUi.connectFrom, toMapWorld(p));
    return;
  }
  if (e.pointerId !== ptr.id) return;
  if (!ptr.moved) {
    if (Math.hypot(p.x - ptr.sx, p.y - ptr.sy) < 4) return;
    ptr.moved = true;
    if (ptr.kind === 'node') {
      if (!mapUi.selected.has(ptr.node)) selectMapNodes(ptr.shift ? [...mapUi.selected, ptr.node] : [ptr.node]);
      pushMapUndo();
      ptr.start = new Map([...mapUi.selected].map((id) => [id, { x: mapNode(id).x, y: mapNode(id).y }]));
    }
    $('mapStage').dataset.drag = ptr.kind;
  }
  if (ptr.kind === 'pan') {
    mapUi.cam.x = ptr.cam.x + p.x - ptr.sx;
    mapUi.cam.y = ptr.cam.y + p.y - ptr.sy;
    applyMapCam();
  } else if (ptr.kind === 'node') {
    for (const [id, s] of ptr.start) {
      const n = mapNode(id);
      if (!n) continue;
      n.x = s.x + (p.x - ptr.sx) / mapUi.cam.k;
      n.y = s.y + (p.y - ptr.sy) / mapUi.cam.k;
      placeMapNode(n);
    }
    drawMapLinks();
  } else if (ptr.kind === 'connect') {
    drawMapDraft(ptr.node, toMapWorld(p));
    const over = nodeUnder(e);
    for (const [id, el] of mapUi.els) el.classList.toggle('target', id === over && id !== ptr.node);
  } else {
    const x0 = Math.min(p.x, ptr.sx);
    const y0 = Math.min(p.y, ptr.sy);
    const w = Math.abs(p.x - ptr.sx);
    const h = Math.abs(p.y - ptr.sy);
    const box = $('mapBox');
    box.classList.remove('hidden');
    Object.assign(box.style, { left: x0 + 'px', top: y0 + 'px', width: w + 'px', height: h + 'px' });
    const a = toMapWorld({ x: x0, y: y0 });
    const b = toMapWorld({ x: x0 + w, y: y0 + h });
    const inside = maps.open.data.nodes.filter((n) => {
      const s = mapSize(n.id);
      return n.x + s.w / 2 > a.x && n.x - s.w / 2 < b.x && n.y + s.h / 2 > a.y && n.y - s.h / 2 < b.y;
    }).map((n) => n.id);
    selectMapNodes([...ptr.before, ...inside]);
  }
}

function onMapPointerUp(e) {
  const ptr = mapUi.pointer;
  if (!ptr || e.pointerId !== ptr.id) return;
  mapUi.pointer = null;
  delete $('mapStage').dataset.drag;
  $('mapBox').classList.add('hidden');
  $('mapDraft').setAttribute('d', '');
  for (const el of mapUi.els.values()) el.classList.remove('target');
  if (!maps.open) return;
  const done = e.type === 'pointerup';
  if (ptr.moved) {
    if (ptr.kind === 'node') { updateMapTools(); mapChanged(); }
    if (ptr.kind === 'connect' && done) {
      const to = nodeUnder(e);
      if (to && to !== ptr.node) connectMapNodes(ptr.node, to);
    }
    return;
  }
  if (!done) return;
  if (ptr.kind === 'connect') return startConnect(ptr.node);
  if (ptr.kind === 'node') {
    if (mapUi.connectFrom) return connectMapNodes(mapUi.connectFrom, ptr.node);
    if (ptr.shift) {
      const next = new Set(mapUi.selected);
      if (!next.delete(ptr.node)) next.add(ptr.node);
      return selectMapNodes(next);
    }
    selectMapNodes([ptr.node]);
    return openMapNode(ptr.node);
  }
  if (ptr.kind === 'pan' && ptr.button === 0) cancelMapMode();
}
function nodeUnder(e) {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const n = el && el.closest('.map-node');
  return n ? n.dataset.node : null;
}
function drawMapDraft(from, to) {
  const n = mapNode(from);
  if (!n) return;
  const s = nodeEdge(n, to.x, to.y, 0);
  $('mapDraft').setAttribute('d', `M${s.x} ${s.y}L${to.x} ${to.y}`);
}
function cancelMapMode() {
  mapUi.connectFrom = null;
  $('mapDraft').setAttribute('d', '');
  selectMapNodes([]);
  updateMapHint();
}

// ---------- Teclado ----------
function onMapKey(e) {
  if (state.view !== 'maps' || !maps.open) return;
  if (['modalBackdrop', 'study', 'review'].some((id) => !$(id).classList.contains('hidden'))) return;
  if (e.target.closest('input, textarea, select')) return;
  const key = e.key.toLowerCase();
  const ctrl = e.ctrlKey || e.metaKey;
  const nodeEl = e.target.closest('.map-node');
  const focused = nodeEl === e.target ? nodeEl.dataset.node : null;
  const ids = mapUi.selected.size ? [...mapUi.selected] : focused ? [focused] : [];
  if (ctrl && key === 'z') { e.preventDefault(); if (e.shiftKey) redoMap(); else undoMap(); } else if (ctrl && key === 'y') { e.preventDefault(); redoMap(); } else if (ctrl && key === 'a') { e.preventDefault(); selectMapNodes(maps.open.data.nodes.map((n) => n.id)); } else if (ctrl) return;
  else if (key === 'escape') { closeLinkBox(); cancelMapMode(); } else if (e.target.closest('.cardlist, .sidebar, .topbar')) return;
  else if ((key === 'delete' || key === 'backspace') && ids.length) { e.preventDefault(); removeMapNodes(ids); } else if (key === 'l' && ids.length === 1) startConnect(ids[0]);
  else if (focused && (key === 'enter' || key === ' ')) {
    e.preventDefault();
    if (mapUi.connectFrom) connectMapNodes(mapUi.connectFrom, focused);
    else { selectMapNodes([focused]); openMapNode(focused); }
  } else if (key.startsWith('arrow') && ids.length) {
    e.preventDefault();
    const step = e.shiftKey ? 50 : 10;
    const dx = key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0;
    const dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0;
    editMap((d) => { for (const n of d.nodes) if (ids.includes(n.id)) { n.x += dx; n.y += dy; } });
  }
}

// ---------- Eventos ----------
function bindMaps() {
  const stage = $('mapStage');
  stage.addEventListener('pointerdown', onMapPointerDown);
  stage.addEventListener('pointermove', onMapPointerMove);
  stage.addEventListener('pointerup', onMapPointerUp);
  stage.addEventListener('pointercancel', onMapPointerUp);
  stage.addEventListener('wheel', (e) => {
    if (!maps.open || e.target.closest('textarea')) return;
    e.preventDefault();
    zoomMap(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), mapPoint(e));
  }, { passive: false });
  stage.addEventListener('dblclick', (e) => {
    if (maps.open && (e.target === stage || e.target === $('mapWorld'))) addMapNote(toMapWorld(mapPoint(e)));
  });
  stage.addEventListener('click', (e) => {
    if (!maps.open) return;
    const b = e.target.closest('[data-m]');
    if (b) {
      const el = b.closest('.map-node');
      return mapNodeAction(el.dataset.node, b.dataset.m, el);
    }
    const link = e.target.closest('[data-link]');
    if (!link) return;
    const { link: id } = link.dataset;
    const l = maps.open.data.links.find((x) => x.id === id);
    if (maps.quiz && l.label && !maps.revealed.has(id)) { maps.revealed.add(id); drawMapLinks(); } else openLinkBox(id);
  });

  // Soltar cartões ou pastas inteiras no mapa
  const accepts = (e) => maps.open && ['application/x-card', 'application/x-folder'].some((t) => e.dataTransfer.types.includes(t));
  stage.addEventListener('dragover', (e) => {
    if (!accepts(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    stage.classList.add('drop');
  });
  stage.addEventListener('dragleave', (e) => { if (!stage.contains(e.relatedTarget)) stage.classList.remove('drop'); });
  stage.addEventListener('drop', async (e) => {
    stage.classList.remove('drop');
    if (!accepts(e)) return;
    e.preventDefault();
    const at = toMapWorld(mapPoint(e));
    const path = e.dataTransfer.getData('application/x-card');
    const folder = e.dataTransfer.getData('application/x-folder');
    if (folder) return addFolderToMap(folder, at);
    const card = await attempt(() => api.readCard(path));
    if (card) await addCardsToMap([card], at);
  });

  // Caixinha da ligação
  const label = $('mapLinkLabel');
  label.addEventListener('input', () => changeOpenLink((l) => { l.label = label.value.trim(); }, true));
  label.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLinkBox(); }
  });
  for (const b of $('mapLinkDir').querySelectorAll('button')) {
    b.onclick = () => { changeOpenLink((l) => { l.dir = b.dataset.dir; }); paintLinkDir(b.dataset.dir); };
  }
  $('mapLinkSwap').onclick = () => changeOpenLink((l) => { [l.from, l.to] = [l.to, l.from]; });
  $('mapLinkDelete').onclick = () => {
    const { id } = mapUi.linkOpen;
    editMap((d) => { d.links = d.links.filter((l) => l.id !== id); });
  };

  // Barra do mapa
  $('btnNewMap').onclick = newMap;
  $('btnNoneNewMap').onclick = newMap;
  $('mapName').onclick = () => renameMap(maps.open);
  $('mapFull').onclick = () => setMapFull(!$('app').classList.contains('map-full'));
  $('mapAddNote').onclick = () => addMapNote();
  $('mapAddCard').onclick = newMapCard;
  $('mapStudy').onclick = studyMap;
  $('mapQuiz').onclick = () => { closeLinkBox(); setMapQuiz(!maps.quiz); drawMapLinks(); updateMapHint(); };
  $('mapArrange').onclick = arrangeMap;
  $('mapUndo').onclick = undoMap;
  $('mapRedo').onclick = redoMap;
  $('mapZoomIn').onclick = () => zoomMap(1.25);
  $('mapZoomOut').onclick = () => zoomMap(1 / 1.25);
  $('mapFit').onclick = fitMap;
  $('mapAddList').onclick = () => addManyToMap(state.cards);
  setMapFull(store.get('mapFull', false));

  document.addEventListener('keydown', onMapKey);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushMap(); });
  window.addEventListener('beforeunload', () => { flushMap(); });
}
bindMaps();
