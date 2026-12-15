import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
export async function startServer() {
  const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..'), MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.md': 'text/markdown' };
  const server = http.createServer((req, res) => { const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html')); fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(d); } }); });
  await new Promise(r => server.listen(8123, '127.0.0.1', r));
  return server;
}
export async function launch() {
  return puppeteer.launch({ args: [...chromium.args, '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns', '--use-fake-device-for-media-stream'], executablePath: await chromium.executablePath(), headless: 'shell' });
}
export function track(page, name, errs) {
  page.on('pageerror', e => errs.push(`[${name}] PAGEERROR ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errs.push(`[${name}] CONSOLE ${m.text()}`); });
}
// WAV sintético: ruído branco (para medir o abafamento) ou tom
export function wav(seconds, kind = 'noise', hz = 440) {
  const sr = 44100, n = Math.floor(sr * seconds), buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  let s = 1; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  for (let i = 0; i < n; i++) { const v = kind === 'noise' ? rnd() * 0.6 : Math.sin(2 * Math.PI * hz * i / sr) * 0.6; buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2); }
  return buf;
}
// Host + jogadores em contextos isolados (IndexedDB separado), ligados por WebRTC real com sinalização manual
export async function bootRoom(browser, names, errs) {
  const hostCtx = await browser.createBrowserContext(); const host = await hostCtx.newPage(); await host.setViewport({ width: 1366, height: 800 }); track(host, 'host', errs);
  await host.goto('http://127.0.0.1:8123/#/host', { waitUntil: 'load' }); await host.waitForFunction('window.App && App.ui');
  await host.evaluate(async () => {
    await App.main.chooseCampaign(true, true);
    await App.main.startHost({ name: 'Teste', manual: true });
    App.main.openTable();
  });
  const players = {};
  for (const n of names) {
    const ctx = await browser.createBrowserContext(); const page = await ctx.newPage(); await page.setViewport({ width: 1100, height: 700 }); track(page, n, errs);
    await page.goto('http://127.0.0.1:8123/#/join/manual', { waitUntil: 'load' }); await page.waitForFunction('window.App && App.ui');
    const { code, connId } = await host.evaluate(async () => { const r = await App.net.manualNewPlayer(); return r; });
    const answer = await page.evaluate(async (n, code) => { return await App.main.manualJoin(n, 'player', code); }, n, code);
    await host.evaluate((id, a) => App.net.manualAcceptAnswer(id, a), connId, answer);
    await host.waitForFunction((n) => [...App.state.participants.values()].some(p => p.name === n && p.connected), { timeout: 20000 }, n);
    players[n] = page;
  }
  return { host, players };
}
