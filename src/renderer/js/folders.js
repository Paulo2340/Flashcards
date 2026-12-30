/* global api, uiIcon, $, esc, store, state, attempt, promptText, confirmBox, folderLabel, flushSave, closeEditor, leaveCard, reloadList, moveCardTo, moveMapTo, remapOpenMap, maps, closeMap */
// Coluna da esquerda: árvore de pastas.
'use strict';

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

function folderAction(action, label, icon) {
  return `<button data-a="${action}" title="${label}" aria-label="${label}">${uiIcon(icon)}</button>`;
}

function renderNode(node, depth, isRoot) {
  const wrap = document.createElement('div');
  const row = document.createElement('div');
  row.className = 'node' + (node.path === state.folder ? ' active' : '');
  row.dataset.path = node.path;
  row.tabIndex = 0;
  row.setAttribute('role', 'button');
  row.setAttribute('aria-label', (isRoot ? 'Todos os assuntos' : node.name) + ', ' + (state.view === 'maps' ? node.totalMaps + ' mapas' : node.total + ' cartões'));
  row.setAttribute('aria-current', node.path === state.folder ? 'true' : 'false');
  const open = state.expanded.has(node.path) || isRoot;
  const hasKids = node.children.length > 0;
  const name = isRoot ? 'Todos os assuntos' : esc(node.name);
  const total = state.view === 'maps' ? node.totalMaps : node.total;
  row.innerHTML = `
    <button class="tw ${open ? 'open' : ''}" tabindex="-1" title="${open ? 'Recolher' : 'Expandir'}" ${hasKids && !isRoot ? '' : 'disabled'}>${hasKids && !isRoot ? uiIcon('right') : ''}</button>
    <span class="folder-icon">${uiIcon(isRoot ? 'layers' : 'folder')}</span>
    <span class="nm" title="${name}">${name}</span>
    <span class="ct">${total || ''}</span>
    <span class="acts">
      ${folderAction('add', isRoot ? 'Nova pasta' : 'Nova subpasta', 'plus')}
      ${isRoot ? '' : folderAction('ren', 'Renomear', 'edit') + folderAction('del', 'Excluir', 'trash')}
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
    if (['application/x-card', 'application/x-folder', 'application/x-map'].some((x) => t.includes(x))) {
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
    const map = e.dataTransfer.getData('application/x-map');
    if (map) await moveMapTo(map, node.path);
    else if (card) await moveCardTo(card, node.path);
    else if (folder && folder !== node.path) {
      await attempt(async () => {
        await flushSave();
        remapOpenMap(folder, await api.moveFolder(folder, node.path));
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
    remapOpenMap(node.path, rel);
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
    `A pasta <b>${esc(node.name)}</b> e seus <b>${node.total}</b> cartão(ões)${node.totalMaps ? ` e <b>${node.totalMaps}</b> mapa(s)` : ''} serão enviados para a Lixeira do Windows.`,
    'Mover para a Lixeira', true
  );
  if (!ok) return;
  await attempt(async () => {
    await flushSave();
    if (state.card && (state.card.folder === node.path || state.card.folder.startsWith(node.path + '/'))) closeEditor();
    if (maps.open && maps.open.path.startsWith(node.path + '/')) closeMap();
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
