const { contextBridge, ipcRenderer } = require('electron');
const { render, renderHtmlMath } = require('./shared/markdown');

async function invoke(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

contextBridge.exposeInMainWorld('api', {
  renderMarkdown: (text, cardDir) => render(text, { mode: 'preview', cardDir }).html,
  renderAnkiHtml: (html) => renderHtmlMath(html),

  getConfig: () => invoke('config:get'),
  setConfig: (patch) => invoke('config:set', patch),

  chooseVault: () => invoke('vault:choose'),
  createDefaultVault: () => invoke('vault:createDefault'),
  vaultInfo: () => invoke('vault:info'),
  reveal: (rel) => invoke('vault:reveal', rel),

  tree: () => invoke('vault:tree'),
  listCards: (folder, recursive) => invoke('vault:listCards', folder, recursive),
  readCard: (rel) => invoke('vault:readCard', rel),
  saveCard: (card) => invoke('vault:saveCard', card),
  deleteCard: (rel) => invoke('vault:deleteCard', rel),
  moveCard: (rel, dest) => invoke('vault:moveCard', rel, dest),
  createFolder: (parent, name) => invoke('vault:createFolder', parent, name),
  renameFolder: (rel, name) => invoke('vault:renameFolder', rel, name),
  moveFolder: (rel, dest) => invoke('vault:moveFolder', rel, dest),
  deleteFolder: (rel) => invoke('vault:deleteFolder', rel),
  search: (q) => invoke('vault:search', q),

  listMaps: (folder) => invoke('map:list', folder),
  readMap: (rel) => invoke('map:read', rel),
  createMap: (folder, name, data) => invoke('map:create', folder, name, data),
  saveMap: (rel, data) => invoke('map:save', rel, data),
  renameMap: (rel, name) => invoke('map:rename', rel, name),
  moveMap: (rel, dest) => invoke('map:move', rel, dest),
  deleteMap: (rel) => invoke('map:delete', rel),

  pickImages: () => invoke('image:pick'),
  saveImage: (name, bytes) => invoke('image:save', name, bytes),

  ankiStatus: () => invoke('anki:status'),
  ankiDecks: () => invoke('anki:decks'),
  ankiImport: (decks) => invoke('anki:import', decks),
  ankiExport: (folder) => invoke('anki:export', folder),
  ankiDueDecks: () => invoke('anki:dueDecks'),
  ankiReviewQueue: (deck, includeNew, exclude) => invoke('anki:reviewQueue', deck, includeNew, exclude),
  ankiAnswer: (cardId, ease) => invoke('anki:answer', cardId, ease),
  onAnkiProgress: (cb) => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on('anki:progress', fn);
    return () => ipcRenderer.removeListener('anki:progress', fn);
  },

  openExternal: (url) => invoke('app:openExternal', url),
});
