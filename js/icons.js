// icons.js — biblioteca de ícones vetoriais (traço fino, 24×24, estilo Lucide) para toda a interface
// Duas saídas a partir da mesma definição:
//   svgIcon('nome', tamanho)  → elemento <svg> para a interface (DOM)
//   drawIcon(ctx, 'nome', x, y, tamanho, opções) → desenha no canvas (Path2D), com badge opcional
// Ícones antigos gravados nos dados (ex.: emoji de condições) não existem aqui → drawIcon devolve false e o chamador cai no texto.

// primitivas: p=path · l=line · c=circle (traço) · d=disco (preenchido) · r=rect(rx) · g=polygon/polyline
const P = (d) => ['p', d];
const L = (x1, y1, x2, y2) => ['l', x1, y1, x2, y2];
const C = (cx, cy, r) => ['c', cx, cy, r];
const D = (cx, cy, r) => ['d', cx, cy, r];
const R = (x, y, w, h, rx = 0) => ['r', x, y, w, h, rx];
const G = (pts, close = true) => ['g', pts, close];

const ICONS = {
  // ---------- ferramentas ----------
  undo: [P('M3 7v6h6'), P('M21 17a9 9 0 0 0-15-6.7L3 13')],
  redo: [P('M21 7v6h-6'), P('M3 17a9 9 0 0 1 15-6.7L21 13')],
  select: [ // quadrado tracejado (seleção)
    L(3, 3, 7, 3), L(10, 3, 14, 3), L(17, 3, 21, 3),
    L(21, 3, 21, 7), L(21, 10, 21, 14), L(21, 17, 21, 21),
    L(21, 21, 17, 21), L(14, 21, 10, 21), L(7, 21, 3, 21),
    L(3, 21, 3, 17), L(3, 14, 3, 10), L(3, 7, 3, 3),
  ],
  pan: [P('m5 9-3 3 3 3'), P('m9 5 3-3 3 3'), P('m15 19-3 3-3-3'), P('m19 9 3 3-3 3'), L(2, 12, 22, 12), L(12, 2, 12, 22)],
  ruler: [R(2, 8, 20, 8, 1), L(7, 8, 7, 14), L(12, 8, 12, 16), L(17, 8, 17, 14)],
  wall: [L(5, 21, 5, 3), L(12, 21, 12, 3), L(19, 21, 19, 3), L(3, 8.5, 21, 8.5), L(3, 15.5, 21, 15.5)],
  fog: [P('M17.5 17H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z'), L(5, 22, 10, 22), L(13, 22, 18, 22)],
  pencil: [P('M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z')],
  token: [C(12, 12, 9), P('M12 8v8'), P('M8 12h8')],
  lock: [R(5, 11, 14, 10, 2), P('M8 11V7a4 4 0 0 1 8 0v4')],
  unlock: [R(5, 11, 14, 10, 2), P('M8 11V7a4 4 0 0 1 7.6-1.8')],
  eye: [P('M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z'), C(12, 12, 3)],
  eyeoff: [P('M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24'), L(1, 1, 23, 23)],

  // ---------- abas / navegação ----------
  map: [G('1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6'), L(8, 2, 8, 18), L(16, 6, 16, 22)],
  circledot: [C(12, 12, 10), D(12, 12, 2)],
  shapes: [C(6.5, 11.5, 5.5), R(12, 6, 11, 11, 1)],
  wifi: [P('M5 12.55a11 11 0 0 1 14.08 0'), P('M1.88 8.67a16 16 0 0 1 20.24 0'), P('M8.53 16.11a6 6 0 0 1 6.95 0'), D(12, 20, 1.1)],
  book: [P('M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z'), P('M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z')],
  image: [R(3, 3, 18, 18, 2), C(8.5, 8.5, 1.5), P('m21 15-5-5L5 21')],
  dice: [R(3, 3, 18, 18, 2.5), D(8.2, 8.2, 1.1), D(15.8, 8.2, 1.1), D(12, 12, 1.1), D(8.2, 15.8, 1.1), D(15.8, 15.8, 1.1)],
  panel: [R(3, 3, 18, 18, 2), P('M15 3v18')],
  menu: [L(4, 6, 20, 6), L(4, 12, 20, 12), L(4, 18, 20, 18)],
  settings: [L(4, 21, 4, 14), L(4, 10, 4, 3), L(12, 21, 12, 12), L(12, 8, 12, 3), L(20, 21, 20, 16), L(20, 12, 20, 3), L(1, 14, 7, 14), L(9, 8, 15, 8), L(17, 16, 23, 16)],
  smile: [C(12, 12, 10), P('M8 14s1.5 2 4 2 4-2 4-2'), D(9, 9, 1), D(15, 9, 1)],

  // ---------- ações comuns ----------
  trash: [P('M3 6h18'), P('M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6'), P('M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'), P('M10 11v6'), P('M14 11v6')],
  copy: [R(9, 9, 13, 13, 2), P('M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1')],
  clouddownload: [P('M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.2'), P('M12 12v9'), P('m8 17 4 4 4-4')],
  download: [P('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'), P('m7 10 5 5 5-5'), P('M12 15V3')],
  upload: [P('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'), P('m17 8-5-5-5 5'), P('M12 3v12')],
  archive: [R(2, 3, 20, 5, 1), P('M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8'), P('M10 12h4')],
  check: [P('M20 6 9 17l-5-5')],
  checkcircle: [C(12, 12, 10), P('m9 12 2 2 4-4')],
  xcircle: [C(12, 12, 10), P('m9 9 6 6'), P('m15 9-6 6')],
  cross: [P('M18 6 6 18'), P('m6 6 12 12')],
  helpcircle: [C(12, 12, 10), P('M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.7-3 4'), D(12, 17, 1)],
  infocircle: [C(12, 12, 10), P('M12 16v-4'), D(12, 8, 1)],
  alert: [P('m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3'), P('M12 9v4'), D(12, 17, 1)],
  plus: [P('M5 12h14'), P('M12 5v14')],
  chev: [P('m6 9 6 6 6-6')],
  chevU: [P('m6 15 6-6 6 6')],
  chevL: [P('m15 18-6-6 6-6')],
  chevR: [P('m9 18 6-6-6-6')],
  arrowright: [P('M5 12h14'), P('m12 5 7 7-7 7')],
  users: [P('M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2'), C(9, 7, 4), P('M23 21v-2a4 4 0 0 0-3-3.87'), P('M16 3.13a4 4 0 0 1 0 7.75')],
  link: [P('M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71'), P('M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71')],
  external: [P('M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'), P('M15 3h6v6'), L(10, 14, 21, 3)],
  star: [G('12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2')],
  pin: [P('M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z'), C(12, 10, 3)],
  clock: [C(12, 12, 10), P('M12 6v6l4 2')],
  coffee: [P('M17 8h1a4 4 0 1 1 0 8h-1'), P('M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z'), P('M6 2v2'), P('M10 2v2'), P('M14 2v2')],
  rotateccw: [P('M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8'), P('M3 3v5h5')],
  hash: [L(4, 9, 20, 9), L(4, 15, 20, 15), L(10, 3, 8, 21), L(16, 3, 14, 21)],
  search: [C(11, 11, 8), P('m21 21-4.3-4.3')],
  bars: [L(6, 20, 6, 10), L(12, 20, 12, 4), L(18, 20, 18, 14)],
  filetext: [P('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z'), P('M14 2v6h6'), L(9, 13, 15, 13), L(9, 17, 15, 17)],
  sun: [C(12, 12, 5), L(12, 1, 12, 3), L(12, 21, 12, 23), L(4.22, 4.22, 5.64, 5.64), L(18.36, 18.36, 19.78, 19.78), L(1, 12, 3, 12), L(21, 12, 23, 12), L(4.22, 19.78, 5.64, 18.36), L(18.36, 5.64, 19.78, 4.22)],
  scissors: [C(6, 6, 3), C(6, 18, 3), P('M20 4 8.12 15.88'), P('M14.47 14.48 20 20'), P('M8.12 8.12 12 12')],

  // ---------- áudio (painel do mestre) ----------
  play: [G('6 3 20 12 6 21')],
  pause: [R(5, 4, 4, 16, 1), R(15, 4, 4, 16, 1)],
  pausecircle: [C(12, 12, 10), L(10, 9.5, 10, 14.5), L(14, 9.5, 14, 14.5)],
  prev: [G('19 20 9 12 19 4'), L(5, 19, 5, 5)],
  next: [G('5 4 15 12 5 20'), L(19, 5, 19, 19)],
  repeat: [P('m17 2 4 4-4 4'), P('M3 11v-1a4 4 0 0 1 4-4h14'), P('m7 22-4-4 4-4'), P('M21 13v1a4 4 0 0 1-4 4H3')],
  shuffle: [P('M2 18h1.4c1.3 0 2.5-.6 3.3-1.7l6.1-7.6c.8-1.1 2-1.7 3.3-1.7H22'), P('m18 2 4 4-4 4'), P('M2 6h1.9c1.5 0 2.9.9 3.6 2.2'), P('M22 18h-5.9c-1.3 0-2.6-.7-3.3-1.8l-.5-.8'), P('m18 14 4 4-4 4')],
  radio: [P('M4.9 19.1C1 15.2 1 8.8 4.9 4.9'), P('M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5'), C(12, 12, 2), P('M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5'), P('M19.1 4.9C23 8.8 23 15.2 19.1 19.1')],
  music: [P('M9 18V5l12-2v13'), C(6, 18, 3), C(18, 16, 3)],
  list: [L(8, 6, 21, 6), L(8, 12, 21, 12), L(8, 18, 21, 18), L(3, 6, 3.01, 6), L(3, 12, 3.01, 12), L(3, 18, 3.01, 18)],
  zap: [G('13 2 3 14 12 14 11 22 21 10 12 10 13 2')],
  mixer: [L(21, 4, 14, 4), L(10, 4, 3, 4), L(21, 12, 12, 12), L(8, 12, 3, 12), L(21, 20, 16, 20), L(12, 20, 3, 20), L(14, 2, 14, 6), L(8, 10, 8, 14), L(16, 18, 16, 22)],
  vol: [P('M11 5 6 9H2v6h4l5 4z'), P('M15.5 8.5a5 5 0 0 1 0 7'), P('M19 5a10 10 0 0 1 0 14')],
  volx: [P('M11 5 6 9H2v6h4l5 4z'), L(22, 9, 16, 15), L(16, 9, 22, 15)],
  phones: [P('M3 18v-6a9 9 0 0 1 18 0v6'), P('M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3z'), P('M3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z')],
  screen: [R(2, 3, 20, 14, 2), L(8, 21, 16, 21), L(12, 17, 12, 21)],
  stop: [R(6, 6, 12, 12, 1)],
  crosshair: [C(12, 12, 10), L(22, 12, 18, 12), L(6, 12, 2, 12), L(12, 6, 12, 2), L(12, 22, 12, 18)],
  mic: [R(9, 2, 6, 12, 3), P('M5 10v2a7 7 0 0 0 14 0v-2'), L(12, 19, 12, 22), L(8, 22, 16, 22)],
  micoff: [P('m2 2 20 20'), P('M18.9 13.2A7 7 0 0 0 19 12v-2'), P('M5 10v2a7 7 0 0 0 11.7 5.2'), P('M9 5.2A3 3 0 0 1 15 5v4'), L(12, 19, 12, 22), L(8, 22, 16, 22)],

  // ---------- portas / paredes (canvas) ----------
  dooropen: [P('M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17'), P('M2 21h20'), P('M6 4a8.5 8.5 0 0 0 0 17')],
  doorclosed: [P('M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17'), P('M2 21h20'), D(14.5, 12.5, 1)],

  // ---------- condições (badges de token) ----------
  skull: [P('M12 3a8 8 0 0 0-8 8c0 2.4 1 4.1 2.5 5.4V19a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2.6C17.7 15.1 20 13.4 20 11a8 8 0 0 0-8-8z'), D(9, 10, 1.5), D(15, 10, 1.5)],
  flask: [P('M14 2v5.3l5.1 9.9A2.4 2.4 0 0 1 17 21H7a2.4 2.4 0 0 1-2.1-3.8L10 7.3V2'), P('M8.5 2h7'), P('M8.3 14h7.4')],
  moon: [P('M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z')],
  flame: [P('M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z')],
  snowflake: [L(12, 2, 12, 22), L(3.34, 7, 20.66, 17), L(20.66, 7, 3.34, 17), P('m12 6-2-2'), P('m12 6 2-2'), P('m12 18-2 2'), P('m12 18 2 2')],
  droplet: [P('M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z')],
  frown: [C(12, 12, 10), D(9, 10, 1), D(15, 10, 1), P('M16 16.5s-1.5-2-4-2-4 2-4 2')],
  ghost: [P('M12 2a8 8 0 0 0-8 8v11l2.5-1.8 2.5 1.8 3-1.8 3 1.8 2.5-1.8L20 21V10a8 8 0 0 0-8-8z'), D(9.5, 10, 1), D(14.5, 10, 1)],
  sparkles: [P('M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z'), P('M18.5 14.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z')],
  feather: [P('M20.24 12.24a6 6 0 0 0-8.49-8.49L2 13.5V22h8.5z'), L(16, 8, 2, 22), L(17.5, 15, 9, 15)],
  hourglass: [P('M5 22h14'), P('M5 2h14'), P('M17 22v-4.17a2 2 0 0 0-.59-1.42L12 12l-4.41 4.41A2 2 0 0 0 7 17.83V22'), P('M7 2v4.17a2 2 0 0 0 .59 1.42L12 12l4.41-4.41A2 2 0 0 0 17 6.17V2')],
  ban: [C(12, 12, 10), P('M4.93 4.93l14.14 14.14')],
  shield: [P('M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z')],
};

