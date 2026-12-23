/* global api, iconPaths, state, $, esc, store, renderMd, folderLabel, selectFolder, openCard, attempt */
'use strict';

// ---------- Aba "Grafo": pastas e cartões como uma rede de nós ----------
// Pastas = círculos grandes com anel e ícone (o tamanho cresce com o número de cartões).
// Cartões = pequenos retângulos, como uma fichinha, na cor do assunto da pasta.
// Cada assunto de primeiro nível ganha uma cor própria, herdada pelas subpastas e cartões.

const GRAPH_HUES = [160, 205, 265, 330, 28, 48, 95, 185, 295, 5, 230, 130];
const GRAPH_DEFAULTS = { showCards: true, tagLinks: false, cardLabels: false, size: 1, repel: 1, dist: 1 };

const graph = {
  active: false,
  loaded: false,
  nodes: [],
  links: [],
  byId: new Map(),
  cam: { x: 0, y: 0, k: 1 },
  alpha: 0,
  alphaTarget: 0,
  raf: 0,
  hover: null,
  selected: null,
  pointer: null,
  query: '',
  matches: null,
  collapsed: new Set(store.get('graphCollapsed', [])),
  opts: Object.assign({}, GRAPH_DEFAULTS, store.get('graphOpts', {})),
  colors: null,
  w: 0,
  h: 0,
  dpr: 1,
  fitted: false,
  autoFit: false, // acompanha a acomodação inicial até o usuário mexer na câmera
};

// Os ícones guardam marcação SVG (<path d="…"/>); o canvas precisa só dos dados "d"
const svgPathData = (markup) => [...markup.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]).join(' ');
const folderGlyph = new Path2D(svgPathData(iconPaths.folder));
const rootGlyph = new Path2D(svgPathData(iconPaths.layers));

// ---------- Dados ----------
function cardLabel(front) {
  const text = String(front || '')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ƒ ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\\[a-zA-Z]+/g, '')
    .replace(/[#*_`>~${}\\]/g, '');
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) || 'Cartão vazio';
  return line.length > 44 ? line.slice(0, 42).trimEnd() + '…' : line;
}

async function loadGraphData() {
  const [tree, cards] = await Promise.all([api.tree(), api.listCards('', true)]);
  graph.tree = tree;
  graph.cards = cards;
  buildGraph();
}

