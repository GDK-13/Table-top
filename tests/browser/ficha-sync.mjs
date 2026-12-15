import assert from 'node:assert/strict';
import { startServer, launch, bootRoom, sleep } from './common.mjs';
// ficha-sync.mjs — ficha de personagem embutida (ficha/index.html):
// jogador abre o painel, edita PV/PD e o mestre recebe (barras), perícia rola no
// chat de dados, mestre vê/edita a ficha do jogador e o navegador vazio puxa a
// ficha guardada pelo mestre (sheet.get → ficha.load).
const server = await startServer(); const browser = await launch(); const errs = [];
const { host, players } = await bootRoom(browser, ['Ana'], errs);
const A = players.Ana;
let ok = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); ok++; console.log('ok  ', name); } catch (e) { fail++; process.exitCode = 1; console.error('FALHOU', name, '\n   ', String(e.message).split('\n').slice(0, 4).join('\n    ')); } };
const until = async (fn, ms = 8000, label = 'condição') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + label); await sleep(80); } };
const fichaFrame = async (page) => { await sleep(300); return page.frames().find(f => f.url().includes('ficha/index.html')) || null; };

await t('jogador tem o botão Minha ficha na barra inferior', async () => {
  assert.equal(await A.$$eval('#bottombar .tbtn[title="Minha ficha"]', els => els.length), 1, 'botão ausente');
});

await t('ficha: painel do jogador abre, edição de PV sincroniza barras no mestre', async () => {
  await A.evaluate(() => App.ficha.openOwn());
  const fr = await until(async () => await fichaFrame(A), 8000, 'iframe da ficha carregar');
  if (!fr) throw new Error('iframe da ficha não carregou');
  await fr.waitForSelector('.skill[data-skill="acrobacia"] .roll', { timeout: 8000 }).catch(() => {});
  await fr.type('[data-bind="name"]', 'Ana Teste');
  await fr.click('[data-step="pv.cur"][data-d="-1"]');
  const bars = await until(async () => host.evaluate(() => {
    const r = App.state.campaign.players[0];
    const pv = (r.bars || []).find(b => b.title === 'PV'), pd = (r.bars || []).find(b => b.title === 'PD');
    return r.sheet && pv && pd ? { pv: pv.current + '/' + pv.max, pd: pd.current + '/' + pd.max, sheet: !!r.sheet } : null;
  }), 8000, 'ficha e barras chegarem ao mestre');
  assert.ok(bars.sheet, 'ficha guardada no mestre');
  assert.equal(bars.pv, '9/10', 'PV 9/10');
  assert.equal(bars.pd, '10/10', 'PD 10/10');
  await until(async () => host.evaluate(() => App.state.playersFor(null)[0].bars.find(b => b.title === 'PV')?.current === 9 ? true : null), 4000, 'playersFor com PV 9');
});

await t('ficha: clicar numa perícia rola no chat de dados', async () => {
  const fr = await fichaFrame(A);
  await fr.click('.skill[data-skill="acrobacia"] .roll');
  const roll = await until(async () => host.evaluate(() => {
    const r = App.state.rolls.slice(-1)[0];
    return r && /Acrobacia/.test(r.label || '') && r.roller === 'Ana' ? r.expr : null;
  }), 6000, 'rolagem com rótulo');
  assert.ok(roll.startsWith('d6+d4'), 'ficha padrão: Físico d6 + Acrobacia d4 → ' + roll);
  const last = await host.evaluate(() => { const r = App.state.rolls.slice(-1)[0]; return r.detail.filter(p => p.kind === 'dice').length; });
  assert.equal(last, 2, 'dois dados (atributo + perícia)');
});

await t('ficha: mestre abre a ficha do jogador, edita PV e a barra atualiza', async () => {
  const playerId = await host.evaluate(() => App.state.campaign.players[0].id);
  await host.evaluate((id) => App.ficha.openView(id), playerId);
  const fr = await until(async () => await fichaFrame(host), 8000, 'iframe da vista do mestre');
  await fr.waitForSelector('[data-bind="name"]', { timeout: 8000 });
  const name = await fr.evaluate(() => document.querySelector('[data-bind="name"]').value);
  assert.equal(name, 'Ana Teste', 'nome espelhado na vista do mestre');
  const status = await fr.evaluate(() => document.querySelector('#status').textContent);
  assert.match(status, /campanha/, 'status indica sincronização: ' + status);
  await fr.click('[data-step="pv.cur"][data-d="1"]'); // 9 → 10
  await until(async () => host.evaluate(() => { const r = App.state.campaign.players[0]; return (r.bars || []).find(b => b.title === 'PV')?.current === 10 ? true : null; }), 6000, 'PV 10 no mestre após edição na vista');
  // jogador vê a própria barra mudar
  await until(async () => A.evaluate(() => { const me = App.state.view.players.find(p => p.own); return me?.bars.find(b => b.title === 'PV')?.current === 10 ? true : null; }), 6000, 'jogador ver PV 10');
});

await t('ficha: navegador do jogador vazio puxa a ficha guardada pelo mestre', async () => {
  await A.evaluate(() => App.ficha.close());
  await A.evaluate(() => localStorage.removeItem('op2-ficha-contos-da-vigilia-v1'));
  await A.evaluate(() => App.ficha.openOwn());
  const fr = await until(async () => await fichaFrame(A), 8000, 'iframe reabrir');
  await fr.waitForSelector('[data-bind="name"]', { timeout: 8000 });
  await until(async () => fr.evaluate(() => document.querySelector('[data-bind="name"]').value === 'Ana Teste' ? true : null), 8000, 'nome chegar por sheet.get');
  const pv = await fr.evaluate(() => document.querySelector('[data-bind="pv.cur"]').value);
  assert.equal(pv, '10', 'PV atual veio do mestre');
});

await t('ficha: chip do jogador mostra o badge de ficha', async () => {
  const flag = await host.evaluate(() => document.querySelector('.sheet-flag') ? true : false);
  assert.ok(flag, 'badge no chip do mestre');
  const flagA = await A.evaluate(() => document.querySelector('.sheet-flag') ? true : false);
  assert.ok(flagA, 'badge no chip do próprio jogador');
});

await t('sem erros nas páginas durante todo o teste', async () => { assert.deepEqual(errs.filter(e => !/favicon|manifest/.test(e)), []); });

console.log(`\n${ok} ok, ${fail} falhas`);
await browser.close(); server.close(); process.exit(fail ? 1 : 0);
