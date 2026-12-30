/* global api, $, esc, state, attempt, toast, renderMd, folderLabel, findNode, refreshTree, openCard, flushSave, updateCrumbs, refreshMapsPane, showFlashcard, addCardsToMap */
// Coluna do meio: lista de cartões e busca.
'use strict';

async function reloadList() {
  if (state.searchQuery) {
    state.cards = await api.search(state.searchQuery);
    $('listTitle').textContent = `Busca: "${state.searchQuery}"`;
  } else {
    const recursive = $('chkRecursive').checked;
    state.cards = await api.listCards(state.folder, recursive);
    $('listTitle').textContent = state.folder ? state.folder.split('/').pop() : 'Todos os assuntos';
  }
  renderList();
  if (state.view === 'maps') await attempt(refreshMapsPane);
  $('listTitle').title = !state.searchQuery && state.folder ? folderLabel(state.folder) : $('listTitle').textContent;
}

function emptyListMessage() {
  if (state.searchQuery) return 'Nenhum cartão encontrado. Tente outra palavra.';
  const node = findNode(state.tree, state.folder);
  if (node && node.total) return 'Os cartões daqui estão nas subpastas. Marque “Incluir subpastas” para vê-los.';
  return 'Nenhum cartão nesta pasta. Crie o primeiro em “Novo cartão”.';
}

function renderList() {
  const box = $('cards');
  $('cardCount').textContent = `${state.cards.length} ${state.cards.length === 1 ? 'cartão' : 'cartões'}`;
  box.innerHTML = '';
  if (!state.cards.length) {
    box.innerHTML = `<div class="empty-list">${emptyListMessage()}</div>`;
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
  el.setAttribute('aria-label', (c.front.replace(/[#*$`]/g, '').slice(0, 160) || 'Cartão vazio') + (c.ankiId ? ', sincronizado com o Anki' : ''));
  el.draggable = true;
  const meta = [];
  if (showFolder) meta.push(`<span>${esc(folderLabel(c.folder))}</span>`);
  if (c.tags && c.tags.length) meta.push(`<span>#${c.tags.map(esc).join(' #')}</span>`);
  el.innerHTML = (c.ankiId ? '<span class="anki" title="Sincronizado com o Anki"><span class="anki-dot"></span></span>' : '')
    + `<div class="md">${renderMd(c.front, c.folder)}</div>`
    + (meta.length ? `<div class="meta">${meta.join('')}</div>` : '');
  // Em Mapas, clicar mostra o flashcard e o botão coloca o cartão no mapa
  const inMaps = state.view === 'maps';
  const open = () => (inMaps ? showFlashcard(c) : openCard(c.path));
  if (inMaps) {
    const add = document.createElement('button');
    add.className = 'btn icon small map-add hidden';
    add.addEventListener('click', (e) => { e.stopPropagation(); addCardsToMap([c]); });
    el.appendChild(add);
  }
  el.addEventListener('click', open);
  el.addEventListener('keydown', (e) => {
    if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); }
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

let searchTimer;
function onSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    state.searchQuery = $('searchInput').value.trim();
    await reloadList();
  }, 200);
}
