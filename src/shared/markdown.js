// Renderizador Markdown compartilhado (pré-visualização e exportação para o Anki).
// Modos:
//   'preview' -> fórmulas renderizadas com KaTeX, imagens via protocolo vaultimg://
//   'anki'    -> fórmulas viram \( \) / \[ \] (MathJax do Anki), imagens viram <img src="nome">
const path = require('path');
const MarkdownIt = require('markdown-it');
const katex = require('katex');
require('katex/contrib/mhchem');

const ASSETS_DIR = 'media';

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isWs(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

// ---------- Regras de matemática ----------

// Delimitadores copiados de textos escapados podem ter duas ou quatro barras.
// Só os delimitadores são reconhecidos; comandos e quebras LaTeX ficam intactos.
const bracketDelimiters = [4, 2, 1].map((count) => ({
  open: '\\'.repeat(count) + '[',
  close: '\\'.repeat(count) + ']',
}));

function findMathClose(src, close, from, max = src.length) {
  let end = src.indexOf(close, from);
  while (end >= 0 && end + close.length <= max) {
    if (src[end - 1] !== '\\') return end;
    end = src.indexOf(close, end + 1);
  }
  return -1;
}

function replaceBracketMath(text, replacement) {
  return text.replace(/(?<!\\)(\\{4}|\\{2}|\\)\[([\s\S]*?)(?<!\\)\1\]/g,
    (_match, _slashes, content) => replacement(content));
}

function mathInline(state, silent) {
  const src = state.src;
  const start = state.pos;
  const max = state.posMax;

  // \( ... \)
  if (src.charCodeAt(start) === 0x5c /* \ */ && src.charCodeAt(start + 1) === 0x28 /* ( */) {
    const end = src.indexOf('\\)', start + 2);
    if (end < 0 || end > max) return false;
    if (!silent) {
      const t = state.push('math_inline', 'math', 0);
      t.content = src.slice(start + 2, end);
      t.markup = '\\(';
    }
    state.pos = end + 2;
    return true;
  }
  // Fórmulas com colchetes, inclusive delimitadores escapados, no parágrafo.
  const bracket = bracketDelimiters.find(({ open }) => src.startsWith(open, start));
  if (bracket) {
    const end = findMathClose(src, bracket.close, start + bracket.open.length, max);
    if (end < 0) return false;
    if (!silent) {
      const t = state.push('math_display_inline', 'math', 0);
      t.content = src.slice(start + bracket.open.length, end);
      t.markup = bracket.open;
    }
    state.pos = end + bracket.close.length;
    return true;
  }

  if (src.charCodeAt(start) !== 0x24 /* $ */) return false;

  // $$ ... $$ dentro de um parágrafo
  if (src.charCodeAt(start + 1) === 0x24) {
    const end = src.indexOf('$$', start + 2);
    if (end < 0 || end > max) return false;
    if (!silent) {
      const t = state.push('math_display_inline', 'math', 0);
      t.content = src.slice(start + 2, end);
      t.markup = '$$';
    }
    state.pos = end + 2;
    return true;
  }

  // $ ... $  (regras do Pandoc: sem espaço após abrir/antes de fechar, sem dígito após fechar)
  const next = src[start + 1];
  if (!next || isWs(next)) return false;
  let end = start + 1;
  for (;;) {
    end = src.indexOf('$', end);
    if (end < 0 || end >= max) return false;
    if (src[end - 1] === '\\') { end++; continue; }
    break;
  }
  if (end === start + 1) return false;
  if (isWs(src[end - 1])) return false;
  if (/[0-9]/.test(src[end + 1] || '')) return false;

  if (!silent) {
    const t = state.push('math_inline', 'math', 0);
    t.content = src.slice(start + 1, end);
    t.markup = '$';
  }
  state.pos = end + 1;
  return true;
}

function mathBlock(state, startLine, endLine, silent) {
  let pos = state.bMarks[startLine] + state.tShift[startLine];
  let max = state.eMarks[startLine];
  if (pos + 2 > max) return false;
  const delimiter = state.src.startsWith('$$', pos)
    ? { open: '$$', close: '$$' }
    : bracketDelimiters.find(({ open }) => state.src.startsWith(open, pos));
  if (!delimiter) return false;
  const { open, close } = delimiter;

  pos += open.length;
  let firstLine = state.src.slice(pos, max);
  let lastLine = '';
  let next = startLine;
  let found = false;

  if (firstLine.trim().endsWith(close) &&
      findMathClose(firstLine.trim(), close, 0) === firstLine.trim().length - close.length) {
    const t = firstLine.trim();
    firstLine = t.slice(0, t.length - close.length);
    found = true;
  }

  while (!found) {
    next++;
    if (next >= endLine) break;
    pos = state.bMarks[next] + state.tShift[next];
    max = state.eMarks[next];
    const line = state.src.slice(pos, max);
    const trimmed = line.trimEnd();
    const closingPos = trimmed.length - close.length;
    if (trimmed.endsWith(close) && findMathClose(trimmed, close, closingPos) === closingPos) {
      lastLine = line.slice(0, closingPos);
      found = true;
    }
  }
  if (!found) return false;
  if (silent) return true;

  state.line = next + 1;
  const token = state.push('math_block', 'math', 0);
  token.block = true;
  let content = '';
  if (firstLine.trim()) content += firstLine + '\n';
  if (next > startLine) content += state.getLines(startLine + 1, next, state.tShift[startLine], true);
  if (lastLine.trim()) content += lastLine;
  token.content = content;
  token.map = [startLine, state.line];
  token.markup = open;
  return true;
}

// ![[imagem.png]] (estilo Obsidian) ou ![[imagem.png|300]]
function wikiEmbed(state, silent) {
  const src = state.src;
  const pos = state.pos;
  if (!src.startsWith('![[', pos)) return false;
  const end = src.indexOf(']]', pos + 3);
  if (end < 0 || end > state.posMax) return false;
  const inner = src.slice(pos + 3, end);
  if (!inner || inner.includes('\n')) return false;
  if (!silent) {
    const t = state.push('wiki_embed', 'img', 0);
    const [name, size] = inner.split('|');
    t.content = name.trim();
    t.meta = { width: size && /^\d+$/.test(size.trim()) ? size.trim() : null };
  }
  state.pos = end + 2;
  return true;
}

// ---------- Resolução de imagens ----------

function isExternal(src) {
  return /^(https?:|data:|vaultimg:|file:)/i.test(src);
}

// Retorna caminho relativo ao vault (com '/').
// "media/x.png" e "/media/x.png" são relativos à raiz do vault;
// "./x.png" e "../x.png" são relativos à pasta do cartão.
function resolveVaultRel(src, env) {
  let s = src;
  try { s = decodeURIComponent(src); } catch (_) { /* mantém */ }
  s = s.replace(/\\/g, '/');
  if (s.startsWith('./') || s.startsWith('../')) {
    return path.posix.normalize(path.posix.join(env.cardDir || '', s)).replace(/^(\.\.\/)+/, '');
  }
  return path.posix.normalize(s.replace(/^\/+/, ''));
}

function imageUrl(vaultRel, env) {
  if (env.mode === 'anki') {
    const name = path.posix.basename(vaultRel);
    env.images = env.images || [];
    if (!env.images.some((i) => i.rel === vaultRel)) env.images.push({ rel: vaultRel, name });
    return name;
  }
  return 'vaultimg://local/' + vaultRel.split('/').map(encodeURIComponent).join('/');
}

// ---------- Fábrica ----------

function renderMath(content, display, env) {
  if (env.mode === 'anki') {
    return display
      ? '\\[' + escapeHtml(content) + '\\]'
      : '\\(' + escapeHtml(content) + '\\)';
  }
  try {
    return katex.renderToString(content, {
      displayMode: display,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      output: 'htmlAndMathml',
    });
  } catch (e) {
    return '<span class="math-error" title="' + escapeHtml(e.message) + '">' + escapeHtml(content) + '</span>';
  }
}

function createMarkdown() {
  const md = new MarkdownIt({ html: true, linkify: true, breaks: true, typographer: false });

  md.inline.ruler.before('escape', 'math_inline', mathInline);
  md.inline.ruler.before('image', 'wiki_embed', wikiEmbed);
  md.block.ruler.before('fence', 'math_block', mathBlock, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  });

  md.renderer.rules.math_inline = (tokens, idx, _o, env) => renderMath(tokens[idx].content, false, env);
  md.renderer.rules.math_display_inline = (tokens, idx, _o, env) => renderMath(tokens[idx].content, true, env);
  md.renderer.rules.math_block = (tokens, idx, _o, env) => {
    const html = renderMath(tokens[idx].content, true, env);
    return env.mode === 'anki' ? '<div>' + html + '</div>\n' : '<div class="math-block">' + html + '</div>\n';
  };

  md.renderer.rules.wiki_embed = (tokens, idx, _o, env) => {
    const t = tokens[idx];
    const rel = t.content.includes('/') ? path.posix.normalize(t.content) : ASSETS_DIR + '/' + t.content;
    const w = t.meta && t.meta.width ? ' width="' + t.meta.width + '"' : '';
    return '<img src="' + escapeHtml(imageUrl(rel, env)) + '" alt="' + escapeHtml(path.posix.basename(t.content)) + '"' + w + '>';
  };

  const defaultImage = md.renderer.rules.image;
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const src = token.attrGet('src') || '';
    if (src && !isExternal(src)) {
      token.attrSet('src', imageUrl(resolveVaultRel(src, env), env));
    }
    return defaultImage(tokens, idx, options, env, self);
  };

  // Links externos abrem no navegador (tratado pelo processo principal)
  return md;
}

const shared = createMarkdown();

/**
 * @param {string} text  markdown
 * @param {object} opts  { mode: 'preview'|'anki', cardDir: 'pasta/sub' }
 * @returns {{html: string, images: Array<{rel: string, name: string}>}}
 */
function render(text, opts = {}) {
  const env = { mode: opts.mode || 'preview', cardDir: opts.cardDir || '', images: [] };
  const html = shared.render(text || '', env);
  return { html, images: env.images };
}

// Renderiza as fórmulas (\( \), \[ \], [$] [/$]) dentro de HTML vindo do Anki
function decodeMathEntities(s) {
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}
function renderHtmlMath(html) {
  const env = { mode: 'preview' };
  const k = (c, d) => renderMath(decodeMathEntities(c), d, env);
  return replaceBracketMath(String(html || ''), (c) => k(c, true))
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, c) => k(c, false))
    .replace(/\[\$\$\]([\s\S]*?)\[\/\$\$\]/g, (_, c) => k(c, true))
    .replace(/\[\$\]([\s\S]*?)\[\/\$\]/g, (_, c) => k(c, false));
}

module.exports = { render, renderHtmlMath, replaceBracketMath, ASSETS_DIR };
