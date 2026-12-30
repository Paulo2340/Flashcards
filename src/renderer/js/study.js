/* global $, state, toast, renderMd, folderLabel, flushSave */
// Folhear: passa os cartões da pasta atual, sem agendar nada.
'use strict';

const study = { list: [], i: 0, shown: false };
async function startStudy() {
  await flushSave();
  const cards = state.cards.filter((c) => c.front.trim() || c.back.trim());
  if (!cards.length) return toast('Não há cartões nesta pasta para estudar.');
  runStudy(cards.slice().sort(() => Math.random() - 0.5), state.searchQuery ? `Busca: ${state.searchQuery}` : folderLabel(state.folder));
}
function runStudy(cards, title) {
  study.list = cards;
  study.i = 0;
  $('studyTitle').textContent = title;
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
  $('btnStudyFlip').innerHTML = 'Mostrar resposta <kbd>Espaço</kbd>';
  $('btnStudyPrev').disabled = study.i === 0;
  $('studyCard').scrollTop = 0;
}
function flipStudy() {
  if (!study.shown) {
    study.shown = true;
    $('studyBack').classList.remove('hidden');
    $('studyDivider').classList.remove('hidden');
    $('btnStudyFlip').innerHTML = 'Próximo cartão <kbd>Espaço</kbd>';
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
