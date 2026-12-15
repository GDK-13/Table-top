// storage.js — IndexedDB (assets + kv), autosave, exportar/importar .vtt.zip
import { App, deepClone, downloadBlob, hashBlob, blobToB64, b64ToBlob, blobToImage, resizeImageBlob } from './util.js';

const DB = 'vtt-db', VER = 1;
let _db = null;

function db() {
  if (_db) return Promise.resolve(_db);
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('assets')) d.createObjectStore('assets', { keyPath: 'hash' });
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
    };
    r.onsuccess = () => { _db = r.result; res(_db); };
    r.onerror = () => rej(r.error);
  });
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    try { out = fn(s); } catch (e) { rej(e); return; }
    t.oncomplete = () => {
      let v = out;
      if (v && v.__req) v = v.__req.result;        // padrão {__req} usado por getAsset/allAssets
      else if (typeof IDBRequest !== 'undefined' && v instanceof IDBRequest) v = v.result; // request cru
      res(v);
    };
    t.onerror = () => rej(t.error);
  });
}
export const kvSet = (k, v) => tx('kv', 'readwrite', s => { s.put(v, k); });
export const kvGet = async (k) => { const r = await tx('kv', 'readonly', s => s.get(k)); return r === undefined || r == null ? null : r; };
export const kvDel = (k) => tx('kv', 'readwrite', s => s.delete(k));

// ---------- assets ----------
export async function putAsset(blob, kind = 'image', meta = {}) {
  const hash = await hashBlob(blob);
  let w = meta.w || 0, h = meta.h || 0;
  if (kind === 'image' && (!w || !h)) { const img = await blobToImage(blob); w = img.width; h = img.height; }
  const rec = { hash, kind, blob, w, h, name: meta.name || '' };
  await tx('assets', 'readwrite', s => s.put(rec));
  if (kind === 'image' && Math.max(w, h) > 2048) {
    try {
      const small = await resizeImageBlob(blob, 2048);
      await tx('assets', 'readwrite', s => s.put({ hash: hash + '-s', kind, blob: small.blob, w: small.w, h: small.h, name: meta.name || '' }));
    } catch (e) { /* sem variante */ }
  }
  return rec;
}
export const getAsset = async (hash) => { const r = await tx('assets', 'readonly', s => s.get(hash)); return r || null; };
export const putAssetRaw = async (hash, blob, kind = 'image') => {
  const rec = { hash, kind, blob, w: 0, h: 0, name: '' };
  await tx('assets', 'readwrite', s => s.put(rec));
  return rec;
};
export const delAsset = (hash) => tx('assets', 'readwrite', s => s.delete(hash));
export const allAssets = async () => { const r = await tx('assets', 'readonly', s => s.getAll()); return r || []; };

export async function requestPersist() { try { if (navigator.storage?.persist) return await navigator.storage.persist(); } catch (e) {} return false; }

// ---------- campanha ----------
let _pendingCamp = null, _saveTimer = null;
function _flushSave() { clearTimeout(_saveTimer); const c = _pendingCamp; _pendingCamp = null; if (c) return kvSet('campaign', c); }
export function autosave(campaign) { _pendingCamp = campaign; clearTimeout(_saveTimer); _saveTimer = setTimeout(_flushSave, 1000); }
// fechar/esconder a aba logo após uma alteração não perde o último segundo
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') _flushSave(); });
  window.addEventListener('pagehide', () => { _flushSave(); });
}
export const loadCampaign = () => kvGet('campaign');

// ---------- .vtt.zip ----------
export async function exportZip(campaign) {
  const zip = new JSZip();
  zip.file('campaign.json', JSON.stringify(campaign));
  const assets = await allAssets();
  const used = new Set();
  const scan = (o) => { if (!o) return; if (typeof o === 'string') { if (/^[0-9a-f]{20}(-s)?$/.test(o)) used.add(o); } else if (Array.isArray(o)) o.forEach(scan); else if (typeof o === 'object') Object.values(o).forEach(scan); };
  scan(campaign);
  for (const a of assets) {
    if (!used.has(a.hash) && !used.has(a.hash.replace(/-s$/, ''))) continue;
    const ext = a.kind === 'image' ? (a.blob.type.includes('png') ? 'png' : 'webp') : (a.blob.type.includes('ogg') ? 'ogg' : a.blob.type.includes('wav') ? 'wav' : 'mp3');
    const b64 = await blobToB64(a.blob);
    zip.file(`assets/${a.hash}.${ext}`, b64.split(',')[1], { base64: true });
    zip.file(`assets/${a.hash}.json`, JSON.stringify({ hash: a.hash, kind: a.kind, w: a.w, h: a.h, name: a.name, ext }));
  }
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

export async function importZip(file) {
  const zip = await JSZip.loadAsync(file);
  const campFile = zip.file('campaign.json') || zip.file(/campaign\.json$/)[0];
  if (!campFile) throw new Error('Arquivo .vtt.zip inválido (sem campaign.json)');
  const campaign = JSON.parse(await campFile.async('string'));
  const folder = zip.folder('assets');
  const metas = [];
  if (folder) {
    const names = Object.keys(zip.files).filter(n => n.startsWith('assets/') && n.endsWith('.json'));
    for (const n of names) {
      const meta = JSON.parse(await zip.file(n).async('string'));
      const bin = zip.file(`assets/${meta.hash}.${meta.ext}`);
      if (bin) metas.push({ meta, data: await bin.async('arraybuffer') });
    }
  }
  for (const { meta, data } of metas) {
    const type = meta.kind === 'image' ? `image/${meta.ext === 'png' ? 'png' : 'webp'}` : `audio/${meta.ext}`;
    await tx('assets', 'readwrite', s => s.put({ hash: meta.hash, kind: meta.kind, blob: new Blob([data], { type }), w: meta.w, h: meta.h, name: meta.name || '' }));
  }
  return campaign;
}

export async function backupNow(reason = 'auto') {
  const camp = App.state?.campaign;
  if (!camp) return;
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const name = `vtt-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.vtt.zip`;
  try {
    const blob = await exportZip(camp);
    if (window.showDirectoryPicker && App.session?._backupDir) {
      const fh = await App.session._backupDir.getFileHandle(name, { create: true });
      const w = await fh.createWritable(); await w.write(blob); await w.close();
      App.ui?.toast(`Backup salvo em ${App.session._backupDir.name}/${name}`, 'ok');
    } else {
      downloadBlob(blob, name);
      App.ui?.toast(`Backup ${reason === 'auto' ? 'automático' : ''} baixado: ${name}`, 'ok');
    }
  } catch (e) { App.ui?.toast('Não foi possível gerar o backup — use Exportar campanha.', 'err'); }
}

export async function chooseBackupFolder() {
  if (!window.showDirectoryPicker) { App.ui?.toast('Este navegador não permite pasta automática; será baixado o arquivo.', 'warn'); return false; }
  try { App.session._backupDir = await window.showDirectoryPicker({ mode: 'readwrite' }); return true; }
  catch (e) { return false; }
}