function buildGraph() {
  const old = graph.byId;
  const nodes = [];
  const links = [];
  const byId = new Map();
  let fresh = 0;

  const add = (n, near) => {
    const o = old.get(n.id);
    if (o) {
      n.x = o.x; n.y = o.y; n.vx = o.vx; n.vy = o.vy;
    } else {
      const a = Math.random() * Math.PI * 2;
      const r = near ? 30 + Math.random() * 40 : 0;
      n.x = (near ? near.x : 0) + Math.cos(a) * r;
      n.y = (near ? near.y : 0) + Math.sin(a) * r;
      n.vx = 0; n.vy = 0;
      fresh++;
    }
    n.deg = 0;
    nodes.push(n);
    byId.set(n.id, n);
    return n;
  };
  const link = (s, t, kind) => { links.push({ s, t, kind }); s.deg++; t.deg++; };

  const walk = (f, parent, depth, hue) => {
    const n = add({
      id: 'f:' + f.path, kind: 'folder', path: f.path, root: depth === 0,
      name: depth === 0 ? 'Todos os assuntos' : f.name,
      total: f.total, count: f.count, subfolders: f.children.length,
      depth, hue, parent, collapsed: depth > 0 && graph.collapsed.has(f.path),
    }, parent);
    if (parent) link(parent, n, 'folder');
    if (n.collapsed) return;
    f.children.forEach((c, i) => walk(c, n, depth + 1, depth === 0 ? GRAPH_HUES[i % GRAPH_HUES.length] : hue));
  };
  if (graph.tree) walk(graph.tree, null, 0, null);

  const visibleCards = [];
  if (graph.opts.showCards) {
    for (const c of graph.cards || []) {
      const folder = byId.get('f:' + c.folder);
      if (!folder || folder.collapsed) continue;
      const n = add({
        id: 'c:' + c.path, kind: 'card', path: c.path, folder: c.folder,
        label: cardLabel(c.front), card: c, hue: folder.hue, parent: folder,
      }, folder);
      link(folder, n, 'card');
      visibleCards.push(n);
    }
  }

  // Cartões com a mesma tag: liga em cadeia (evita uma teia densa demais)
  if (graph.opts.tagLinks) {
    const byTag = new Map();
    for (const n of visibleCards) {
      for (const t of n.card.tags || []) {
        if (!byTag.has(t)) byTag.set(t, []);
        byTag.get(t).push(n);
      }
    }
    const seen = new Set();
    for (const group of byTag.values()) {
      for (let i = 1; i < group.length; i++) {
        const key = group[i - 1].id + '|' + group[i].id;
        if (seen.has(key)) continue;
        seen.add(key);
        link(group[i - 1], group[i], 'tag');
      }
    }
  }

  for (const n of nodes) n.r = nodeRadius(n);
  for (const l of links) {
    const d = graph.opts.dist;
    l.len = l.kind === 'folder' ? (60 + l.s.r + l.t.r) * d : l.kind === 'card' ? (l.s.r + 26) * d : 70 * d;
    l.strength = (l.kind === 'tag' ? 0.25 : 1) / Math.min(l.s.deg, l.t.deg);
    l.bias = l.s.deg / (l.s.deg + l.t.deg);
  }

  graph.nodes = nodes;
  graph.links = links;
  graph.byId = byId;
  if (graph.hover && !byId.has(graph.hover.id)) graph.hover = null;
  if (graph.selected) graph.selected = byId.get(graph.selected.id) || null;
  updateMatches();
  updateGraphStats();
  renderGraphInfo();
  $('graphEmpty').classList.toggle('hidden', nodes.length > 1);

  if (fresh) {
    // Pré-acomoda os nós novos antes de mostrar, para não começar como um novelo
    graph.alpha = 1;
    const pre = fresh > nodes.length / 2 ? 160 : 40;
    for (let i = 0; i < pre; i++) simulate();
  }
  if (!graph.fitted && nodes.length) { fitGraph(false); graph.fitted = true; graph.autoFit = true; }
  reheat(fresh ? 0.6 : 0.15);
}

function nodeRadius(n) {
  const s = graph.opts.size;
  if (n.kind === 'card') return 5 * s;
  if (n.root) return 26 * s;
  return Math.min(32, 11 + 3 * Math.sqrt(n.total || 0)) * s;
}

