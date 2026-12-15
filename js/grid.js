// grid.js — única fonte de verdade para a grade: encaixe, células e detecção automática.
// Convenção: as linhas da grade ficam em x = off + k·g (k inteiro), com off normalizado em [0, g).
// Centro de célula = linha + g/2. Tudo (tokens, paredes, régua, gabaritos, névoa, desenho da grade) usa estas funções.

export const normOff = (v, g) => (((v || 0) % g) + g) % g;
const rnd = Math.round;

// valor encaixado em uma dimensão. mode: 'vertex' (linhas), 'center' (centro da célula) ou 'half' (centros de meia célula)
export function snapValue(v, g, off, mode = 'vertex') {
  const o = normOff(off, g);
  if (mode === 'center') return rnd((v - o - g / 2) / g) * g + g / 2 + o;
  if (mode === 'half') { const h = g / 2; return rnd((v - o - h / 2) / h) * h + h / 2 + o; }
  return rnd((v - o) / g) * g + o;
}
export function snapPoint(grid, x, y, mode = 'vertex') {
  return { x: snapValue(x, grid.size, grid.offX, mode), y: snapValue(y, grid.size, grid.offY, mode) };
}
// modo de encaixe de um token pelo tamanho: ímpar → centro da célula; par → vértice; menor que 1 → meia célula
export function tokenSnapMode(size) {
  const s = size || 1;
  if (s < 1) return 'half';
  return Math.round(s) % 2 === 1 ? 'center' : 'vertex';
}
export function snapToken(grid, x, y, size) { return snapPoint(grid, x, y, tokenSnapMode(size)); }

export function cellOf(grid, x, y) {
  return { cx: Math.floor((x - normOff(grid.offX, grid.size)) / grid.size), cy: Math.floor((y - normOff(grid.offY, grid.size)) / grid.size) };
}
export function cellRect(grid, cx, cy) {
  const g = grid.size;
  return { x: normOff(grid.offX, g) + cx * g, y: normOff(grid.offY, g) + cy * g, w: g, h: g };
}
export function cellCenter(grid, cx, cy) { const r = cellRect(grid, cx, cy); return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }
// cantos do retângulo de células que cobre o retângulo (a,b)
export function cellsInRect(grid, a, b) {
  const c0 = cellOf(grid, Math.min(a.x, b.x), Math.min(a.y, b.y)), c1 = cellOf(grid, Math.max(a.x, b.x) - 1e-6, Math.max(a.y, b.y) - 1e-6);
  const out = [];
  for (let cy = c0.cy; cy <= c1.cy; cy++) for (let cx = c0.cx; cx <= c1.cx; cx++) out.push([cx, cy]);
  return out;
}
// linhas visíveis (para desenhar), com o mesmo deslocamento do encaixe
export function gridLines(grid, x0, y0, x1, y1, mapW, mapH) {
  const g = grid.size, ox = normOff(grid.offX, g), oy = normOff(grid.offY, g);
  const xs = [], ys = [];
  for (let x = Math.floor((Math.max(0, x0) - ox) / g) * g + ox; x <= Math.min(mapW, x1); x += g) if (x >= 0) xs.push(x);
  for (let y = Math.floor((Math.max(0, y0) - oy) / g) * g + oy; y <= Math.min(mapH, y1); y += g) if (y >= 0) ys.push(y);
  return { xs, ys };
}
// novo deslocamento/tamanho mantendo um ponto fixo (usado ao redimensionar a grade com o mouse)
export function resizeAround(grid, newSize, fx, fy) {
  const g = grid.size, k = newSize / g;
  return { size: newSize, offX: normOff(fx - (fx - normOff(grid.offX, g)) * k, newSize), offY: normOff(fy - (fy - normOff(grid.offY, g)) * k, newSize) };
}

