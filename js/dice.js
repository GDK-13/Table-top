// dice.js — parser e rolagem de dados (crypto.getRandomValues), histórico e macros
import { App, uid, now } from './util.js';

// Gramática: expr := term (('+'|'-') term)*
//            term := [N] ('d'|'D') (X|'%') mods*  |  número
//            mods  := kh# | kl# | dh# | dl# | '!'
// rótulo opcional após a expressão
export function parseExpr(input) {
  const src = String(input || '').trim();
  if (!src) throw new Error('Expressão vazia');
  let i = 0;
  const exprPart = src, label = '';
  const ws = () => { while (i < exprPart.length && /\s/.test(exprPart[i])) i++; };
  const isDigit = (c) => c >= '0' && c <= '9';

  function parseExpr() {
    let total = { type: 'sum', terms: [] };
    ws();
    let neg = false;
    if (exprPart[i] === '-' || exprPart[i] === '+') { neg = exprPart[i] === '-'; i++; }
    const first = parseTerm();
    if (!first) throw new Error('Expressão inválida');
    if (neg) first.sign = -1;
    total.terms.push(first);
    for (;;) {
      ws();
      if (exprPart[i] === '+' || exprPart[i] === '-') {
        const op = exprPart[i++];
        const t = parseTerm();
        if (!t) throw new Error('Falta termo após ' + op);
        t.sign = op === '-' ? -1 : 1;
        total.terms.push(t);
      } else break;
    }
    return total;
  }
  function parseTerm() {
    ws();
    const start = i;
    let count = 1;
    if (isDigit(exprPart[i])) {
      let n = '';
      while (isDigit(exprPart[i])) n += exprPart[i++];
      count = parseInt(n, 10);
      if (count > 500) throw new Error('Muitos dados (máx. 500)');
    }
    if (exprPart[i] === 'd' || exprPart[i] === 'D') {
      i++;
      let faces = 6;
      if (exprPart[i] === '%') { faces = 100; i++; }
      else if (isDigit(exprPart[i])) {
        let n = '';
        while (isDigit(exprPart[i])) n += exprPart[i++];
        faces = parseInt(n, 10);
      } else if (exprPart[i] === '(') { // d(x) não especificado — ignora
      }
      if (faces < 2 || faces > 10000) throw new Error('Faces inválidas');
      const mods = [];
      while (i < exprPart.length) {
        const rest = exprPart.slice(i);
        let mm;
        if ((mm = /^(kh|kl|dh|dl)(\d*)/.exec(rest))) { mods.push({ t: mm[1], n: mm[2] ? +mm[2] : 1 }); i += mm[0].length; }
        else if (rest[0] === '!') { mods.push({ t: '!' }); i += 1; }
        else break;
      }
      return { type: 'dice', count, faces, mods, sign: 1, pos: start };
    }
    // número simples
    if (isDigit(exprPart[start])) {
      i = start;
      let n = '';
      while (isDigit(exprPart[i]) || exprPart[i] === '.') n += exprPart[i++];
      return { type: 'num', value: parseFloat(n) || 0, sign: 1 };
    }
    return null;
  }
  const ast = parseExpr();
  ws();
  if (i < exprPart.length) {
    // sobrou texto → rótulo
    return { ast, label: exprPart.slice(i).trim() };
  }
  return { ast, label };
}

const rndInt = (n) => {
  if (n <= 0) return 0;
  const max = Math.floor(0xFFFFFFFF / n) * n;
  const buf = new Uint32Array(1);
  let v;
  do { crypto.getRandomValues(buf); v = buf[0]; } while (v >= max);
  return v % n;
};

