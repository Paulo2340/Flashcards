/* global api */
// Base da interface: atalhos de DOM, preferências locais, estado e tema.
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
  view: 'cards', // aba do topo: cards | maps | graph
};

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
  const t = state.config.theme;
  document.documentElement.dataset.theme = (t === 'light' || t === 'dark')
    ? t : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}
