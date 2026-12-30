/* global api, $, esc, state, setView, maps, flushMap, newMapCard, attempt, toast, confirmBox, renderMd, folderLabel, refreshTree, reloadList, renderList, updateListItem, markActive */
// Editor: abrir, salvar, excluir e pré-visualizar o cartão.
'use strict';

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
  if (state.view !== 'cards') setView('cards');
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
  if (state.view === 'maps' && maps.open) return newMapCard();
  if (state.view !== 'cards') setView('cards');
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
  $('saveState').textContent = 'Editando…';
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
    $('saveState').textContent = 'Salvando…';
    try {
      const oldPath = card.path;
      const saved = await api.saveCard({ path: card.path, folder: card.folder, ...snapshot });
      card.path = saved.path;
      card.ankiId = saved.ankiId;
      if (state.card === card) {
        $('saveState').textContent = 'Salvo';
        updateCrumbs();
      }
      updateListItem(saved, oldPath);
      markActive();
    } catch (e) {
      state.dirty = true;
      $('saveState').textContent = 'Erro ao salvar';
      toast(e.message, true);
    }
  });
  return state.saveChain;
}

// Salva na hora o que estiver pendente: o cartão e o mapa mental abertos
async function flushSave() {
  await Promise.all([state.saveTimer || state.dirty ? queueSave() : state.saveChain, flushMap()]);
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