// ---------- Simulação de forças ----------
function simulate() {
  const ns = graph.nodes;
  const alpha = graph.alpha;
  const rep = graph.opts.repel;
  const folders = ns.filter((n) => n.kind === 'folder');
  const cards = ns.filter((n) => n.kind === 'card');
  const charge = (n) => (n.kind === 'card' ? 45 : n.root ? 600 : 260 + 30 * Math.sqrt(n.total || 0)) * rep;

  const push = (a, b, qa, qb) => {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let d2 = dx * dx + dy * dy;
    if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
    const minD = a.r + b.r + 4;
    if (d2 < minD * minD) d2 = Math.max(d2 * 0.5, 1); // empurra mais forte quando se sobrepõem
    const f = alpha / d2;
    a.vx -= dx * qb * f; a.vy -= dy * qb * f;
    b.vx += dx * qa * f; b.vy += dy * qa * f;
  };

  // Pastas entre si e pastas × cartões: exato (são poucas pastas)
  for (let i = 0; i < folders.length; i++) {
    const a = folders[i];
    const qa = charge(a);
    for (let j = i + 1; j < folders.length; j++) push(a, folders[j], qa, charge(folders[j]));
    for (const c of cards) push(a, c, qa, charge(c) * 0.6);
  }

  // Cartões entre si: só vizinhos próximos, por grade espacial
  const CELL = 90;
  const grid = new Map();
  for (const c of cards) {
    const key = Math.floor(c.x / CELL) + ',' + Math.floor(c.y / CELL);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(c);
  }
  const qc = 45 * rep;
  for (const c of cards) {
    const gx = Math.floor(c.x / CELL);
    const gy = Math.floor(c.y / CELL);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const cell = grid.get((gx + ox) + ',' + (gy + oy));
        if (!cell) continue;
        for (const o of cell) if (o.id > c.id) push(c, o, qc, qc);
      }
    }
  }

  // Molas dos links
  for (const l of graph.links) {
    const { s, t } = l;
    let dx = t.x + t.vx - s.x - s.vx;
    let dy = t.y + t.vy - s.y - s.vy;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const k = ((d - l.len) / d) * alpha * l.strength;
    dx *= k; dy *= k;
    t.vx -= dx * l.bias; t.vy -= dy * l.bias;
    s.vx += dx * (1 - l.bias); s.vy += dy * (1 - l.bias);
  }

  // Gravidade fraca para o centro + integração
  const drag = graph.pointer && graph.pointer.node;
  for (const n of ns) {
    n.vx -= n.x * 0.012 * alpha;
    n.vy -= n.y * 0.012 * alpha;
    if (n === drag) { n.vx = 0; n.vy = 0; continue; }
    n.vx *= 0.6; n.vy *= 0.6;
    n.x += n.vx; n.y += n.vy;
  }
  graph.alpha += (graph.alphaTarget - graph.alpha) * 0.0228;
}

function reheat(a) {
  graph.alpha = Math.max(graph.alpha, a);
  startLoop();
}

function startLoop() {
  if (graph.raf || !graph.active) return;
  const frame = () => {
    graph.raf = 0;
    if (!graph.active) return;
    const running = graph.alpha > 0.004 || graph.alphaTarget > 0;
    if (running) simulate();
    if (graph.autoFit && running) fitGraph(false, true);
    drawGraph();
    if (running) graph.raf = requestAnimationFrame(frame);
  };
  graph.raf = requestAnimationFrame(frame);
}
const requestDraw = startLoop;

// ---------- Câmera ----------
function toWorld(sx, sy) {
  const { cam } = graph;
  return { x: (sx - graph.w / 2 - cam.x) / cam.k, y: (sy - graph.h / 2 - cam.y) / cam.k };
}
function toScreen(x, y) {
  const { cam } = graph;
  return { x: x * cam.k + graph.w / 2 + cam.x, y: y * cam.k + graph.h / 2 + cam.y };
}
function zoomAt(sx, sy, factor) {
  graph.autoFit = false;
  const p = toWorld(sx, sy);
  const k = Math.min(4, Math.max(0.08, graph.cam.k * factor));
  graph.cam.k = k;
  graph.cam.x = sx - graph.w / 2 - p.x * k;
  graph.cam.y = sy - graph.h / 2 - p.y * k;
  requestDraw();
}
function fitGraph(redraw = true, smooth = false) {
  if (!graph.nodes.length || !graph.w) return;
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const n of graph.nodes) {
    x0 = Math.min(x0, n.x - n.r); y0 = Math.min(y0, n.y - n.r);
    x1 = Math.max(x1, n.x + n.r); y1 = Math.max(y1, n.y + n.r);
  }
  // Área livre: desconta o painel de controles à esquerda quando há espaço
  const panel = $('graphPanel');
  const left = graph.w > 900 && panel ? panel.offsetWidth + 28 : 40;
  const pad = 50;
  const aw = graph.w - left - pad;
  const ah = graph.h - pad * 2;
  const k = Math.min(2, Math.max(0.08, Math.min(aw / (x1 - x0 || 1), ah / (y1 - y0 || 1))));
  const target = {
    k,
    x: left + aw / 2 - graph.w / 2 - ((x0 + x1) / 2) * k,
    y: -((y0 + y1) / 2) * k,
  };
  if (smooth) {
    for (const key of ['k', 'x', 'y']) graph.cam[key] += (target[key] - graph.cam[key]) * 0.12;
  } else {
    Object.assign(graph.cam, target);
  }
  if (redraw) requestDraw();
}

