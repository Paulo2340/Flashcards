/* global api */
// Inicialização e eventos. É o último script carregado.
'use strict';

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
  if (maps.open) closeMap(); // era do vault anterior
  const view = store.get('view', 'cards');
  if (view !== 'cards') setView(view);
}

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
    const editing = state.card && state.view === 'cards';
    if (ctrl && e.key.toLowerCase() === 'n') { e.preventDefault(); newCard(); }
    else if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); $('searchInput').focus(); $('searchInput').select(); }
    else if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); flushSave(); }
    else if (ctrl && e.key.toLowerCase() === 'b' && editing) { e.preventDefault(); insertAt(activeTextarea(), '**', '**', 'texto'); }
    else if (ctrl && e.key.toLowerCase() === 'i' && editing) { e.preventDefault(); insertAt(activeTextarea(), '*', '*', 'texto'); }
    else if (ctrl && e.key.toLowerCase() === 'm' && editing) { e.preventDefault(); insertSnippet(e.shiftKey ? 'block-math' : 'inline-math'); }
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
