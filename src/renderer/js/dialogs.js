/* global $, esc */
// Avisos (toast) e caixas de diálogo.
'use strict';

let toastTimer;
function toast(msg, isError) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('error', !!isError);
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), isError ? 6000 : 2600);
}

async function attempt(fn) {
  try { return await fn(); } catch (e) { toast(e.message, true); return undefined; }
}

let modalResolve = null;
function modal({ title, body, actions, onOpen }) {
  return new Promise((resolve) => {
    closeModal(undefined);
    modalResolve = resolve;
    $('modalTitle').textContent = title;
    const mb = $('modalBody');
    mb.innerHTML = '';
    if (typeof body === 'string') mb.innerHTML = body; else if (body) mb.appendChild(body);
    setModalActions(actions || [{ label: 'OK', value: true, primary: true }]);
    const ma = $('modalActions');
    $('modalBackdrop').classList.remove('hidden');
    if (onOpen) onOpen(mb, ma);
    const first = mb.querySelector('input, select, textarea') || ma.querySelector('.primary');
    if (first) setTimeout(() => first.focus(), 20);
  });
}
function closeModal(value) {
  $('modalBackdrop').classList.add('hidden');
  if (modalResolve) { const r = modalResolve; modalResolve = null; r(value); }
}
// value pode ser uma função; com keepOpen, a caixa continua aberta se ela devolver false
function setModalActions(actions) {
  const ma = $('modalActions');
  ma.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = 'btn' + (a.primary ? ' primary' : '') + (a.danger ? ' danger' : '');
    b.textContent = a.label;
    b.onclick = async () => {
      const v = typeof a.value === 'function' ? await a.value() : a.value;
      if (v === false && a.keepOpen) return;
      closeModal(v);
    };
    ma.appendChild(b);
  }
}

async function promptText(title, label, value = '') {
  const wrap = document.createElement('div');
  wrap.innerHTML = `<div class="field"><label for="promptInput">${esc(label)}</label><input type="text" id="promptInput"></div>`;
  const input = wrap.querySelector('input');
  input.value = value;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); closeModal(input.value.trim()); }
  });
  const r = await modal({
    title, body: wrap,
    actions: [{ label: 'Cancelar', value: null }, { label: 'OK', primary: true, value: () => input.value.trim() }],
    onOpen: () => setTimeout(() => input.select(), 30),
  });
  return r || null;
}

function confirmBox(title, text, okLabel = 'Confirmar', danger = false) {
  return modal({
    title, body: `<p>${text}</p>`,
    actions: [{ label: 'Cancelar', value: false }, { label: okLabel, value: true, primary: !danger, danger }],
  });
}