// ---------- Cores ----------
function readGraphColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name) => cs.getPropertyValue(name).trim();
  const light = document.documentElement.dataset.theme === 'light';
  graph.colors = {
    light,
    accent: v('--accent'),
    text: v('--text'),
    muted: v('--muted'),
    line: v('--line'),
    panel: v('--panel'),
    bg: v('--bg'),
  };
}
function hueColor(h, role) {
  const light = graph.colors.light;
  if (h === null || h === undefined) return role === 'soft' ? graph.colors.panel : graph.colors.accent;
  if (role === 'ring') return light ? `hsl(${h} 55% 36%)` : `hsl(${h} 72% 68%)`;
  if (role === 'soft') return light ? `hsl(${h} 50% 90%)` : `hsl(${h} 32% 22%)`;
  if (role === 'card') return light ? `hsl(${h} 38% 52%)` : `hsl(${h} 38% 62%)`;
  if (role === 'link') return light ? `hsl(${h} 40% 45% / .55)` : `hsl(${h} 55% 65% / .55)`;
  return `hsl(${h} 50% 50%)`;
}

// ---------- Destaques ----------
function updateMatches() {
  const q = graph.query.trim().toLowerCase();
  if (!q) { graph.matches = null; return; }
  const m = new Set();
  for (const n of graph.nodes) {
    if (n.kind === 'card') {
      const c = n.card;
      if (c.front.toLowerCase().includes(q) || c.back.toLowerCase().includes(q) || (c.tags || []).some((t) => t.toLowerCase().includes(q))) {
        m.add(n);
        for (let p = n.parent; p; p = p.parent) m.add(p);
      }
    } else if (!n.root && n.name.toLowerCase().includes(q)) {
      m.add(n);
      for (let p = n.parent; p; p = p.parent) m.add(p);
    }
  }
  graph.matches = m;
}

function focusSet() {
  const f = graph.hover || graph.selected;
  if (!f) return null;
  const s = new Set([f]);
  for (const l of graph.links) {
    if (l.s === f) s.add(l.t);
    else if (l.t === f) s.add(l.s);
  }
  return s;
}

