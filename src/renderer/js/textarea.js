/* global api, $, state, attempt, updatePreviews, scheduleSave */
// Edição de texto: barra de formatação, imagens coladas ou arrastadas.
'use strict';

function activeTextarea() {
  const a = document.activeElement;
  if (a === $('frontInput') || a === $('backInput')) return a;
  return state.lastTextarea || $('frontInput');
}

function insertAt(ta, before, after = '', placeholder = '') {
  ta.focus();
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const sel = ta.value.slice(s, e) || placeholder;
  ta.setRangeText(before + sel + after, s, e, 'end');
  ta.selectionStart = s + before.length;
  ta.selectionEnd = s + before.length + sel.length;
  ta.dispatchEvent(new Event('input'));
}

function insertSnippet(kind) {
  const ta = activeTextarea();
  const nl = ta.selectionStart > 0 && ta.value[ta.selectionStart - 1] !== '\n' ? '\n' : '';
  if (kind === 'inline-math') return insertAt(ta, '$', '$', 'x^2');
  if (kind === 'block-math') return insertAt(ta, nl + '$$\n', '\n$$\n', '\\int_a^b f(x)\\,dx');
  if (kind === 'list') return insertAt(ta, nl + '- ', '', 'item');
  if (kind === 'ordered-list') return insertAt(ta, nl + '1. ', '', 'item');
  if (kind === 'link') return insertAt(ta, '[', '](https://)', 'texto do link');
  if (kind === 'image') return pickImage(ta);
}

function insertImages(ta, names) {
  if (!names || !names.length) return;
  const text = names.map((n) => `![](${n})`).join('\n');
  ta.focus();
  ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
  ta.dispatchEvent(new Event('input'));
}

async function pickImage(ta) {
  const names = await attempt(() => api.pickImages());
  insertImages(ta, names);
}

async function saveImageFiles(ta, files) {
  const names = [];
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue;
    const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
    const name = f.name && f.name !== 'image.png' ? f.name : `colado-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}.${ext}`;
    const buf = new Uint8Array(await f.arrayBuffer());
    const n = await attempt(() => api.saveImage(name, buf));
    if (n) names.push(n);
  }
  insertImages(ta, names);
}

function setupTextarea(ta) {
  ta.addEventListener('focus', () => { state.lastTextarea = ta; });
  ta.addEventListener('input', () => {
    if (!state.card) return;
    clearTimeout(ta._pv);
    ta._pv = setTimeout(updatePreviews, 120);
    scheduleSave();
  });
  ta.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData.files || [])].filter((f) => f.type.startsWith('image/'));
    if (files.length) {
      e.preventDefault();
      saveImageFiles(ta, files);
    }
  });
  ta.addEventListener('dragover', (e) => {
    if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); ta.classList.add('dragover'); }
  });
  ta.addEventListener('dragleave', () => ta.classList.remove('dragover'));
  ta.addEventListener('drop', (e) => {
    ta.classList.remove('dragover');
    const files = [...(e.dataTransfer.files || [])];
    if (files.length) {
      e.preventDefault();
      // posiciona o cursor onde soltou é difícil num textarea; insere na posição atual
      saveImageFiles(ta, files);
    }
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.ctrlKey) {
      e.preventDefault();
      ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    }
  });
}
