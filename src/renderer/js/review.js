/* global api, $, esc, store, modal, closeModal, toast, attempt, renderMd, ankiHelp, flushSave, selectFolder, openCard */
// Revisão com o Anki.
'use strict';

// O Anki decide quais cartões vencem e calcula a próxima revisão; aqui só mostramos e respondemos.
const EASE_LABEL = { 1: 'De novo', 2: 'Difícil', 3: 'Bom', 4: 'Fácil' };
const review = { deck: null, includeNew: true, items: [], i: 0, shown: false, busy: false, done: 0, stats: {}, learnLater: 0 };

async function openReview() {
  await flushSave();
  let decks;
  try { decks = await api.ankiDueDecks(); } catch (e) { return ankiHelp(e.message); }
  const last = store.get('reviewDeck', null);
  const total = (d) => d.newCount + d.learnCount + d.reviewCount;
  const num = (n, cls) => `<span class="n ${n ? cls : 'zero'}">${n}</span>`;
  const wrap = document.createElement('div');
  wrap.innerHTML = `<p class="muted">Escolha o baralho (inclui os subbaralhos). As respostas vão para o Anki, que agenda a próxima revisão.</p>
    <div class="deck-list deck-pick">
      <label class="hdr"><span></span><span>Baralho</span><span class="n c-new">Novos</span><span class="n c-learn">Apren.</span><span class="n c-review">Revisar</span></label>
      ${decks.map((d) => {
        const depth = d.name.split('::').length - 1;
        return `<label><input type="radio" name="rdeck" value="${esc(d.name)}"><span class="deck-name" style="--depth:${depth}">${esc(d.name.split('::').pop())}</span>${num(d.newCount, 'c-new')}${num(d.learnCount, 'c-learn')}${num(d.reviewCount, 'c-review')}</label>`;
      }).join('')}
    </div>
    <label class="check"><input type="checkbox" id="rIncludeNew"> Incluir cartões novos (até o limite diário do baralho)</label>`;
  const radios = [...wrap.querySelectorAll('input[name=rdeck]')];
  const pre = radios.find((r) => r.value === last) || radios.find((r, i) => total(decks[i]) > 0) || radios[0];
  if (pre) pre.checked = true;
  wrap.querySelector('#rIncludeNew').checked = store.get('reviewIncludeNew', true);
  radios.forEach((r) => r.addEventListener('dblclick', () => closeModal({ deck: r.value, includeNew: wrap.querySelector('#rIncludeNew').checked })));

  const choice = await modal({
    title: 'Revisar com o Anki',
    body: wrap,
    actions: [
      { label: 'Cancelar', value: null },
      {
        label: 'Começar', primary: true,
        value: () => {
          const r = radios.find((x) => x.checked);
          return r ? { deck: r.value, includeNew: wrap.querySelector('#rIncludeNew').checked } : null;
        },
      },
    ],
    onOpen: () => pre && pre.scrollIntoView({ block: 'nearest' }),
  });
  if (!choice) return;
  store.set('reviewDeck', choice.deck);
  store.set('reviewIncludeNew', choice.includeNew);
  await startReview(choice.deck, choice.includeNew);
}

async function startReview(deck, includeNew) {
  toast('Buscando cartões no Anki…');
  const q = await attempt(() => api.ankiReviewQueue(deck, includeNew, []));
  if (!q) return;
  Object.assign(review, { deck, includeNew, items: q.items, i: 0, done: 0, stats: { 1: 0, 2: 0, 3: 0, 4: 0 }, learnLater: q.learnLater });
  $('reviewTitle').textContent = deck.split('::').join(' › ');
  $('reviewLast').textContent = '';
  $('review').classList.remove('hidden');
  $('toast').classList.add('hidden');
  showReviewCard();
}

function reviewItem() { return review.items[review.i]; }

function updateReviewCounts() {
  const rest = review.items.slice(review.i);
  const cur = reviewItem() ? reviewItem().kind : null;
  const n = (k) => rest.filter((x) => x.kind === k).length;
  const span = (k, cls, label) => `<span class="${cls}${cur === k ? ' cur' : ''}" title="${label}">${n(k)}</span>`;
  $('reviewCounts').innerHTML = span('new', 'c-new', 'Novos') + span('learn', 'c-learn', 'Em aprendizado') + span('review', 'c-review', 'Para revisar');
}