// ---------- Desenho ----------
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawGraph() {
  const cv = $('graphCanvas');
  const ctx = cv.getContext('2d');
  const { cam, w, h, dpr } = graph;
  if (!graph.colors) readGraphColors();
  const C = graph.colors;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.setTransform(dpr * cam.k, 0, 0, dpr * cam.k, dpr * (w / 2 + cam.x), dpr * (h / 2 + cam.y));

  const focus = focusSet();
  const matches = graph.matches;
  const lit = (n) => (focus ? focus.has(n) : matches ? matches.has(n) : true);
  const DIM = 0.14;
  const px = 1 / cam.k; // 1 pixel de tela em unidades do mundo

  // Links: cartões (finos), tags (tracejados), pastas (grossos, na cor do assunto)
  for (const pass of ['card', 'tag', 'folder']) {
    for (const l of graph.links) {
      if (l.kind !== pass) continue;
      const on = lit(l.s) && lit(l.t);
      const hot = focus && on && (focus.has(l.s) && focus.has(l.t)) && (l.s === (graph.hover || graph.selected) || l.t === (graph.hover || graph.selected));
      ctx.globalAlpha = on ? 1 : DIM;
      ctx.beginPath();
      ctx.moveTo(l.s.x, l.s.y);
      ctx.lineTo(l.t.x, l.t.y);
      if (pass === 'folder') {
        ctx.strokeStyle = hot ? C.accent : hueColor(l.t.hue, 'link');
        ctx.lineWidth = Math.max(2.2, 1.6 * px);
        ctx.setLineDash([]);
      } else if (pass === 'tag') {
        ctx.strokeStyle = hot ? C.accent : C.muted;
        ctx.globalAlpha *= hot ? 0.9 : 0.4;
        ctx.lineWidth = Math.max(0.8, 1 * px);
        ctx.setLineDash([4 * px, 4 * px]);
      } else {
        ctx.strokeStyle = hot ? C.accent : C.line;
        ctx.globalAlpha *= hot ? 0.95 : 0.9;
        ctx.lineWidth = Math.max(0.6, (hot ? 1.4 : 1) * px);
        ctx.setLineDash([]);
      }
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);

  // Cartões: fichinhas retangulares
  for (const n of graph.nodes) {
    if (n.kind !== 'card') continue;
    const on = lit(n);
    const r = n.r;
    const isSel = n === graph.selected || n === graph.hover;
    ctx.globalAlpha = on ? 1 : DIM;
    roundRect(ctx, n.x - r * 0.8, n.y - r, r * 1.6, r * 2, r * 0.35);
    ctx.fillStyle = isSel ? C.accent : hueColor(n.hue, 'card');
    ctx.fill();
    ctx.lineWidth = isSel ? 2 * px : Math.max(0.6, 1 * px);
    ctx.strokeStyle = isSel ? C.text : C.bg;
    ctx.stroke();
    if (n.card.ankiId && cam.k > 0.9) {
      ctx.beginPath();
      ctx.arc(n.x + r * 0.8, n.y - r, r * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = C.accent;
      ctx.fill();
    }
  }

  // Pastas: círculo com anel colorido e ícone
  for (const n of graph.nodes) {
    if (n.kind !== 'folder') continue;
    const on = lit(n);
    const isSel = n === graph.selected || n === graph.hover;
    ctx.globalAlpha = on ? 1 : DIM + 0.1;
    const ring = n.root ? C.accent : hueColor(n.hue, 'ring');
    if (isSel) {
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r + 7 * px + 3, 0, Math.PI * 2);
      ctx.fillStyle = ring;
      ctx.globalAlpha *= 0.22;
      ctx.fill();
      ctx.globalAlpha = on ? 1 : DIM + 0.1;
    }
    ctx.beginPath();
    ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
    ctx.fillStyle = n.root ? C.panel : hueColor(n.hue, 'soft');
    ctx.fill();
    ctx.lineWidth = n.root ? 4 : 3;
    ctx.strokeStyle = ring;
    ctx.stroke();
    if (n.root) {
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r + 6, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    if (n.collapsed) {
      // pasta recolhida: anel tracejado externo
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r + 6, 0, Math.PI * 2);
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (n.r * cam.k > 9) {
      const s = (n.r * 1.05) / 24;
      ctx.save();
      ctx.translate(n.x - 12 * s, n.y - 12 * s);
      ctx.scale(s, s);
      ctx.strokeStyle = ring;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke(n.root ? rootGlyph : folderGlyph);
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;

  // Rótulos em pixels de tela (sempre nítidos)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.lineJoin = 'round';
  const showCardLabels = graph.opts.cardLabels || cam.k >= 1.6;
  for (const n of graph.nodes) {
    const on = lit(n);
    let text;
    let font;
    let color;
    if (n.kind === 'folder') {
      if (cam.k < 0.22 && !n.root && n.depth > 1 && !(focus && focus.has(n))) continue;
      text = n.root ? n.name : n.name + (n.collapsed ? `  (+${n.total})` : '');
      font = `${n.root ? 700 : 600} ${n.root ? 14 : 13}px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`;
      color = C.text;
    } else {
      const special = (focus && focus.has(n)) || (matches && matches.has(n));
      if (!showCardLabels && !special) continue;
      text = n.label;
      font = '400 11.5px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
      color = special ? C.text : C.muted;
    }
    const p = toScreen(n.x, n.y + n.r);
    if (p.x < -200 || p.x > w + 200 || p.y < -40 || p.y > h + 40) continue;
    ctx.globalAlpha = on ? 1 : 0.25;
    ctx.font = font;
    ctx.lineWidth = 4;
    ctx.strokeStyle = C.panel;
    const y = p.y + (n.kind === 'folder' ? 7 + (n.root ? 6 : 0) : 4);
    ctx.strokeText(text, p.x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, p.x, y);
  }
  ctx.globalAlpha = 1;
}

// ---------- Interação ----------
function nodeAt(sx, sy) {
  const p = toWorld(sx, sy);
  const tol = 4 / graph.cam.k;
  let best = null;
  let bestD = Infinity;
  for (const n of graph.nodes) {
    const dx = p.x - n.x;
    const dy = p.y - n.y;
    const d = Math.sqrt(dx * dx + dy * dy) - n.r - (n.root ? 6 : 0);
    if (d < tol && d < bestD && !(n.kind === 'card' && best && best.kind === 'folder' && d > -n.r)) { best = n; bestD = d; }
  }
  return best;
}

function canvasPoint(e) {
  const r = $('graphCanvas').getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function bindGraphCanvas() {
  const cv = $('graphCanvas');
  cv.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const p = canvasPoint(e);
    const node = nodeAt(p.x, p.y);
    graph.autoFit = false;
    graph.pointer = { node, sx: p.x, sy: p.y, cx: graph.cam.x, cy: graph.cam.y, moved: false };
    cv.setPointerCapture(e.pointerId);
    cv.classList.add(node ? 'grabbing-node' : 'grabbing');
  });
  cv.addEventListener('pointermove', (e) => {
    const p = canvasPoint(e);
    const ptr = graph.pointer;
    if (ptr) {
      if (!ptr.moved && Math.hypot(p.x - ptr.sx, p.y - ptr.sy) > 3) {
        ptr.moved = true;
        if (ptr.node) { graph.alphaTarget = 0.25; reheat(0.25); }
      }
      if (!ptr.moved) return;
      if (ptr.node) {
        const w = toWorld(p.x, p.y);
        ptr.node.x = w.x; ptr.node.y = w.y;
      } else {
        graph.cam.x = ptr.cx + (p.x - ptr.sx);
        graph.cam.y = ptr.cy + (p.y - ptr.sy);
      }
      requestDraw();
      return;
    }
    const n = nodeAt(p.x, p.y);
    if (n !== graph.hover) {
      graph.hover = n;
      cv.style.cursor = n ? 'pointer' : '';
      requestDraw();
    }
  });
  const end = (e) => {
    const ptr = graph.pointer;
    if (!ptr) return;
    graph.pointer = null;
    graph.alphaTarget = 0;
    cv.classList.remove('grabbing', 'grabbing-node');
    if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
    if (!ptr.moved && e.type === 'pointerup') selectGraphNode(ptr.node);
    requestDraw();
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('pointerleave', () => {
    if (graph.hover && !graph.pointer) { graph.hover = null; requestDraw(); }
  });
  cv.addEventListener('dblclick', (e) => {
    const p = canvasPoint(e);
    const n = nodeAt(p.x, p.y);
    if (!n) return;
    if (n.kind === 'card') openGraphCard(n);
    else if (!n.root) toggleGraphFolder(n);
  });
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = canvasPoint(e);
    zoomAt(p.x, p.y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)));
  }, { passive: false });

  new ResizeObserver(() => resizeGraph()).observe($('graphView'));
}

