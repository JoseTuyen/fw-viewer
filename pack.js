// pack.js — "Gói 1 file" cho cả 1 assembly: mọi cấu hình + ケガキ + màu trong 1 file GLB.
// Dùng khi file được để trên Dropbox / Google Drive / server bất kỳ: QR = viewer?src=<link file>.
//
// Cấu trúc file "<Assembly>.fw.glb":
//   - mỗi cấu hình = 1 scene của glTF (scene.extras.config = tên cấu hình)
//   - part dùng chung giữa các cấu hình chỉ lưu 1 lần (gộp hình học trùng nhau)
//   - scene đầu tiên: extras.fwPack = { v, assembly, configs[], createdAt }, extras.fwKegaki = nội dung file ケガキ
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { DRIVE_API_KEY } from './config.js';

export const PACK_SUFFIX = '.fw.glb';

/** Link chia sẻ Dropbox / Google Drive -> link tải thẳng file. Link khác giữ nguyên. */
export function directUrl(link) {
  let u;
  try { u = new URL(link.trim()); } catch { return link; }
  if (/(^|\.)dropbox\.com$/i.test(u.hostname) && !/dropboxusercontent/i.test(u.hostname)) {
    u.hostname = 'dl.dropboxusercontent.com';
    u.searchParams.delete('dl');
    u.searchParams.delete('raw');
    return u.toString();
  }
  if (/drive\.google\.com$/i.test(u.hostname)) {
    const m = u.pathname.match(/\/file\/d\/([^/]+)/);
    const id = m ? m[1] : u.searchParams.get('id');
    if (id && DRIVE_API_KEY) return `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true&key=${encodeURIComponent(DRIVE_API_KEY)}`;
    if (id) return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
  }
  return u.toString();
}

// Băm nội dung hình học để nhận ra part giống nhau giữa các cấu hình.
function hashArray(arr, h) {
  const v = new Uint32Array(arr.buffer, arr.byteOffset, (arr.byteLength / 4) | 0);
  for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v[i], 16777619) >>> 0;
  return h;
}
function geomKey(g) {
  const p = g.getAttribute('position');
  let h = hashArray(p.array, 2166136261);
  if (g.index) h = hashArray(g.index.array, h);
  return `${p.count}|${g.index ? g.index.count : 0}|${h}`;
}

/**
 * Ghép các GLB từng cấu hình thành 1 file. entries: [{ config, url }] (đã sắp xếp).
 * kegakiText: nội dung "<Assembly>.kegaki.txt" ('' nếu không có). Trả về ArrayBuffer GLB.
 */
export async function buildPack(assembly, entries, kegakiText, onStatus = () => {}) {
  const loader = new GLTFLoader();
  const shared = new Map();
  const mat = new THREE.MeshStandardMaterial({ color: 0x9aa4ad, metalness: 0.15, roughness: 0.65 });
  const scenes = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    onStatus(i, entries.length, e.config);
    const buf = await (await fetch(e.url, { cache: 'no-store' })).arrayBuffer();
    const gltf = await loader.parseAsync(buf, '');
    const sc = new THREE.Scene();
    sc.name = e.config;
    sc.userData = { config: e.config };
    for (const c of [...gltf.scene.children]) sc.add(c);
    sc.traverse((o) => {
      if (!o.isMesh) return;
      const k = geomKey(o.geometry);
      const g = shared.get(k);
      if (g) { if (g !== o.geometry) o.geometry.dispose(); o.geometry = g; } else shared.set(k, o.geometry);
      o.material = mat;
    });
    scenes.push(sc);
  }
  if (!scenes.length) throw new Error('no GLB');
  scenes[0].userData.fwPack = { v: 1, assembly, configs: entries.map((e) => e.config), createdAt: new Date().toISOString() };
  if (kegakiText) scenes[0].userData.fwKegaki = kegakiText;
  const out = await new GLTFExporter().parseAsync(scenes, { binary: true });
  shared.forEach((g) => g.dispose());
  mat.dispose();
  return { buffer: out, uniqueGeometries: shared.size };
}

/** Tải + mở file gói. Trả về { assembly, kegaki, configs: [{ name, scene }] }. */
export async function loadPack(url, onProgress = () => {}) {
  // Gui du dia chi trang (khong chi ten mien) de khop gioi han "Website" cua API key Google
  const res = await fetch(url, { referrerPolicy: 'no-referrer-when-downgrade' });
  if (!res.ok) {
    // Google API tra ve JSON co ly do loi (vd: API chua bat, key bi chan, file chua chia se)
    let why = '';
    try {
      const j = JSON.parse(await res.text());
      const e = j.error || {};
      why = [e.errors?.[0]?.reason || e.status, e.message].filter(Boolean).join(': ');
    } catch { /* khong phai JSON */ }
    throw new Error(`HTTP ${res.status}` + (why ? ` — ${why.slice(0, 300)}` : ''));
  }
  const total = Number(res.headers.get('content-length')) || 0;
  let buf;
  if (res.body && total) {
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onProgress(Math.round((got / total) * 100));
    }
    const all = new Uint8Array(got);
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; }
    buf = all.buffer;
  } else {
    buf = await res.arrayBuffer();
  }
  const gltf = await new GLTFLoader().parseAsync(buf, '');
  const first = gltf.scenes[0]?.userData || {};
  if (!first.fwPack) throw new Error('not a Formwork pack file');
  return {
    assembly: first.fwPack.assembly || '',
    kegaki: first.fwKegaki || '',
    configs: gltf.scenes.map((s, i) => ({ name: s.userData.config ?? first.fwPack.configs?.[i] ?? s.name, scene: s })),
  };
}
