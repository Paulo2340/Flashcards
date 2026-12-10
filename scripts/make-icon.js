// Gera build/icon.png (512x512) sem dependências: dois cartões sobrepostos.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const S = 512;
const px = new Float32Array(S * S * 4);

function roundRectSDF(x, y, cx, cy, w, h, r, angle) {
  const c = Math.cos(-angle), s = Math.sin(-angle);
  const dx = x - cx, dy = y - cy;
  const rx = dx * c - dy * s, ry = dx * s + dy * c;
  const qx = Math.abs(rx) - (w / 2 - r), qy = Math.abs(ry) - (h / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function blend(i, col, a) {
  const da = px[i + 3];
  const oa = a + da * (1 - a);
  for (let k = 0; k < 3; k++) px[i + k] = oa ? (col[k] * a + px[i + k] * da * (1 - a)) / oa : 0;
  px[i + 3] = oa;
}

function shape(sdfFn, fill, stroke, sw) {
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const d = sdfFn(x + 0.5, y + 0.5);
      const i = (y * S + x) * 4;
      const af = Math.min(1, Math.max(0, 0.5 - d));
      if (af > 0) blend(i, fill, af);
      if (stroke) {
        const as = Math.min(1, Math.max(0, 0.5 - (Math.abs(d + sw / 2) - sw / 2)));
        if (as > 0) blend(i, stroke, as);
      }
    }
  }
}

// fundo arredondado
shape((x, y) => roundRectSDF(x, y, 256, 256, 480, 480, 96, 0), [0.184, 0.435, 0.384]);
// cartão de trás
shape((x, y) => roundRectSDF(x, y, 220, 270, 230, 300, 26, -0.16), [0.86, 0.93, 0.91], [0.1, 0.25, 0.22], 6);
// cartão da frente
shape((x, y) => roundRectSDF(x, y, 296, 250, 230, 300, 26, 0.12), [1, 1, 1], [0.1, 0.25, 0.22], 6);
// linhas de texto no cartão da frente
for (const [oy, w] of [[-60, 120], [-20, 150], [20, 100]]) {
  shape((x, y) => roundRectSDF(x, y, 296 + Math.sin(0.12) * -oy, 250 + oy * Math.cos(0.12), w, 16, 8, 0.12), [0.184, 0.435, 0.384]);
}
// símbolo de fórmula (Σ) simplificado: barra
shape((x, y) => roundRectSDF(x, y, 296 + Math.sin(0.12) * -80, 250 + 80 * Math.cos(0.12), 60, 60, 12, 0.12), [0.95, 0.75, 0.35]);

// PNG
const raw = Buffer.alloc(S * (S * 4 + 1));
for (let y = 0; y < S; y++) {
  raw[y * (S * 4 + 1)] = 0;
  for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    const o = y * (S * 4 + 1) + 1 + x * 4;
    for (let k = 0; k < 3; k++) raw[o + k] = Math.round(Math.min(1, px[i + k]) * 255);
    raw[o + 3] = Math.round(Math.min(1, px[i + 3]) * 255);
  }
}
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
const out = path.join(__dirname, '..', 'build', 'icon.png');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, png);
console.log('ícone gerado:', out);