function resizeGraph() {
  const view = $('graphView');
  const cv = $('graphCanvas');
  const w = view.clientWidth;
  const h = view.clientHeight;
  if (!w || !h) return;
  graph.dpr = window.devicePixelRatio || 1;
  graph.w = w; graph.h = h;
  cv.width = Math.round(w * graph.dpr);
  cv.height = Math.round(h * graph.dpr);
  cv.style.width = w + 'px';
  cv.style.height = h + 'px';
  if (!graph.fitted && graph.nodes.length) { fitGraph(false); graph.fitted = true; }
  requestDraw();
}

function selectGraphNode(n) {
  graph.selected = n || null;
  renderGraphInfo();
  requestDraw();
}

function toggleGraphFolder(n) {
  if (graph.collapsed.has(n.path)) graph.collapsed.delete(n.path); else graph.collapsed.add(n.path);
  store.set('graphCollapsed', [...graph.collapsed]);
  buildGraph();
}

async function openGraphCard(n) {
  setView('cards');
  await selectFolder(n.folder);
  await openCard(n.path);
}

async function openGraphFolder(n) {
  setView('cards');
  await selectFolder(n.path);
}

// ---------- Painel de informações ----------
function renderGraphInfo() {
  const box = $('graphInfo');
  const n = graph.selected;
  if (!n) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.classList.remove('hidden');
  const dot = (hue, cls) => `<span class="gi-swatch ${cls}" style="--sw:${hueColor(hue, cls === 'card' ? 'card' : 'ring')}"></span>`;
  if (!graph.colors) readGraphColors();
  if (n.kind === 'card') {
    const c = n.card;
    const tags = c.tags && c.tags.length ? `<div class="gi-tags">${c.tags.map((t) => `<span>#${esc(t)}</span>`).join('')}</div>` : '';
    box.innerHTML = `
      <div class="gi-kind">${dot(n.hue, 'card')}Cartão${c.ankiId ? '<span class="gi-anki"><span class="anki-dot"></span>Anki</span>' : ''}</div>
      <div class="gi-path" title="${esc(c.path)}">${esc(folderLabel(c.folder))}</div>
      <div class="gi-face"><div class="gi-face-label">Frente</div><div class="md">${renderMd(c.front, c.folder)}</div></div>
      <details class="gi-face"><summary class="gi-face-label">Verso</summary><div class="md">${renderMd(c.back, c.folder)}</div></details>
      ${tags}
      <div class="gi-actions">
        <button class="btn primary small" data-gi="open">Abrir no editor</button>
        <button class="btn small" data-gi="close">Fechar</button>
      </div>`;
  } else {
    const collapsed = graph.collapsed.has(n.path);
    box.innerHTML = `
      <div class="gi-kind">${dot(n.hue, 'folder')}${n.root ? 'Vault' : 'Pasta'}</div>
      <h3 class="gi-title">${esc(n.root ? (graph.tree ? graph.tree.name : 'Vault') : n.name)}</h3>
      ${n.root ? '' : `<div class="gi-path">${esc(folderLabel(n.path))}</div>`}
      <dl class="gi-stats">
        <div><dt>Cartões</dt><dd>${n.total}</dd></div>
        <div><dt>Nesta pasta</dt><dd>${n.count}</dd></div>
        <div><dt>Subpastas</dt><dd>${n.subfolders}</dd></div>
      </dl>
      <div class="gi-actions">
        <button class="btn primary small" data-gi="open">Abrir pasta</button>
        ${n.root ? '' : `<button class="btn small" data-gi="toggle">${collapsed ? 'Expandir no grafo' : 'Recolher no grafo'}</button>`}
        <button class="btn small" data-gi="close">Fechar</button>
      </div>`;
  }
  box.querySelectorAll('[data-gi]').forEach((b) => {
    b.onclick = () => {
      const a = b.dataset.gi;
      if (a === 'close') selectGraphNode(null);
      if (a === 'open') (n.kind === 'card' ? openGraphCard(n) : openGraphFolder(n));
      if (a === 'toggle') { toggleGraphFolder(n); renderGraphInfo(); }
    };
  });
}

