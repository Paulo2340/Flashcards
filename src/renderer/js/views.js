/* global $, store, state, attempt, renderTree, renderList, graph, enterGraph, leaveGraph, enterMaps, flushMap */
// Abas do topo: Cartões, Mapas e Grafo.
'use strict';

const SEARCH_HINTS = {
  cards: 'Buscar em todos os cartões (Ctrl+F)',
  maps: 'Buscar cartões para o mapa (Ctrl+F)',
  graph: 'Destacar no grafo (Ctrl+F)',
};

function setView(view) {
  const before = state.view;
  state.view = view;
  $('app').classList.toggle('view-graph', view === 'graph');
  $('app').classList.toggle('view-maps', view === 'maps');
  $('graphView').classList.toggle('hidden', view !== 'graph');
  $('mapView').classList.toggle('hidden', view !== 'maps');
  // Uma ação principal por área: em Mapas ela é "Novo mapa"
  $('btnNewCard').classList.toggle('primary', view !== 'maps');
  for (const b of document.querySelectorAll('#viewTabs [data-view]')) {
    const on = b.dataset.view === view;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  }
  $('searchInput').placeholder = SEARCH_HINTS[view];
  store.set('view', view);
  if (before === 'maps' && view !== 'maps') flushMap();
  if (before !== view && state.tree) {
    renderTree(); // os contadores das pastas mudam entre cartões e mapas
    renderList();
  }
  if (view === 'graph') enterGraph();
  else if (graph.active) leaveGraph();
  if (view === 'maps') attempt(enterMaps);
}

for (const b of document.querySelectorAll('#viewTabs [data-view]')) b.onclick = () => setView(b.dataset.view);