// ---------- detecção automática ----------
// gray: Float32Array/Uint8Array (w*h) em tons de cinza. Procura a periodicidade das bordas em x e em y.
// Retorna { size, offX, offY, confidence } em pixels da imagem passada, ou null.
export function detectGrid(w, h, gray, { minSize = 24, maxSize = 400 } = {}) {
  const px = new Float64Array(w), py = new Float64Array(h);
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x, v = gray[i];
      px[x] += Math.abs(gray[i + 1] - v);
      py[y] += Math.abs(gray[i + w] - v);
    }
  }
  const ax = analyse(px, minSize, maxSize), ay = analyse(py, minSize, maxSize);
  if (!ax && !ay) return null;
  let size, conf;
  if (ax && ay && Math.abs(ax.period - ay.period) / Math.max(ax.period, ay.period) < 0.04) {
    size = (ax.period * ax.score + ay.period * ay.score) / (ax.score + ay.score); conf = Math.min(ax.score, ay.score) * 0.5 + Math.max(ax.score, ay.score) * 0.5;
  } else { const b = !ay || (ax && ax.score >= ay.score) ? ax : ay; size = b.period; conf = b.score * 0.7; }
  return { size, offX: phase(px, size), offY: phase(py, size), confidence: Math.max(0, Math.min(1, conf)) };
}
function analyse(p, minL, maxL) {
  const n = p.length; if (n < minL * 3) return null;
  // remove a tendência (média móvel larga) e normaliza
  const win = Math.min(maxL, Math.floor(n / 3)) | 1, mean = new Float64Array(n);
  let acc = 0; const pre = new Float64Array(n + 1); for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + p[i];
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - (win >> 1)), b = Math.min(n, i + (win >> 1) + 1); mean[i] = (pre[b] - pre[a]) / (b - a); }
  const q = new Float64Array(n); let e = 0;
  for (let i = 0; i < n; i++) { q[i] = p[i] - mean[i]; e += q[i] * q[i]; }
  if (e < 1e-9) return null;
  const top = Math.min(maxL, Math.floor(n / 2));
  const ac = new Float64Array(top + 2);
  for (let L = minL; L <= top + 1; L++) { let s = 0; for (let i = 0; i + L < n; i++) s += q[i] * q[i + L]; ac[L] = s / e * (n / (n - L)); }
  // melhor pico local (preferindo o MENOR período forte: múltiplos do período também correlacionam)
  let bestL = 0, best = -1;
  for (let L = minL + 1; L <= top; L++) if (ac[L] > ac[L - 1] && ac[L] >= ac[L + 1] && ac[L] > best) { best = ac[L]; bestL = L; }
  if (bestL === 0 || best < 0.08) return null;
  for (let L = minL + 1; L < bestL; L++) if (ac[L] > ac[L - 1] && ac[L] >= ac[L + 1] && ac[L] > best * 0.7) { bestL = L; best = ac[L]; break; }
  // interpolação parabólica do pico
  const a0 = ac[bestL - 1], a1 = ac[bestL], a2 = ac[bestL + 1], den = a0 - 2 * a1 + a2;
  const period = bestL + (den !== 0 ? 0.5 * (a0 - a2) / den : 0);
  return { period, score: Math.max(0, Math.min(1, best)) };
}
function phase(p, size) { // onde as linhas caem, dobrando o perfil pelo período
  const bins = Math.max(8, Math.ceil(size)), sum = new Float64Array(bins);
  for (let i = 0; i < p.length; i++) {
    const ph = (i + 1) % size; // a diferença i→i+1 marca a borda em i+1
    sum[Math.min(bins - 1, Math.floor(ph / size * bins))] += p[i];
  }
  // suaviza (janela de 3) para ficar no centro da linha, não numa das duas bordas
  const sm = new Float64Array(bins);
  for (let i = 0; i < bins; i++) sm[i] = sum[(i + bins - 1) % bins] + sum[i] + sum[(i + 1) % bins];
  let bi = 0; for (let i = 1; i < bins; i++) if (sm[i] > sm[bi]) bi = i;
  // centroide em volta do pico (peso acima da média): refina para o centro da linha, com precisão sub-pixel
  let mean = 0; for (let i = 0; i < bins; i++) mean += sum[i]; mean /= bins;
  let num = 0, den = 0;
  for (let k = -4; k <= 4; k++) { const j = (bi + k + bins) % bins, w = Math.max(0, sum[j] - mean); num += (bi + k) * w; den += w; }
  const pos = den > 0 ? num / den : bi;
  return normOff(pos / bins * size, size);
}