function setReviewMode(mode) {
  // mode: 'question' | 'answer' | 'done'
  $('reviewStage').classList.toggle('hidden', mode === 'done');
  $('reviewShowBar').classList.toggle('hidden', mode !== 'question');
  $('reviewAnswerBar').classList.toggle('hidden', mode !== 'answer');
  $('reviewDone').classList.toggle('hidden', mode !== 'done');
}

function showReviewCard() {
  const it = reviewItem();
  if (!it) return finishReviewQueue();
  review.shown = false;
  updateReviewCounts();
  $('btnReviewEdit').classList.toggle('hidden', it.source !== 'vault');
  $('reviewFront').innerHTML = it.source === 'vault' ? renderMd(it.front, it.cardDir) : api.renderAnkiHtml(it.questionHtml);
  $('reviewBack').innerHTML = '';
  $('reviewBack').classList.add('hidden');
  $('reviewDivider').classList.add('hidden');
  $('reviewCard').scrollTop = 0;
  setReviewMode('question');
}

function showReviewAnswer() {
  const it = reviewItem();
  if (!it || review.shown) return;
  review.shown = true;
  if (it.source === 'vault') {
    $('reviewBack').innerHTML = renderMd(it.back, it.cardDir);
    $('reviewBack').classList.remove('hidden');
    $('reviewDivider').classList.remove('hidden');
  } else {
    // o HTML de resposta do Anki já inclui a pergunta
    $('reviewFront').innerHTML = api.renderAnkiHtml(it.answerHtml);
  }
  setReviewMode('answer');
}

async function answerReview(ease) {
  const it = reviewItem();
  if (!it || !review.shown || review.busy) return;
  review.busy = true;
  const btns = [...$('reviewAnswerBar').querySelectorAll('button')];
  btns.forEach((b) => { b.disabled = true; });
  try {
    const r = await api.ankiAnswer(it.cardId, ease);
    review.stats[ease]++;
    review.done++;
    $('reviewLast').textContent = `${EASE_LABEL[ease]} → próxima revisão ${r.next}`;
    review.i++;
    showReviewCard();
  } catch (e) {
    toast(e.message, true);
  } finally {
    review.busy = false;
    btns.forEach((b) => { b.disabled = false; });
  }
}

// Fim da fila: pergunta de novo ao Anki (cartões em aprendizado podem ter vencido)
async function finishReviewQueue() {
  const q = await attempt(() => api.ankiReviewQueue(review.deck, review.includeNew, []));
  if (q && q.items.length) {
    review.items = q.items;
    review.i = 0;
    review.learnLater = q.learnLater;
    return showReviewCard();
  }
  if (q) review.learnLater = q.learnLater;
  updateReviewCounts();
  const s = review.stats;
  const later = review.learnLater
    ? `<p>${review.learnLater} cartão(ões) em aprendizado voltam daqui a alguns minutos.</p>
       <button class="btn primary" id="btnReviewAgain">Verificar de novo</button>`
    : '';
  $('reviewDone').innerHTML = `
    <h2>${review.done ? 'Revisão concluída' : 'Nada para revisar agora'}</h2>
    <p class="muted">${review.done
      ? `${review.done} resposta(s) enviada(s) ao Anki.`
      : 'Este baralho não tem cartões vencidos no momento.'}</p>
    ${review.done
      ? `<dl class="review-tally">${[1, 2, 3, 4].map((e) => `<div><dt>${EASE_LABEL[e]}</dt><dd>${s[e]}</dd></div>`).join('')}</dl>`
      : ''}
    ${later}
    <button class="btn" id="btnReviewFinish">Fechar</button>`;
  setReviewMode('done');
  $('btnReviewFinish').onclick = closeReview;
  if ($('btnReviewAgain')) $('btnReviewAgain').onclick = () => finishReviewQueue();
}

function closeReview() {
  $('review').classList.add('hidden');
  if (review.done) toast(`${review.done} resposta(s) enviada(s) ao Anki.`);
}

async function editReviewCard() {
  const it = reviewItem();
  if (!it || it.source !== 'vault') return;
  closeReview();
  await selectFolder(it.cardDir);
  await openCard(it.path);
}
