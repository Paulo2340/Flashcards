// Mapa mental: um arquivo "<nome>.mapa.json" dentro da pasta do assunto.
//
//   {
//     "version": 1,
//     "nodes": [
//       { "id": "a1", "type": "card", "card": 308, "path": "Prob/Bayes [308].md", "title": "Bayes", "x": 0, "y": 0 },
//       { "id": "b2", "type": "note", "text": "Texto livre", "x": 300, "y": 0, "color": "blue" }
//     ],
//     "links": [ { "id": "c3", "from": "a1", "to": "b2", "label": "causa", "dir": "to" } ]
//   }
//
// - card: id do cartão no vault; continua valendo se o cartão for renomeado ou movido
// - path e title: última posição e texto conhecidos (desempate e aviso se o cartão sumir)
// - x, y: centro do nó;  dir: "to" (→), "both" (↔) ou "none" (—)
const MAP_EXT = '.mapa.json';
const VERSION = 1;

const isMapFile = (name) => name.toLowerCase().endsWith(MAP_EXT);
const num = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : 0);
const str = (v) => (typeof v === 'string' ? v : '');

// Descarta o que não faz sentido (nós repetidos, ligações soltas), para a interface confiar nos dados.
function normalizeMap(raw) {
  const nodes = [];
  const ids = new Set();
  for (const n of Array.isArray(raw.nodes) ? raw.nodes : []) {
    if (!n || !str(n.id) || ids.has(n.id)) continue;
    const base = { id: n.id, type: n.type, x: num(n.x), y: num(n.y) };
    if (n.type === 'card' && Number.isInteger(n.card)) Object.assign(base, { card: n.card, path: str(n.path), title: str(n.title) });
    else if (n.type === 'note') base.text = str(n.text);
    else continue;
    if (str(n.color)) base.color = n.color;
    ids.add(n.id);
    nodes.push(base);
  }
  const links = [];
  const linkIds = new Set();
  for (const l of Array.isArray(raw.links) ? raw.links : []) {
    if (!l || !str(l.id) || linkIds.has(l.id) || l.from === l.to || !ids.has(l.from) || !ids.has(l.to)) continue;
    linkIds.add(l.id);
    links.push({ id: l.id, from: l.from, to: l.to, label: str(l.label), dir: ['to', 'both', 'none'].includes(l.dir) ? l.dir : 'to' });
  }
  return { version: VERSION, nodes, links };
}

function parseMap(text) {
  let raw;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (_) { raw = null; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('O arquivo do mapa está danificado e não pôde ser lido');
  if (raw.version > VERSION) throw new Error('Este mapa foi criado por uma versão mais nova do programa');
  return normalizeMap(raw);
}

const serializeMap = (data) => JSON.stringify(normalizeMap(data || {}), null, 2) + '\n';

module.exports = { MAP_EXT, isMapFile, parseMap, serializeMap };