function updateGraphStats() {
  const folders = graph.nodes.filter((n) => n.kind === 'folder' && !n.root).length;
  const total = graph.cards ? graph.cards.length : 0;
  $('graphStats').textContent = `${folders} ${folders === 1 ? 'pasta' : 'pastas'} · ${total} ${total === 1 ? 'cartão' : 'cartões'}`;
}

// ---------- Controles ----------
function bindGraphControls() {
  const panel = $('graphPanel');
  const o = graph.opts;
  const sync = () => {
    panel.querySelector('#gShowCards').checked = o.showCards;
    panel.querySelector('#gTagLinks').checked = o.tagLinks;
    panel.querySelector('#gCardLabels').checked = o.cardLabels;
    panel.querySelector('#gSize').value = o.size;
    panel.querySelector('#gRepel').value = o.repel;
    panel.querySelector('#gDist').value = o.dist;
  };
  sync();
  const save = () => store.set('graphOpts', o);
  panel.querySelector('#gShowCards').onchange = (e) => { o.showCards = e.target.checked; save(); buildGraph(); };
  panel.querySelector('#gTagLinks').onchange = (e) => { o.tagLinks = e.target.checked; save(); buildGraph(); };
  panel.querySelector('#gCardLabels').onchange = (e) => { o.cardLabels = e.target.checked; save(); requestDraw(); };
  panel.querySelector('#gSize').oninput = (e) => { o.size = Number(e.target.value); save(); buildGraph(); reheat(0.3); };
  panel.querySelector('#gRepel').oninput = (e) => { o.repel = Number(e.target.value); save(); reheat(0.5); };
  panel.querySelector('#gDist').oninput = (e) => { o.dist = Number(e.target.value); save(); buildGraph(); reheat(0.5); };
  panel.querySelector('#gExpandAll').onclick = () => {
    graph.collapsed.clear(); store.set('graphCollapsed', []); buildGraph();
  };
  panel.querySelector('#gReset').onclick = () => {
    Object.assign(o, GRAPH_DEFAULTS); save(); sync();
    for (const n of graph.nodes) { n.x = (Math.random() - 0.5) * 50; n.y = (Math.random() - 0.5) * 50; }
    graph.fitted = false;
    buildGraph();
    graph.autoFit = true;
    graph.alpha = 1;
    for (let i = 0; i < 160; i++) simulate();
    fitGraph();
    reheat(0.5);
  };

  $('graphZoomIn').onclick = () => zoomAt(graph.w / 2, graph.h / 2, 1.3);
  $('graphZoomOut').onclick = () => zoomAt(graph.w / 2, graph.h / 2, 1 / 1.3);
  $('graphFit').onclick = () => fitGraph();
}