export function rollAst({ ast, label }) {
  const parts = [];
  let total = 0;
  for (const term of ast.terms) {
    const sign = term.sign || 1;
    if (term.type === 'num') { total += sign * term.value; parts.push({ kind: 'num', value: term.value, sign }); continue; }
    // dados
    let rolls = [];
    let explode = term.mods.some(m => m.t === '!');
    rolls = Array.from({ length: term.count }, () => ({ v: rndInt(term.faces) + 1, kept: true }));
    if (explode) {
      // cada dado que tira o máximo gera exatamente um extra; o extra entra na iteração
      for (let j = 0; j < rolls.length && rolls.length < 500; j++) {
        if (rolls[j].v === term.faces) rolls.push({ v: rndInt(term.faces) + 1, kept: true, exploded: true });
      }
    }
    const keep = term.mods.find(m => m.t === 'kh' || m.t === 'kl');
    const drop = term.mods.find(m => m.t === 'dh' || m.t === 'dl');
    if (keep || drop) {
      const idx = rolls.map((r, j) => ({ v: r.v, j })).sort((a, b) => a.v - b.v); // crescente
      let dropSet = new Set();
      if (keep) {
        const kn = Math.min(keep.n, rolls.length);
        const dropCount = rolls.length - kn;
        const s = keep.t === 'kh' ? idx.slice(0, dropCount) : (dropCount > 0 ? idx.slice(-dropCount) : []); // kh descarta menores; kl descarta maiores (slice(-0) devolveria tudo)
        s.forEach(x => dropSet.add(x.j));
      } else {
        const dropCount = Math.min(drop.n, rolls.length - 1);
        const s = drop.t === 'dl' ? idx.slice(0, dropCount) : (dropCount > 0 ? idx.slice(-dropCount) : []); // dl descarta menores; dh descarta maiores
        s.forEach(x => dropSet.add(x.j));
      }
      rolls.forEach((r, j) => { if (dropSet.has(j)) r.kept = false; });
    }
    const sum = rolls.filter(r => r.kept).reduce((a, r) => a + r.v, 0);
    total += sign * sum;
    parts.push({ kind: 'dice', count: term.count, faces: term.faces, mods: term.mods.map(m => m.t + (m.n || '')).join(''), rolls, sum, sign });
  }
  return { total, parts, label };
}

// maior e menor valor entre os dados que contam na rolagem (descartados por kh/kl/dh/dl não entram).
// Calculado a partir do detalhe, então funciona também em rolagens de versões antigas/históricos importados.
export function rollStats(roll) {
  const vals = [];
  for (const p of roll?.detail || []) if (p.kind === 'dice') for (const x of p.rolls || []) if (x.kept) vals.push(x.v);
  if (!vals.length) return null;
  return { hi: Math.max(...vals), lo: Math.min(...vals), n: vals.length, vals };
}

export class Dice {
  constructor() {
    try { this.animEnabled = (localStorage.getItem('diceAnim') ?? '1') === '1'; }
    catch (e) { this.animEnabled = true; }
  }

  rollFor(expr, rollerName, byConnId, vis) {
    const { ast, label } = parseExpr(expr);
    const r = rollAst({ ast, label });
    const roll = {
      id: uid('roll'), expr: String(expr).trim(), label: r.label || label || '', roller: rollerName, byConnId: byConnId || 'gm',
      vis, t: now(),
      detail: r.parts, total: r.total,
      nat20: r.parts.some(p => p.kind === 'dice' && p.faces === 20 && p.rolls.filter(x => x.kept).length === 1 && p.rolls.find(x => x.kept).v === 20),
      nat1: r.parts.some(p => p.kind === 'dice' && p.faces === 20 && p.rolls.filter(x => x.kept).length === 1 && p.rolls.find(x => x.kept).v === 1),
    };
    return roll;
  }

  // rolagem local do mestre
  gmRoll(expr, vis = 'public') {
    const r = this.rollFor(expr, 'Mestre', 'gm', vis);
    App.state.deliverRoll(r);
    return r;
  }

  // rolagem do jogador (cliente pede ao mestre; cálculo fica no navegador do mestre)
  playerRoll(expr, vis = 'public') {
    App.net.send({ k: 'roll.request', expr, vis });
  }

  exportHistory() {
    const lines = App.state.rolls.map(r => {
      const vis = { public: 'pública', gm: 'privada (mestre)', secret: 'secreta (mestre)', self: 'pessoal' }[r.vis] || r.vis;
      const dice = r.detail.filter(p => p.kind === 'dice').map(p => `[${p.rolls.map(x => x.v + (x.kept ? '' : '~')).join(', ')}]`).join(' ');
      const st = rollStats(r), hl = st && st.n > 1 ? ` | alto ${st.hi} / baixo ${st.lo}` : '';
      return `${new Date(r.t).toLocaleTimeString('pt-BR')} | ${r.roller} | ${r.expr} ${dice} = ${r.total}${hl}${r.label ? ` (${r.label})` : ''} | ${vis}`;
    });
    const blob = new Blob(['Histórico de rolagens — exportado do VTT\n\n' + lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'historico-rolagens.txt'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
}
