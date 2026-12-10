// Subconjunto de `crypto` do Node usado por src/main/vault.js:
// randomBytes (uid do vault) e createHash('sha1') (nome das imagens).
import { Buffer } from 'buffer';

export function randomBytes(n) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return Buffer.from(a);
}

function rotl(x, n) { return (x << n) | (x >>> (32 - n)); }

// SHA-1 síncrono (a Web Crypto só oferece versão assíncrona).
function sha1(bytes) {
  const len = bytes.length;
  const words = ((len + 8) >> 6) + 1;
  const w = new Uint32Array(words * 16);
  for (let i = 0; i < len; i++) w[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
  w[len >> 2] |= 0x80 << (24 - (len % 4) * 8);
  w[words * 16 - 1] = len * 8;
  w[words * 16 - 2] = Math.floor((len * 8) / 0x100000000);
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const m = new Uint32Array(80);
  for (let b = 0; b < w.length; b += 16) {
    for (let i = 0; i < 16; i++) m[i] = w[b + i];
    for (let i = 16; i < 80; i++) m[i] = rotl(m[i - 3] ^ m[i - 8] ^ m[i - 14] ^ m[i - 16], 1);
    let a = h0, bb = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      let f, k;
      if (i < 20) { f = (bb & c) | (~bb & d); k = 0x5a827999; }
      else if (i < 40) { f = bb ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (bb & c) | (bb & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = bb ^ c ^ d; k = 0xca62c1d6; }
      const t = (rotl(a, 5) + f + e + k + m[i]) >>> 0;
      e = d; d = c; c = rotl(bb, 30) >>> 0; bb = a; a = t;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + bb) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  return [h0, h1, h2, h3, h4].map((h) => h.toString(16).padStart(8, '0')).join('');
}

export function createHash(alg) {
  if (String(alg).toLowerCase() !== 'sha1') throw new Error('Hash não suportado: ' + alg);
  const chunks = [];
  return {
    update(data) {
      chunks.push(typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data));
      return this;
    },
    digest(enc) {
      const total = chunks.reduce((s, c) => s + c.length, 0);
      const all = new Uint8Array(total);
      let o = 0;
      for (const c of chunks) { all.set(c, o); o += c.length; }
      const hex = sha1(all);
      return enc === 'hex' ? hex : Buffer.from(hex, 'hex');
    },
  };
}

export default { randomBytes, createHash };