// ---------- compilação das primitivas em path "d" (uma por primitiva; nunca juntar:
// comandos relativos de uma primitiva seriam interpretados a partir do ponto final da anterior) ----------
const _compiled = {};
function num(v) { return +v.toFixed(2); }
function toD(pr) {
  switch (pr[0]) {
    case 'p': return pr[1];
    case 'l': return `M${pr[1]} ${pr[2]}L${pr[3]} ${pr[4]}`;
    case 'c': case 'd': {
      const [cx, cy, r] = [+pr[1], +pr[2], +pr[3]];
      return `M${num(cx - r)} ${num(cy)}a${num(r)} ${num(r)} 0 1 0 ${num(2 * r)} 0a${num(r)} ${num(r)} 0 1 0 ${num(-2 * r)} 0`;
    }
    case 'r': {
      const [x, y, w, h, rx] = [+pr[1], +pr[2], +pr[3], +pr[4], +(pr[5] || 0)];
      if (!rx) return `M${num(x)} ${num(y)}H${num(x + w)}V${num(y + h)}H${num(x)}Z`;
      return `M${num(x + rx)} ${num(y)}H${num(x + w - rx)}A${num(rx)} ${num(rx)} 0 0 1 ${num(x + w)} ${num(y + rx)}V${num(y + h - rx)}A${num(rx)} ${num(rx)} 0 0 1 ${num(x + w - rx)} ${num(y + h)}H${num(x + rx)}A${num(rx)} ${num(rx)} 0 0 1 ${num(x)} ${num(y + h - rx)}V${num(y + rx)}A${num(rx)} ${num(rx)} 0 0 1 ${num(x + rx)} ${num(y)}Z`;
    }
    case 'g': {
      const pts = String(pr[1]).trim().split(/\s+/);
      let d = `M${pts[0]} ${pts[1]}`;
      for (let i = 2; i + 1 < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`;
      if (pr[2] !== false) d += 'Z';
      return d;
    }
  }
  return '';
}
function compile(name) {
  if (name in _compiled) return _compiled[name];
  const prims = ICONS[name];
  if (!prims) return null;
  const d = [], df = [];
  for (const pr of prims) (pr[0] === 'd' ? df : d).push(toD(pr));
  return (_compiled[name] = { d, df });
}

// ---------- SVG (DOM) ----------
export function svgIcon(name, sz = 18) {
  const c = compile(name) || { d: [], df: [] };
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', sz); s.setAttribute('height', sz);
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = c.d.map((d) => `<path d="${d}"/>`).join('') + c.df.map((d) => `<path d="${d}" fill="currentColor" stroke="none"/>`).join('');
  return s;
}

// ---------- canvas (Path2D, com cache) ----------
const _p2 = {};
function p2(name) {
  if (name in _p2) return _p2[name];
  const c = compile(name);
  if (!c) return null;
  return (_p2[name] = { strokes: c.d.map((d) => new Path2D(d)), fills: c.df.map((d) => new Path2D(d)) });
}
// desenha centrado em (x, y); badge preenche um círculo escuro atrás (para ícones sobre o mapa)
export function drawIcon(ctx, name, x, y, size, { color = '#fff', stroke = 2, alpha = 1, badge = null } = {}) {
  const p = p2(name); if (!p) return false;
  const k = size / 24;
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(k, k);
  ctx.globalAlpha *= alpha;
  if (badge) {
    ctx.fillStyle = badge; ctx.beginPath(); ctx.arc(12, 12, 12, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.stroke();
  }
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (p.strokes.length) { ctx.lineWidth = stroke; ctx.strokeStyle = color; for (const d of p.strokes) ctx.stroke(d); }
  if (p.fills.length) { ctx.fillStyle = color; for (const d of p.fills) ctx.fill(d); }
  ctx.restore();
  return true;
}
export function hasIcon(name) { return !!ICONS[name]; }
export function iconNames() { return Object.keys(ICONS); }