// ---------- Troca de abas ----------
function setView(view) {
  const toGraph = view === 'graph';
  graph.active = toGraph;
  $('app').classList.toggle('view-graph', toGraph);
  $('graphView').classList.toggle('hidden', !toGraph);
  for (const b of document.querySelectorAll('#viewTabs [data-view]')) {
    const on = b.dataset.view === view;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  }
  $('searchInput').placeholder = toGraph ? 'Destacar no grafo (Ctrl+F)' : 'Buscar em todos os cartões (Ctrl+F)';
  store.set('view', view);
  if (toGraph) {
    readGraphColors();
    graph.query = $('searchInput').value;
    resizeGraph();
    attempt(loadGraphData);
  } else {
    cancelAnimationFrame(graph.raf);
    graph.raf = 0;
    if (graph.query && state.searchQuery !== graph.query.trim()) {
      // leva o destaque do grafo para a busca da lista
      $('searchInput').dispatchEvent(new Event('input'));
    }
  }
}

function bindGraph() {
  for (const b of document.querySelectorAll('#viewTabs [data-view]')) b.onclick = () => setView(b.dataset.view);
  bindGraphCanvas();
  bindGraphControls();
  $('searchInput').addEventListener('input', () => {
    if (!graph.active) return;
    graph.query = $('searchInput').value;
    updateMatches();
    requestDraw();
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g' && !$('app').classList.contains('hidden')
        && $('modalBackdrop').classList.contains('hidden')) {
      e.preventDefault();
      setView(graph.active ? 'cards' : 'graph');
    } else if (graph.active && e.key === 'Escape' && graph.selected && document.activeElement !== $('searchInput')) {
      selectGraphNode(null);
    }
  });
  // Tema/aparência mudaram: relê as cores
  new MutationObserver(() => { graph.colors = null; if (graph.active) { readGraphColors(); renderGraphInfo(); requestDraw(); } })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-appearance'] });
  // O vault pode ter mudado por fora (mesma regra da lista de cartões)
  window.addEventListener('focus', () => { if (graph.active) attempt(loadGraphData); });
}

bindGraph();
