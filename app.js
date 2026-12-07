// app.js — Formwork 3D Viewer (POC)
// Mở file 3MF xuất từ SolidWorks, hiển thị theo từng Part / instance.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { toCreasedNormals, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { buildIndex, nameOf, parseSwName } from './model-structure.js';
import { t, getLang, setLang, locale, applyStatic } from './i18n.js';
import { PACK_SUFFIX, buildPack, loadPack, directUrl } from './pack.js';

applyStatic(); // chữ cố định theo ngôn ngữ đã chọn (mặc định tiếng Nhật)

// ---------- Cấu hình ----------
// ?dir=<thư mục con> : link QR của 1 assembly trỏ tới thư mục chứa các file macro đã xuất
// (đường dẫn tương đối so với thư mục model gốc của server, dùng dấu /).
const MODEL_DIR = (new URLSearchParams(location.search).get('dir') || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
const DIR_QS = MODEL_DIR ? 'dir=' + encodeURIComponent(MODEL_DIR) : '';
const API_MODELS = '../api/models' + (DIR_QS ? '?' + DIR_QS : '');  // danh sách model do serve.py cung cấp
const MODEL_BASE = '../models/' + (MODEL_DIR ? MODEL_DIR.split('/').map(encodeURIComponent).join('/') + '/' : ''); // đường dẫn tải file model
const API_SAVE_GLB = '../api/save-glb'; // lưu GLB (chỉ nhận từ chính máy chạy server)
const CREASE_ANGLE = THREE.MathUtils.degToRad(30); // góc làm mềm pháp tuyến
const EDGE_ANGLE = 30;                  // góc tối thiểu để vẽ đường cạnh (độ)
const REMOTE_MAX_3MF_MB = 5;            // máy khác (iPad) không mở 3MF lớn hơn mức này -> cần GLB
const TAP_MAX_MOVE = 8;                 // px — di chuyển ít hơn mức này mới tính là "chạm chọn"
const TAP_MAX_MS = 500;
const SNAP_PX = 18;                     // px — khi đo, chạm gần đỉnh hơn mức này thì bắt vào đỉnh

// Bảng màu theo mã Part (không lấy được màu từ 3MF của SW nên tự gán).
const PALETTE = [
  0x5b8fd6, 0x6fbf73, 0xd9b44a, 0xb07cc6, 0x4fb3b3, 0xd9785b,
  0x8fa1b3, 0xa3c45a, 0xc76f8f, 0x7f8fe0, 0xc9a27e, 0x5fa88f,
];
const HIGHLIGHT_COLOR = 0xff8c1a;

// ---------- Phần tử giao diện ----------
const $ = (id) => document.getElementById(id);
const canvas = $('canvas');
const viewport = $('viewport');
const statusEl = $('status');
const statsEl = $('stats');
const infoEl = $('info');
const partListEl = $('partList');
const searchEl = $('search');
const modelSelect = $('modelSelect');
const configSelect = $('configSelect');

// ---------- Three.js ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); // giới hạn để đỡ nặng GPU iPad
renderer.setClearColor(0x000000, 0);
// Nền: chọn bằng nút "Nền" (nhớ lựa chọn trên từng máy)
const BACKGROUNDS = [
  { id: 'sw', css: 'linear-gradient(#2f8458, #a9c2b3)' },     // xanh lá kiểu SolidWorks
  { id: 'blue', css: 'linear-gradient(#6b8ee5, #ccf0ff)' }, // xanh dương kiểu Navisworks
];
let bgIndex = Math.max(0, BACKGROUNDS.findIndex((b) => b.id === localStorage.getItem('fw.bg')));
function applyBackground() {
  const b = BACKGROUNDS[bgIndex];
  viewport.style.background = b.css;
  const btn = document.getElementById('btnBg');
  if (btn) btn.textContent = t('bg_' + b.id);
}
applyBackground();

const scene = new THREE.Scene();
// 2 camera: phối cảnh (透視) và chiếu song song (平行, giống SolidWorks). Mặc định: song song.
const perspCam = new THREE.PerspectiveCamera(40, 1, 1, 100000);
const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 100000);
let orthoHalfH = 1000;  // nửa chiều cao vùng nhìn của camera song song (mm), chưa tính zoom
let viewAspect = 1;
let camera = orthoCam; // chi dung chieu song song (giong SolidWorks); perspCam chi de tinh khoang cach khi fit
scene.add(perspCam);
scene.add(orthoCam);
function updateOrthoFrustum() {
  orthoCam.top = orthoHalfH;
  orthoCam.bottom = -orthoHalfH;
  orthoCam.right = orthoHalfH * viewAspect;
  orthoCam.left = -orthoHalfH * viewAspect;
  orthoCam.updateProjectionMatrix();
}
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.4));
const headLight = new THREE.DirectionalLight(0xffffff, 1.6);
headLight.position.set(0.3, 0.6, 1);
camera.add(headLight); // đèn gắn theo camera để mặt nào đang nhìn cũng sáng

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = false;
controls.zoomToCursor = true;
controls.screenSpacePanning = true;
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
controls.addEventListener('change', requestRender);

const highlightMat = new THREE.MeshStandardMaterial({
  color: HIGHLIGHT_COLOR, emissive: HIGHLIGHT_COLOR, emissiveIntensity: 0.35,
  metalness: 0.1, roughness: 0.5, side: THREE.DoubleSide,
});
const edgeMat = new THREE.LineBasicMaterial({ color: 0x1a1d20, transparent: true, opacity: 0.55 });

// ---------- Trạng thái ----------
const state = {
  root: null,          // Group của model đang mở
  index: null,         // kết quả buildIndex
  modelName: '',
  selected: new Set(), // các instance đang chọn
  partMats: new Map(), // partKey -> material
  expanded: new Set(), // partKey đang mở rộng trong danh sách
  loadMs: 0,
  kind: '',            // '3mf' | 'glb'
  entry: null,         // mục trong danh sách model
  models: [],
  loadedMats: new Set(),
  edgesBuilt: false,
  batch: false,
  swMats: new Map(),    // màu SW -> material
};

// ---------- Vẽ theo yêu cầu (không render liên tục để đỡ tốn pin) ----------
let renderQueued = false;
function requestRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    if (clip.on) {
      updateClipHandles();
      measure.group.visible = false;
      clip.group.visible = false;
      renderer.clippingPlanes = clip.planes;
      renderer.render(scene, camera);
      renderer.autoClear = false;
      renderClipCaps();
      renderer.clippingPlanes = [];
      const rootVis = state.root ? state.root.visible : false;
      if (state.root) state.root.visible = false;
      measure.group.visible = true;
      clip.group.visible = true;
      renderer.autoClear = false;
      renderer.render(scene, camera);
      renderer.autoClear = true;
      if (state.root) state.root.visible = rootVis;
    } else {
      renderer.render(scene, camera);
    }
    updateMeasureLabel();
  });
}

function resize() {
  const w = viewport.clientWidth;
  const h = viewport.clientHeight;
  if (w === 0 || h === 0) return;
  renderer.setSize(w, h, false);
  kegakiMat.uniforms.resY.value = h * renderer.getPixelRatio();
  viewAspect = w / h;
  perspCam.aspect = viewAspect;
  perspCam.updateProjectionMatrix();
  updateOrthoFrustum();
  requestRender();
}
new ResizeObserver(resize).observe(viewport);
window.addEventListener('orientationchange', () => setTimeout(resize, 300));

// ---------- Trạng thái / thông báo ----------
// msg có thể là hàm () => t(...) để đổi ngôn ngữ thì thông báo đang hiện cũng đổi theo.
let lastStatus = null;
function setStatus(msg, isError = false) {
  lastStatus = { msg, isError };
  statusEl.textContent = (typeof msg === 'function' ? msg() : msg) || '';
  statusEl.classList.toggle('error', !!isError);
}

// ---------- Tải model ----------
// Danh sách model, gom theo tên gốc: "★J183H12.3MF" và "★J183H12.glb" là 1 model.
//   entry = { stem, label, m3f: {name,size,mtime}|null, glb: {...}|null }
const stemOf = (n) => n.replace(/\.(3mf|glb)$/i, '');
const isLocalPC = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

// Tên file "<Assembly>__<Configuration>.3mf" (do macro ExportConfigs3MF xuất) -> base + config.
// (SolidWorks không cho dấu @ trong tên file nên dùng 2 dấu gạch dưới.)
const CFG_SEP = '__';
function splitStem(stem) {
  const k = stem.indexOf(CFG_SEP);
  return k > 0 ? { base: stem.slice(0, k), config: stem.slice(k + CFG_SEP.length) } : { base: stem, config: '' };
}
const natural = (a, b) => a.localeCompare(b, 'ja', { numeric: true });

async function loadModelList() {
  try {
    const res = await fetch(API_MODELS, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status);
    const list = await res.json();
    const map = new Map();
    for (const f of list) {
      if (f.name.toLowerCase().endsWith(PACK_SUFFIX)) continue; // file gói (cho Dropbox/Drive) không hiện ở đây
      const stem = stemOf(f.name);
      const e = map.get(stem) || { stem, ...splitStem(stem), m3f: null, glb: null };
      if (/\.glb$/i.test(f.name)) e.glb = f; else e.m3f = f;
      map.set(stem, e);
    }
    state.models = [...map.values()].sort((a, b) => natural(a.base, b.base) || natural(a.config, b.config));
  } catch (e) {
    state.models = [];
    state.listFailed = true;
    modelSelect.innerHTML = `<option value="">${t('listFail')}</option>`;
    configSelect.hidden = true;
    return [];
  }
  state.listFailed = false;
  renderModelSelect();
  return state.models;
}

function renderModelSelect() {
  if (state.listFailed) { modelSelect.innerHTML = `<option value="">${t('listFail')}</option>`; return; }
  const keepBase = modelSelect.value;
  modelSelect.innerHTML = '';
  const ph = document.createElement('option');
  ph.value = '';
  ph.textContent = state.models.length ? t('pickModel') : t('noModel');
  modelSelect.appendChild(ph);
  for (const base of [...new Set(state.models.map((e) => e.base))]) {
    const group = state.models.filter((e) => e.base === base);
    const o = document.createElement('option');
    o.value = base;
    const nCfg = group.filter((e) => e.config).length;
    o.textContent = nCfg ? `${base}  (${t('nConfigs', nCfg)})` : `${base}  (${entrySizeText(group[0])})`;
    modelSelect.appendChild(o);
  }
  if (keepBase) modelSelect.value = keepBase;
}

function entrySizeText(e) {
  const mb = (f) => (f.size / 1048576).toFixed(1) + ' MB';
  const parts = [];
  if (e.glb) parts.push('GLB ' + mb(e.glb) + (isGlbStale(e) ? ' — ' + t('glbOld') : ''));
  else if (e.m3f) parts.push(t('noGlb'));
  if (e.m3f) parts.push('3MF ' + mb(e.m3f));
  return parts.join(', ');
}

// Ô chọn cấu hình: chỉ hiện khi model có nhiều file theo configuration.
function fillConfigSelect(base, currentStem) {
  const group = state.models.filter((e) => e.base === base);
  if (group.length <= 1 && !(group[0]?.config)) {
    configSelect.hidden = true;
    configSelect.innerHTML = '';
    return group;
  }
  configSelect.innerHTML = '';
  const ph = document.createElement('option');
  ph.value = '';
  ph.textContent = t('pickConfig', group.length);
  configSelect.appendChild(ph);
  for (const e of group) {
    const o = document.createElement('option');
    o.value = e.stem;
    o.textContent = (e.config || t('noConfigName')) + (e.glb && !isGlbStale(e) ? '' : '  ⚠ ' + t('noGlb'));
    configSelect.appendChild(o);
  }
  configSelect.hidden = false;
  configSelect.value = currentStem || '';
  return group;
}

function setUrlFor(e) {
  const u = new URL(location.href);
  if (e.pack) { // file gói: giữ ?src=, chỉ ghi cấu hình đang xem
    u.searchParams.set('config', e.config);
    history.replaceState(null, '', u);
    return;
  }
  u.searchParams.set('model', (e.m3f || e.glb).name); // tên file đầy đủ = link dùng cho QR
  u.searchParams.delete('config');
  u.searchParams.delete('part');
  history.replaceState(null, '', u);
}

// GLB được tạo từ 3MF. Nếu 3MF được xuất lại sau đó thì GLB đã cũ -> không được dùng.
function isGlbStale(e) {
  return !!(e.glb && e.m3f && e.m3f.mtime > e.glb.mtime);
}

function findEntry(nameOrStem, config = '') {
  if (!nameOrStem) return null;
  let stem = stemOf(nameOrStem);
  if (config && !stem.includes(CFG_SEP)) stem = stem + CFG_SEP + config;
  return state.models.find((e) => e.stem === stem) || null;
}

// Chọn file để mở: ưu tiên GLB (nhẹ cho iPad) nếu còn mới.
function openEntry(e) {
  if (e.pack) return openPackEntry(e);
  const stale = isGlbStale(e);
  modelSelect.value = e.base;
  fillConfigSelect(e.base, e.stem);
  if (e.glb && !stale) return loadFromUrl(e.glb.name, 'glb', e);
  if (e.m3f && isLocalPC) {
    if (stale) console.warn('GLB cũ hơn 3MF -> mở 3MF và tạo lại GLB');
    return loadFromUrl(e.m3f.name, '3mf', e);
  }
  if (e.m3f && !e.glb && e.m3f.size <= REMOTE_MAX_3MF_MB * 1048576) {
    return loadFromUrl(e.m3f.name, '3mf', e); // model nhỏ: iPad mở thẳng 3MF được
  }
  if (e.m3f && !e.glb) {
    setStatus(() => t('glbMissing', e.base + (e.config ? ' / ' + e.config : '')), true);
    return;
  }
  // iPad + GLB cũ: không mở bản cũ (sai dữ liệu) và không mở 3MF (dễ sập vì thiếu bộ nhớ).
  setStatus(() => t('glbStale', e.base + (e.config ? ' / ' + e.config : '')), true);
}

function loadFromUrl(name, kind, entry) {
  const url = MODEL_BASE + encodeURIComponent(name);
  setStatus(() => t('loading', kind.toUpperCase()));
  const t0 = performance.now();
  return new Promise((resolve) => {
    const onProgress = (ev) => {
      if (ev.lengthComputable) { const pct = Math.round((ev.loaded / ev.total) * 100); setStatus(() => t('loading', kind.toUpperCase(), pct)); }
    };
    const onError = (err) => {
      console.error(err);
      setStatus(() => t('openFail', name, err?.message || err), true);
      resolve(false);
    };
    const done = (root) => {
      state.loadMs = performance.now() - t0;
      showModel(root, name, kind, entry);
      resolve(true);
    };
    if (kind === 'glb') new GLTFLoader().load(url, (gltf) => done(gltf.scene), onProgress, onError);
    else new ThreeMFLoader().load(url, done, onProgress, onError);
  });
}

function disposeModel() {
  clearMeasure();
  if (!state.root) return;
  const geoms = new Set();
  const mats = new Set();
  state.root.traverse((o) => {
    if (o.geometry) geoms.add(o.geometry);
    if (o.material && o.material !== highlightMat && o.material !== edgeMat && o.material !== kegakiMat && o.material !== kegakiDotMat) mats.add(o.material);
  });
  state.partMats.forEach((m) => mats.add(m));
  state.swMats.forEach((m) => mats.add(m));
  state.swMats.clear();
  geoms.forEach((g) => g.dispose());
  mats.forEach((m) => m.dispose());
  scene.remove(state.root);
  state.root = null;
  state.index = null;
  state.selected.clear();
  state.partMats.clear();
  state.expanded.clear();
  state.edgesBuilt = false;
}

function showModel(group, name, kind = '3mf', entry = null) {
  disposeModel();
  state.root = group;
  state.modelName = name;
  state.kind = kind;
  state.entry = entry;
  const index = buildIndex(group);
  state.index = index;

  // 3MF: tính lại pháp tuyến theo góc gãy (mặt thép phẳng không bị loang), dùng chung cho
  // mọi instance cùng hình học. GLB đã được tính sẵn lúc chuyển đổi nên bỏ qua bước này.
  const normalCache = new Map();

  // Màu theo mã Part (băm tên) -> cùng một mã luôn cùng màu ở mọi model / cấu hình.
  const colorOf = (id) => {
    let h = 0;
    for (const ch of id) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    return PALETTE[h % PALETTE.length];
  };
  index.parts.forEach((part) => {
    const mat = new THREE.MeshStandardMaterial({
      color: colorOf(part.partId), metalness: 0.15, roughness: 0.65,
      side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    state.partMats.set(part.key, mat);
    part.color = '#' + mat.color.getHexString();
  });

  for (const inst of index.instances) {
    const mat = state.partMats.get(inst.partKey);
    for (const mesh of inst.meshes) {
      if (kind === '3mf') {
        const src = mesh.geometry;
        let g = normalCache.get(src);
        if (!g) {
          g = toCreasedNormals(src, CREASE_ANGLE);
          normalCache.set(src, g);
        }
        mesh.geometry = g;
      }
      if (mesh.material && mesh.material !== mat) state.loadedMats.add(mesh.material);
      mesh.material = mat;
      mesh.userData.instance = inst;
      mesh.userData.baseMat = mat;
    }
  }
  normalCache.forEach((g, src) => { if (g !== src) src.dispose(); });
  state.loadedMats.forEach((m) => m.dispose());
  state.loadedMats.clear();
  ensureEdges(); // luôn hiện đường cạnh cho sắc nét

  scene.add(group);
  setStatus('');
  $('modelTitle').textContent = (entry ? entry.base + (entry.config ? '  /  ' + entry.config : '') : name) + (kind === 'glb' ? '  [GLB]' : '  [3MF]');
  document.title = `${name} — Formwork 3D Viewer`;
  renderPartList();
  updateStats();
  fitView();
  if (clip.on) clipEnsureBox();
  applyUrlSelection();
  updateGlbButton();
  maybeAutoConvert();
  loadKegaki(entry);
}

// Đường cạnh chỉ tạo khi cần (tốn bộ nhớ với model lớn).
function ensureEdges() {
  if (!state.index || state.edgesBuilt) return;
  const edgeCache = new Map();
  for (const inst of state.index.instances) {
    for (const mesh of inst.meshes) {
      let eg = edgeCache.get(mesh.geometry);
      if (!eg) {
        eg = new THREE.EdgesGeometry(mesh.geometry, EDGE_ANGLE);
        edgeCache.set(mesh.geometry, eg);
      }
      const lines = new THREE.LineSegments(eg, edgeMat);
      lines.name = '__edges';
      lines.raycast = () => {}; // không cho chọn trúng đường cạnh
      mesh.add(lines);
    }
  }
  state.edgesBuilt = true;
}

// ---------- Chuyển 3MF -> GLB (chạy trên Chrome máy Windows) ----------
// Giữ nguyên cây Assembly / Part / body, tên gốc (userData.swName), vị trí; hình học đã
// tính pháp tuyến và gộp đỉnh trùng; instance cùng hình học dùng chung 1 mesh trong GLB.
function buildExportTree() {
  const geomCache = new Map();
  const prep = (g) => {
    let out = geomCache.get(g);
    if (!out) {
      const tmp = new THREE.BufferGeometry();
      tmp.setAttribute('position', g.getAttribute('position'));
      tmp.setAttribute('normal', g.getAttribute('normal'));
      if (g.index) tmp.setIndex(g.index);
      out = g.index ? tmp : mergeVertices(tmp, 1e-4);
      geomCache.set(g, out);
    }
    return out;
  };
  const copy = (node) => {
    if (node.name === '__edges' || node.name === '__kegaki') return null;
    let out;
    if (node.isMesh) {
      out = new THREE.Mesh(prep(node.geometry), node.userData.baseMat || node.material);
    } else {
      out = new THREE.Group();
    }
    const nm = nameOf(node);
    out.name = nm;
    if (nm) out.userData = { swName: nm };
    out.position.copy(node.position);
    out.quaternion.copy(node.quaternion);
    out.scale.copy(node.scale);
    for (const c of node.children) {
      const cc = copy(c);
      if (cc) out.add(cc);
    }
    return out;
  };
  const root = new THREE.Scene(); // dùng Scene để GLTFExporter không bọc thêm node "AuxScene"
  for (const c of state.root.children) {
    const cc = copy(c);
    if (cc) root.add(cc);
  }
  root.userData = { source: state.modelName, convertedAt: new Date().toISOString(), viewer: 'Formwork3DViewer POC' };
  return { root, geoms: [...new Set(geomCache.values())] };
}

async function convertToGlb({ reload = true } = {}) {
  if (!state.root || state.kind !== '3mf') return false;
  const target = stemOf(state.modelName) + '.glb';
  const btn = $('btnGlb');
  btn.disabled = true;
  try {
    setStatus(() => t('toGlb'));
    await new Promise((r) => setTimeout(r, 30)); // cho giao diện kịp vẽ thông báo
    const t0 = performance.now();
    const { root, geoms } = buildExportTree();
    const buf = await new GLTFExporter().parseAsync(root, { binary: true });
    geoms.forEach((g) => g.dispose());
    setStatus(() => t('saving', target, (buf.byteLength / 1048576).toFixed(1)));
    const res = await fetch(API_SAVE_GLB + '?name=' + encodeURIComponent(target) + (DIR_QS ? '&' + DIR_QS : ''), {
      method: 'POST',
      headers: { 'Content-Type': 'model/gltf-binary' },
      body: buf,
    });
    if (!res.ok) throw new Error(await res.text() || res.status);
    const sec = ((performance.now() - t0) / 1000).toFixed(1);
    if (reload) {
      await loadModelList();
      if (state.entry) fillConfigSelect(state.entry.base, state.entry.stem);
      setStatus(() => t('glbDone', target, (buf.byteLength / 1048576).toFixed(1), sec));
      setTimeout(() => setStatus(''), 4000);
    }
    return true;
  } catch (err) {
    console.error(err);
    setStatus(() => t('glbFail', err?.message || err), true);
    return false;
  } finally {
    btn.disabled = false;
    updateGlbButton();
  }
}

function updateGlbButton() {
  // Chỉ hiện trên máy Windows chạy server (localhost).
  $('btnGlb').hidden = !(isLocalPC && state.kind === '3mf' && state.entry);
  const pending = state.models.filter((e) => e.m3f && (!e.glb || isGlbStale(e))).length;
  $('btnGlbAll').hidden = !(isLocalPC && pending > 0);
  $('btnGlbAll').textContent = t('btnGlbAll', pending);
}

// Tạo GLB cho mọi file 3MF chưa có GLB hoặc GLB đã cũ (vd. sau khi macro xuất 30 cấu hình).
async function convertAll() {
  if (!isLocalPC || state.batch) return null;
  const todo = state.models.filter((e) => e.m3f && (!e.glb || isGlbStale(e)));
  if (!todo.length) return { ok: 0, total: 0, fails: [] };
  state.batch = true;
  $('btnGlbAll').disabled = true;
  let ok = 0;
  const fails = [];
  const t0 = performance.now();
  try {
    for (let i = 0; i < todo.length; i++) {
      const e = todo[i];
      const label = `${i + 1}/${todo.length}: ${e.config || e.base}`;
      modelSelect.value = e.base;
      fillConfigSelect(e.base, e.stem);
      const loaded = await loadFromUrl(e.m3f.name, '3mf', e);
      setStatus(() => t('glbBatch', label));
      if (loaded && (await convertToGlb({ reload: false }))) ok++;
      else fails.push(e.config || e.base);
    }
  } finally {
    state.batch = false;
    $('btnGlbAll').disabled = false;
    await loadModelList();
    if (state.entry) fillConfigSelect(state.entry.base, state.entry.stem);
    updateGlbButton();
  }
  const min = ((performance.now() - t0) / 60000).toFixed(1);
  setStatus(() => t('glbBatchDone', ok, todo.length, min) + (fails.length ? `\n${t('errors')}: ${fails.join(', ')}` : ''), fails.length > 0);
  if (!fails.length) setTimeout(() => setStatus(''), 6000);
  return { ok, total: todo.length, fails };
}

// Mở 3MF trên máy Windows mà chưa có GLB (hoặc GLB cũ) -> tự tạo GLB.
function maybeAutoConvert() {
  const e = state.entry;
  if (!isLocalPC || state.batch || state.kind !== '3mf' || !e) return;
  if (!e.glb || isGlbStale(e)) convertToGlb();
}

// ---------- Camera ----------
function visibleBox(instances) {
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  state.root.updateWorldMatrix(true, true);
  for (const inst of instances) {
    if (!isInstanceVisible(inst)) continue;
    for (const m of inst.meshes) {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      tmp.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
      box.union(tmp);
    }
  }
  return box;
}

let lastSceneRadius = 1000;

// Đổi 透視 <-> 平行, giữ nguyên hướng nhìn, tâm xoay và cỡ nhìn thấy tại tâm xoay.
function setProjection(mode) {
  const next = mode === 'persp' ? perspCam : orthoCam;
  if (next === camera) { updateProjBtn(); return; }
  const target = controls.target.clone();
  const dir = camera.position.clone().sub(target);
  let d = dir.length();
  if (d < 1e-6) { dir.set(1, 0.8, 1.2); d = 1; }
  dir.normalize();
  const tanH = Math.tan(THREE.MathUtils.degToRad(perspCam.fov) / 2);
  if (next === orthoCam) {
    orthoHalfH = d * tanH;            // cỡ nhìn thấy ở tâm xoay giữ nguyên
    orthoCam.zoom = 1;
    orthoCam.near = 0.1;
    orthoCam.far = lastSceneRadius * 50 + d;
    orthoCam.position.copy(target).addScaledVector(dir, Math.max(d, lastSceneRadius * 3));
    updateOrthoFrustum();
  } else {
    const halfH = orthoHalfH / orthoCam.zoom;
    const nd = halfH / tanH;
    perspCam.near = Math.max(lastSceneRadius / 2000, 0.1);
    perspCam.far = lastSceneRadius * 50;
    perspCam.position.copy(target).addScaledVector(dir, nd);
    perspCam.updateProjectionMatrix();
  }
  next.up.copy(camera.up);
  next.add(headLight);
  camera = next;
  controls.object = camera;
  controls.target.copy(target);
  controls.update();
  localStorage.setItem('fw.proj', camera === orthoCam ? 'ortho' : 'persp');
  updateProjBtn();
  requestRender();
}
function updateProjBtn() {
  const b = document.getElementById('btnProj');
  if (b) b.textContent = t(camera === orthoCam ? 'projOrtho' : 'projPersp');
}

function fitView() {
  if (!state.index) return;
  const targets = state.selected.size ? [...state.selected] : state.index.instances;
  let box = visibleBox(targets);
  if (box.isEmpty()) box = visibleBox(state.index.instances);
  if (clip.on && box.intersectsBox(clip.box)) box.intersect(clip.box); // đang cắt: chỉ vừa khung phần còn lại
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 1);
  const fov = THREE.MathUtils.degToRad(perspCam.fov);
  const dist = radius / Math.sin(Math.min(fov, fov * viewAspect) / 2);

  // Giữ hướng nhìn hiện tại; lần đầu nhìn chéo kiểu isometric.
  let dir = camera.position.clone().sub(controls.target);
  if (dir.lengthSq() < 1e-6) dir.set(1, 0.8, 1.2);
  dir.normalize();

  const whole = visibleBox(state.index.instances);
  const sceneRadius = Math.max(whole.getSize(new THREE.Vector3()).length() / 2, radius);
  lastSceneRadius = sceneRadius;
  if (camera === orthoCam) {
    // song song: đặt camera đủ xa để không cắt model, kích thước nhìn do orthoHalfH quyết định
    orthoHalfH = radius * 1.05 / Math.min(1, viewAspect);
    orthoCam.zoom = 1;
    orthoCam.near = 0.1;
    orthoCam.far = sceneRadius * 50 + dist;
    camera.position.copy(center).addScaledVector(dir, Math.max(dist, sceneRadius * 3));
    updateOrthoFrustum();
  } else {
    camera.near = Math.max(sceneRadius / 2000, 0.1);
    camera.far = sceneRadius * 50;
    camera.position.copy(center).addScaledVector(dir, dist * 1.05);
    camera.updateProjectionMatrix();
  }
  controls.target.copy(center);
  controls.update();
  requestRender();
}

// ---------- Chọn / ẩn ----------
function isInstanceVisible(inst) {
  let o = inst.node;
  while (o && o !== state.root.parent) {
    if (!o.visible) return false;
    o = o.parent;
  }
  return true;
}

function applyHighlight() {
  if (!state.index) return;
  for (const inst of state.index.instances) {
    const sel = state.selected.has(inst);
    for (const m of inst.meshes) m.material = sel ? highlightMat : m.userData.baseMat;
  }
  updateInfo();
  syncListSelection();
  requestRender();
}

function selectInstances(list, additive = false) {
  if (!additive) state.selected.clear();
  list.forEach((i) => state.selected.add(i));
  applyHighlight();
}

// Chọn nhiều (cho iPad): bật nút 複数選択 thì mỗi lần chạm sẽ thêm / bỏ chi tiết khỏi vùng chọn.
let multiSel = false;
function toggleInstances(list) {
  const allIn = list.every((i) => state.selected.has(i));
  list.forEach((i) => (allIn ? state.selected.delete(i) : state.selected.add(i)));
  applyHighlight();
}
function setMultiSel(on) {
  multiSel = on;
  $('btnMulti').classList.toggle('on', on);
}

function clearSelection() {
  state.selected.clear();
  applyHighlight();
}

function setVisible(instances, visible) {
  instances.forEach((i) => { i.node.visible = visible; });
  renderPartList();
  requestRender();
}

function partOf(inst) {
  return state.index.parts.find((p) => p.key === inst.partKey);
}

function updateInfo() {
  const sel = [...state.selected];
  if (sel.length === 0) {
    infoEl.hidden = true;
    return;
  }
  const keys = new Set(sel.map((i) => i.partKey));
  let html;
  if (keys.size === 1) {
    const part = partOf(sel[0]);
    const total = part.instances.length;
    const which = sel.length === 1 ? t('position', sel[0].index, total) : t('selectedOf', sel.length, total);
    html = `<div><span class="big">${esc(part.partId)}</span>${esc(part.title)}</div>`
      + `<div>${t('qty')}: <b>${total}</b> &nbsp;·&nbsp; ${which}</div>`
      + (part.material ? `<div>${t('material')}: <b>${esc(part.material)}</b></div>` : '')
      + `<div class="muted">${t('config')}: ${esc(part.config || '-')}`
      + (sel.length === 1 && sel[0].path.length > 1 ? ` &nbsp;·&nbsp; ${esc(sel[0].path.slice(1).join(' › '))}` : '')
      + `</div>`;
  } else {
    const ids = [...keys].map((k) => state.index.parts.find((p) => p.key === k).partId);
    html = `<div><span class="big">${sel.length}</span>${t('nSelected')}</div><div class="muted">${esc(ids.join(', '))}</div>`;
  }
  infoEl.innerHTML = html;
  infoEl.hidden = false;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- Danh sách Part ----------
function renderPartList() {
  if (!state.index) { partListEl.innerHTML = ''; return; }
  const q = searchEl.value.trim().toLowerCase();
  const frag = document.createDocumentFragment();
  for (const part of state.index.parts) {
    if (q && !(`${part.partId} ${part.title}`.toLowerCase().includes(q))) continue;
    const allHidden = part.instances.every((i) => !i.node.visible);
    const li = document.createElement('li');
    li.className = 'part-row' + (allHidden ? ' hidden-part' : '');
    li.dataset.key = part.key;
    li.innerHTML = `<span class="swatch" style="background:${part.color}"></span>`
      + `<span class="pid">${esc(part.partId)}</span>`
      + `<span class="ptitle" title="${esc(part.rawName)}">${esc(part.title || part.rawName)}</span>`
      + `<span class="qty">×${part.instances.length}</span>`
      + `<button class="eye" data-act="eye" title="${t('eyeT')}">${allHidden ? '◌' : '◉'}</button>`;
    frag.appendChild(li);
    if (state.expanded.has(part.key)) {
      for (const inst of part.instances) {
        const r = document.createElement('li');
        r.className = 'inst-row' + (inst.node.visible ? '' : ' hidden-inst');
        r.dataset.key = part.key;
        r.dataset.inst = inst.instanceId;
        r.innerHTML = `<span class="ptitle">#${inst.index}</span>`
          + `<button class="eye" data-act="eye" title="${t('eyeT')}">${inst.node.visible ? '◉' : '◌'}</button>`;
        frag.appendChild(r);
      }
    }
  }
  partListEl.innerHTML = '';
  partListEl.appendChild(frag);
  syncListSelection();
}

function syncListSelection() {
  const selKeys = new Set([...state.selected].map((i) => i.partKey));
  const selIds = new Set([...state.selected].map((i) => i.instanceId));
  partListEl.querySelectorAll('.part-row').forEach((el) => el.classList.toggle('selected', selKeys.has(el.dataset.key)));
  partListEl.querySelectorAll('.inst-row').forEach((el) => el.classList.toggle('selected', selIds.has(el.dataset.inst)));
}

partListEl.addEventListener('click', (ev) => {
  const row = ev.target.closest('li');
  if (!row || !state.index) return;
  const part = state.index.parts.find((p) => p.key === row.dataset.key);
  if (!part) return;
  const inst = row.dataset.inst ? part.instances.find((i) => i.instanceId === row.dataset.inst) : null;
  const isEye = ev.target.closest('[data-act="eye"]');

  if (isEye) {
    if (inst) setVisible([inst], !inst.node.visible);
    else {
      const anyVisible = part.instances.some((i) => i.node.visible);
      setVisible(part.instances, !anyVisible);
    }
    return;
  }
  if (inst) {
    if (multiSel) toggleInstances([inst]); else selectInstances([inst]);
    return;
  }
  // Chạm vào dòng Part: chọn mọi vị trí cùng mã (Location mode) và mở/đóng danh sách vị trí.
  if (state.expanded.has(part.key)) state.expanded.delete(part.key);
  else state.expanded.add(part.key);
  if (multiSel) toggleInstances(part.instances); else selectInstances(part.instances);
  renderPartList();
});

searchEl.addEventListener('input', renderPartList);

// ---------- Chạm chọn trên model ----------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let down = null;
let activePointers = 0;

canvas.addEventListener('pointerdown', (e) => {
  activePointers++;
  down = activePointers === 1 ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
});
canvas.addEventListener('pointerup', (e) => {
  activePointers = Math.max(0, activePointers - 1);
  if (!down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  const dt = performance.now() - down.t;
  down = null;
  if (moved <= TAP_MAX_MOVE && dt <= TAP_MAX_MS) pick(e);
});
canvas.addEventListener('pointercancel', () => { activePointers = 0; down = null; });

function pick(e) {
  if (!state.root) return;
  if (measure.on) { measurePick(e); return; }
  const rect = canvas.getBoundingClientRect();
  pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObject(state.root, true);
  const hit = hits.find((h) => h.object.isMesh && h.object.userData.instance && isInstanceVisible(h.object.userData.instance) && clipInside(h.point));
  if (!hit) { if (!multiSel) clearSelection(); return; }
  const inst = hit.object.userData.instance;
  if (multiSel) {
    toggleInstances([inst]);
  } else if (state.selected.size === 1 && state.selected.has(inst)) {
    // Chạm lần nữa vào cùng chi tiết: chọn mọi vị trí cùng mã Part.
    selectInstances(partOf(inst).instances);
  } else {
    selectInstances([inst], e.shiftKey || e.ctrlKey || e.metaKey);
  }
  // Mở danh sách tới Part tương ứng
  state.expanded.add(inst.partKey);
  renderPartList();
  const row = partListEl.querySelector(`.inst-row[data-inst="${inst.instanceId}"]`) || partListEl.querySelector(`.part-row[data-key="${CSS.escape(inst.partKey)}"]`);
  row?.scrollIntoView({ block: 'nearest' });
}

// ---------- Đo khoảng cách giữa 2 điểm ----------
// Bật nút "Đo" rồi chạm 2 điểm trên model. Chạm gần đỉnh (góc tấm, mép lỗ…) thì tự bắt
// vào đỉnh (chấm xanh); không có đỉnh gần thì lấy điểm trên mặt (chấm vàng).
// Đơn vị: mm (file 3MF của SolidWorks lưu theo mm, GLB giữ nguyên số liệu).
const measure = { on: false, kind: 'pt', pts: [], faces: [], faceLine: null, faceText: '', group: new THREE.Group() };
measure.group.name = '__measure';
scene.add(measure.group);
const measureLineMat = new THREE.LineBasicMaterial({ color: 0xffe14d, depthTest: false, transparent: true });
const measureDotMat = new THREE.PointsMaterial({
  size: 12 * renderer.getPixelRatio(), sizeAttenuation: false, depthTest: false, transparent: true, vertexColors: true,
});
const measureLabel = $('measureLabel');
const measureInfo = $('measureInfo');
const _mv = new THREE.Vector3();
const mm = (v) => v.toFixed(1);
const _depthV = new THREE.Vector3();

function setMeasureMode(on) {
  measure.on = on;
  $('btnMeasure').classList.toggle('on', on);
  if (on) rebuildMeasure();
  else clearMeasure();
}

function clearMeasure() {
  measure.pts = [];
  measure.faces = [];
  measure.faceLine = null;
  rebuildMeasure();
}

// ---------- Đo mặt – mặt ----------
// Chạm 2 mặt phẳng. Song song (lệch < 0.5°): khoảng cách vuông góc giữa 2 mặt.
// Không song song: hiện góc giữa 2 mặt + khoảng cách vuông góc từ điểm chạm thứ 2 tới mặt 1.
const FACE_PARALLEL_DEG = 0.5;
const FACE_COLORS = [0x4dd2ff, 0xff9f4d];
const faceMats = FACE_COLORS.map((c) => new THREE.MeshBasicMaterial({
  color: c, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
}));

// Mặt phẳng tại điểm chạm: { p, n (pháp tuyến, hệ toạ độ thế giới), tris (toạ độ thế giới để tô màu) }
function facePickAt(sx, sy, rect) {
  pointer.set((sx / rect.width) * 2 - 1, -(sy / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObject(state.root, true)
    .find((h) => h.object.isMesh && h.object.userData.instance && isInstanceVisible(h.object.userData.instance) && h.face && clipInside(h.point));
  if (!hit) return null;
  const mesh = hit.object;
  const g = mesh.geometry;
  const pos = g.getAttribute('position');
  const idx = g.index;
  const triCount = idx ? idx.count / 3 : pos.count / 3;
  const vi = (k) => (idx ? idx.getX(k) : k);
  // Pháp tuyến hình học của tam giác vừa chạm (hệ toạ độ part)
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  a.fromBufferAttribute(pos, hit.face.a); b.fromBufferAttribute(pos, hit.face.b); c.fromBufferAttribute(pos, hit.face.c);
  const nL = new THREE.Triangle(a, b, c).getNormal(new THREE.Vector3());
  const dL = nL.dot(a);
  // Gom mọi tam giác cùng mặt phẳng trong part này (để tô màu cả mặt)
  const tris = [];
  const n2 = new THREE.Vector3();
  const tri = new THREE.Triangle();
  const tolD = 0.05; // mm
  for (let k = 0; k < triCount && tris.length < 60000 * 9; k++) {
    a.fromBufferAttribute(pos, vi(3 * k)); b.fromBufferAttribute(pos, vi(3 * k + 1)); c.fromBufferAttribute(pos, vi(3 * k + 2));
    tri.set(a, b, c).getNormal(n2);
    if (n2.dot(nL) < 0.9999) continue;
    if (Math.abs(nL.dot(a) - dL) > tolD) continue;
    for (const v of [a, b, c]) { const w = v.clone().applyMatrix4(mesh.matrixWorld); tris.push(w.x, w.y, w.z); }
  }
  const n = nL.clone().transformDirection(mesh.matrixWorld);
  return { p: hit.point.clone(), n, tris };
}

function faceMeasureCompute() {
  measure.faceLine = null;
  measure.faceText = '';
  if (measure.faces.length !== 2) return null;
  const [A, B] = measure.faces;
  const cos = Math.min(1, Math.abs(A.n.dot(B.n)));
  const ang = THREE.MathUtils.radToDeg(Math.acos(cos));
  const d = new THREE.Vector3().subVectors(B.p, A.p).dot(A.n); // từ mặt 1 tới điểm chạm 2, theo pháp tuyến mặt 1
  const foot = B.p.clone().addScaledVector(A.n, -d);         // chân vuông góc trên mặt 1
  measure.faceLine = [foot, B.p.clone()];
  const parallel = ang < FACE_PARALLEL_DEG;
  measure.faceText = `${mm(Math.abs(d))} mm`;
  return { parallel, ang, dist: Math.abs(d) };
}

function facePick(e) {
  const rect = canvas.getBoundingClientRect();
  if (measure.faces.length >= 2) measure.faces = [];
  const f = facePickAt(e.clientX - rect.left, e.clientY - rect.top, rect);
  if (!f) return;
  measure.faces.push(f);
  rebuildMeasure();
}

function setMeasureKind(kind) {
  if (measure.kind === kind) return;
  measure.kind = kind;
  clearMeasure();
}
measureInfo.addEventListener('click', (e) => {
  const b = e.target.closest('[data-mkind]');
  if (b) setMeasureKind(b.dataset.mkind);
});

// ---------- Snap khi đo: Đầu mút / Tâm / Giao điểm / Vuông góc ----------
// Lưới 3MF không có đường tròn thật: tâm lỗ được tính bằng cách lần theo vòng cạnh (đường cạnh
// sắc của lỗ) rồi khớp đường tròn. Tâm cung ケガキ lấy thẳng từ sketch (macro ghi dòng "C").
const SNAP_TYPES = {
  end: { color: 0x3ddc84, css: '#3ddc84' },
  center: { color: 0x4fc3f7, css: '#4fc3f7' },
  inter: { color: 0xff6ad5, css: '#ff6ad5' },
  perp: { color: 0xffa040, css: '#ffa040' },
  face: { color: 0xffe14d, css: '#ffe14d' },
};
const PERP_MAX_PX = 120; // chân vuông góc không được xa điểm chạm hơn mức này (px)

// Cấu trúc nối đỉnh của đường cạnh (tính 1 lần / hình học)
const edgeTopo = new WeakMap();
function topoOf(geom) {
  let t = edgeTopo.get(geom);
  if (t) return t;
  const pos = geom.getAttribute('position');
  const vk = new Array(pos.count);
  const adj = new Map();
  for (let i = 0; i < pos.count; i++) {
    vk[i] = `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`;
  }
  for (let s = 0; s < pos.count / 2; s++) {
    for (const e of [2 * s, 2 * s + 1]) {
      let l = adj.get(vk[e]);
      if (!l) { l = []; adj.set(vk[e], l); }
      l.push(s);
    }
  }
  t = { pos, vk, adj, centers: new Map() };
  edgeTopo.set(geom, t);
  return t;
}

// Khớp đường tròn qua các điểm (cùng mặt phẳng). Trả về tâm hoặc null nếu không phải đường tròn.
function fitCircle(P) {
  const n = P.length;
  if (n < 6) return null;
  const c = new THREE.Vector3();
  P.forEach((p) => c.add(p));
  c.divideScalar(n);
  const nrm = new THREE.Vector3();
  for (let i = 0; i < n; i++) { // pháp tuyến Newell
    const a = P[i];
    const b = P[(i + 1) % n];
    nrm.x += (a.y - b.y) * (a.z + b.z);
    nrm.y += (a.z - b.z) * (a.x + b.x);
    nrm.z += (a.x - b.x) * (a.y + b.y);
  }
  if (nrm.lengthSq() < 1e-12) return null;
  nrm.normalize();
  const u = new THREE.Vector3().subVectors(P[0], c);
  u.addScaledVector(nrm, -u.dot(nrm));
  if (u.lengthSq() < 1e-12) return null;
  u.normalize();
  const v = new THREE.Vector3().crossVectors(nrm, u);
  const xy = [];
  let size = 0;
  const d = new THREE.Vector3();
  for (const p of P) {
    d.subVectors(p, c);
    const x = d.dot(u);
    const y = d.dot(v);
    xy.push([x, y, d.dot(nrm)]);
    size = Math.max(size, Math.hypot(x, y));
  }
  if (xy.some((q) => Math.abs(q[2]) > 0.01 * size + 0.05)) return null; // không phẳng
  // Khớp bình phương tối thiểu: x² + y² + Dx + Ey + F = 0
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, sxz = 0, syz = 0, sz = 0;
  for (const [x, y] of xy) {
    const z = x * x + y * y;
    sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y; sxz += x * z; syz += y * z; sz += z;
  }
  const M = new THREE.Matrix3().set(sxx, sxy, sx, sxy, syy, sy, sx, sy, n);
  if (Math.abs(M.determinant()) < 1e-12) return null;
  const sol = new THREE.Vector3(-sxz, -syz, -sz).applyMatrix3(M.invert());
  const a = -sol.x / 2;
  const b = -sol.y / 2;
  const R2 = a * a + b * b - sol.z;
  if (!(R2 > 0)) return null;
  const R = Math.sqrt(R2);
  if (xy.some(([x, y]) => Math.abs(Math.hypot(x - a, y - b) - R) > 0.02 * R + 0.05)) return null;
  return c.clone().addScaledVector(u, a).addScaledVector(v, b);
}

// Tâm của vòng cạnh kín chứa đoạn cạnh "seg" (toạ độ cục bộ của mesh), hoặc null.
// Lỗ nhỏ chia ít cạnh thì các cạnh dọc thành lỗ cũng là "cạnh sắc" -> tại đỉnh có rẽ nhánh,
// chọn hướng đi thẳng nhất và nằm trong mặt phẳng vòng lỗ.
function loopCenter(geom, seg) {
  const t = topoOf(geom);
  if (t.centers.has(seg)) return t.centers.get(seg);
  const P = (i) => new THREE.Vector3().fromBufferAttribute(t.pos, i);
  const visited = new Set([seg]);
  const idx = [2 * seg];
  const startKey = t.vk[2 * seg];
  let cur = seg;
  let endIdx = 2 * seg + 1;
  let inDir = P(2 * seg + 1).sub(P(2 * seg)).normalize();
  let normal = null;
  let closed = false;
  for (let step = 0; step < 4000; step++) {
    const k = t.vk[endIdx];
    if (k === startKey) { closed = true; break; }
    idx.push(endIdx);
    const here = P(endIdx);
    let best = -1, bestDot = -2, bestFar = -1, bestDir = null;
    for (const nx of t.adj.get(k) || []) {
      if (nx === cur) continue;
      const far = t.vk[2 * nx] === k ? 2 * nx + 1 : 2 * nx;
      const out = P(far).sub(here);
      if (out.lengthSq() < 1e-12) continue;
      out.normalize();
      if (normal && Math.abs(out.dot(normal)) > 0.2) continue; // ra khỏi mặt phẳng vòng lỗ
      const dt = out.dot(inDir);
      if (dt > bestDot) { bestDot = dt; best = nx; bestFar = far; bestDir = out; }
    }
    if (best < 0 || bestDot < 0) break; // rẽ gấp (> 90°) -> không phải cung tròn
    if (visited.has(best)) break;
    if (!normal) {
      const nrm = new THREE.Vector3().crossVectors(inDir, bestDir);
      if (nrm.lengthSq() > 1e-6) normal = nrm.normalize();
    }
    visited.add(best);
    cur = best;
    inDir = bestDir;
    endIdx = bestFar;
  }
  const res = closed ? fitCircle(idx.map(P)) : null;
  for (const s2 of visited) t.centers.set(s2, res);
  return res;
}

// Điểm gần nhất giữa 2 đoạn thẳng 3D (dùng tìm giao điểm). Trả về điểm hoặc null.
function segIntersect(a, b, c, d) {
  const u = new THREE.Vector3().subVectors(b, a);
  const v = new THREE.Vector3().subVectors(d, c);
  const w = new THREE.Vector3().subVectors(a, c);
  const A = u.dot(u), B = u.dot(v), C = v.dot(v), D = u.dot(w), E = v.dot(w);
  const den = A * C - B * B;
  if (den < 1e-9 * A * C) return null; // song song
  const s = (B * E - C * D) / den;
  const t = (A * E - B * D) / den;
  const tol = 1e-4;
  if (s < -tol || s > 1 + tol || t < -tol || t > 1 + tol) return null;
  const p = a.clone().addScaledVector(u, s);
  const q = c.clone().addScaledVector(v, t);
  return p.distanceTo(q) <= 0.05 ? p.add(q).multiplyScalar(0.5) : null;
}

// Điểm đo tại vị trí màn hình (sx, sy). ref = điểm đo còn lại (để tính vuông góc), có thể null.
function measureSnapAt(sx, sy, rect, ref = null) {
  const scr = (w) => {
    _mv.copy(w).project(camera);
    return _mv.z > 1 ? null : [(_mv.x + 1) / 2 * rect.width, (1 - _mv.y) / 2 * rect.height];
  };
  const sdist = (w) => { const s = scr(w); return s ? Math.hypot(s[0] - sx, s[1] - sy) : Infinity; };
  const okHit = (h) => h.object.isMesh && h.object.userData.instance && isInstanceVisible(h.object.userData.instance) && clipInside(h.point);

  // Tia ở điểm chạm + 4 tia lệch quanh nó: lấy các mesh nằm gần điểm chạm (kể cả khi chạm vào giữa lỗ).
  const meshes = new Set();
  let hit = null;
  for (const [dx, dy] of [[0, 0], [SNAP_PX, 0], [-SNAP_PX, 0], [0, SNAP_PX], [0, -SNAP_PX]]) {
    pointer.set(((sx + dx) / rect.width) * 2 - 1, -((sy + dy) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const h = raycaster.intersectObject(state.root, true).find(okHit);
    if (!h) continue;
    meshes.add(h.object);
    if (dx === 0 && dy === 0) hit = h;
  }
  const viewDir = camera.getWorldDirection(new THREE.Vector3());
  const depth = (w) => _depthV.subVectors(w, camera.position).dot(viewDir);
  const maxDepth = hit ? depth(hit.point) * 1.002 + 1 : Infinity;
  const visible = (w) => depth(w) <= maxDepth; // không bắt điểm bị mặt khác che

  const cands = []; // { p, type, score }
  const add = (p, type, score) => { if (score < SNAP_PX) cands.push({ p, type, score }); };

  // 1) Các đoạn thẳng gần điểm chạm: ケガキ + đường cạnh của mesh gần đó
  const near = []; // { a, b, center?: () => Vector3|null }
  const pushIfNear = (a, b, center) => {
    const pa = scr(a);
    const pb = scr(b);
    if (!pa || !pb) return;
    const ex = pb[0] - pa[0], ey = pb[1] - pa[1];
    const L2 = ex * ex + ey * ey;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((sx - pa[0]) * ex + (sy - pa[1]) * ey) / L2)) : 0;
    const d = Math.hypot(pa[0] + ex * t - sx, pa[1] + ey * t - sy);
    if (d < SNAP_PX) near.push({ a, b, d, center });
  };
  for (const inst of state.index.instances) {
    const lines = inst.kegaki;
    if (!lines || !isInstanceVisible(inst)) continue;
    const k = lines.userData.keg;
    const pos = lines.geometry.getAttribute('position');
    lines.updateWorldMatrix(true, false);
    const mw = lines.matrixWorld;
    for (let s = 0; s < pos.count / 2; s++) {
      const a = new THREE.Vector3().fromBufferAttribute(pos, 2 * s).applyMatrix4(mw);
      const b = new THREE.Vector3().fromBufferAttribute(pos, 2 * s + 1).applyMatrix4(mw);
      const arc = k?.segArc?.[s] ?? -1;
      pushIfNear(a, b, arc >= 0 ? () => new THREE.Vector3().fromArray(k.arcs[arc].c).applyMatrix4(mw) : null);
    }
    // đầu mút ケガキ (cung tròn: chỉ 2 đầu cung, không lấy các điểm chia)
    if (k?.ends) {
      for (let i = 0; i < k.ends.length; i += 3) {
        const p = new THREE.Vector3(k.ends[i], k.ends[i + 1], k.ends[i + 2]).applyMatrix4(mw);
        if (visible(p)) add(p, 'end', sdist(p));
      }
    }
  }
  for (const mesh of meshes) {
    const eo = mesh.children.find((c) => c.name === '__edges');
    if (!eo) continue;
    const pos = eo.geometry.getAttribute('position');
    const mw = mesh.matrixWorld;
    for (let s = 0; s < pos.count / 2; s++) {
      const a = new THREE.Vector3().fromBufferAttribute(pos, 2 * s).applyMatrix4(mw);
      const b = new THREE.Vector3().fromBufferAttribute(pos, 2 * s + 1).applyMatrix4(mw);
      pushIfNear(a, b, () => { const c = loopCenter(eo.geometry, s); return c ? c.clone().applyMatrix4(mw) : null; });
    }
  }
  near.sort((x, y) => x.d - y.d);
  near.length = Math.min(near.length, 40);

  // 2) Tâm: chạm gần mép lỗ / cung -> tâm (được ưu tiên hơn các đỉnh nằm trên vòng lỗ)
  const centerDone = new Set();
  for (const ln of near) {
    if (!ln.center) continue;
    const c = ln.center();
    if (!c) continue;
    const key = `${c.x.toFixed(2)},${c.y.toFixed(2)},${c.z.toFixed(2)}`;
    if (centerDone.has(key)) continue;
    centerDone.add(key);
    add(c, 'center', Math.max(0, ln.d - 6));
  }
  // 3) Đỉnh của tam giác vừa chạm (góc tấm…)
  if (hit) {
    const pos = hit.object.geometry.getAttribute('position');
    for (const k of [hit.face.a, hit.face.b, hit.face.c]) {
      const w = new THREE.Vector3().fromBufferAttribute(pos, k).applyMatrix4(hit.object.matrixWorld);
      add(w, 'end', sdist(w) + 4);
    }
  }
  // 4) Giao điểm giữa các đoạn gần nhau
  for (let i = 0; i < near.length; i++) {
    for (let j = i + 1; j < near.length; j++) {
      const p = segIntersect(near[i].a, near[i].b, near[j].a, near[j].b);
      if (p && visible(p)) add(p, 'inter', sdist(p));
    }
  }
  if (cands.length) {
    cands.sort((x, y) => x.score - y.score);
    return { p: cands[0].p, type: cands[0].type };
  }
  // 5) Vuông góc: chân đường vuông góc từ điểm đo kia xuống đoạn đang chạm
  if (ref) {
    for (const ln of near) {
      const u = new THREE.Vector3().subVectors(ln.b, ln.a);
      const L2 = u.lengthSq();
      if (L2 < 1e-9) continue;
      const t = new THREE.Vector3().subVectors(ref, ln.a).dot(u) / L2;
      if (t < 0 || t > 1) continue;
      const f = ln.a.clone().addScaledVector(u, t);
      if (f.distanceTo(ref) < 0.01) continue;
      if (sdist(f) <= PERP_MAX_PX) return { p: f, type: 'perp' };
    }
  }
  if (!hit) return null;
  return { p: hit.point.clone(), type: 'face' };
}

function measurePick(e) {
  if (measure.kind === 'face') { facePick(e); return; }
  const rect = canvas.getBoundingClientRect();
  if (measure.pts.length >= 2) measure.pts = []; // chạm tiếp sau khi đo xong -> bắt đầu lần đo mới
  const ref = measure.pts.length === 1 ? measure.pts[0].p : null;
  const pt = measureSnapAt(e.clientX - rect.left, e.clientY - rect.top, rect, ref);
  if (!pt) return;
  measure.pts.push(pt);
  rebuildMeasure();
}

// Kéo điểm đo: chạm giữ vào chấm đo rồi kéo; trong lúc kéo model không xoay.
// Bắt sự kiện ở pha "capture" của viewport để chặn trước OrbitControls và lệnh chạm chọn.
const DRAG_HIT_PX = 28;
const drag = { idx: -1, id: null, last: null, queued: false };
function measureDotAt(sx, sy, rect) {
  let idx = -1;
  let bestD = DRAG_HIT_PX;
  measure.pts.forEach((pt, i) => {
    _mv.copy(pt.p).project(camera);
    if (_mv.z > 1) return;
    const d = Math.hypot((_mv.x + 1) / 2 * rect.width - sx, (1 - _mv.y) / 2 * rect.height - sy);
    if (d < bestD) { bestD = d; idx = i; }
  });
  return idx;
}
viewport.addEventListener('pointerdown', (e) => {
  if (drag.idx >= 0) { e.stopPropagation(); return; } // đang kéo: bỏ qua ngón tay khác
  if (!measure.on || !measure.pts.length || e.target !== canvas) return;
  const rect = canvas.getBoundingClientRect();
  const idx = measureDotAt(e.clientX - rect.left, e.clientY - rect.top, rect);
  if (idx < 0) return;
  e.stopPropagation();
  e.preventDefault();
  drag.idx = idx;
  drag.id = e.pointerId;
  canvas.setPointerCapture(e.pointerId);
}, { capture: true });
viewport.addEventListener('pointermove', (e) => {
  if (drag.idx < 0) return;
  e.stopPropagation();
  if (e.pointerId !== drag.id) return;
  drag.last = { x: e.clientX, y: e.clientY };
  if (drag.queued) return;
  drag.queued = true;
  requestAnimationFrame(() => { // tối đa 1 lần dò / khung hình (model lớn dò chậm)
    drag.queued = false;
    if (drag.idx < 0 || !drag.last) return;
    const rect = canvas.getBoundingClientRect();
    const other = measure.pts[1 - drag.idx];
    const pt = measureSnapAt(drag.last.x - rect.left, drag.last.y - rect.top, rect, other ? other.p : null);
    if (pt) {
      measure.pts[drag.idx] = pt;
      rebuildMeasure();
    }
  });
}, { capture: true });
function endDrag(e) {
  if (drag.idx < 0) return;
  e.stopPropagation();
  if (e.pointerId !== drag.id) return;
  drag.idx = -1;
  drag.id = null;
  drag.last = null;
}
viewport.addEventListener('pointerup', endDrag, { capture: true });
viewport.addEventListener('pointercancel', endDrag, { capture: true });


// ---------- 断面表示 (hộp cắt) ----------
// Bật nút 断面: quanh model hiện 1 hộp; kéo 6 tay nắm (chấm màu ở giữa mỗi mặt hộp) để thu hẹp
// vùng hiển thị. Phần nằm ngoài hộp bị cắt bỏ (không chạm chọn / đo được). Hộp theo trục X/Y/Z
// của assembly. Tắt nút = hiện lại toàn bộ.
const CLIP_HANDLE_PX = 11;     // bán kính tay nắm (px)
const CLIP_HIT_PX = 30;        // chạm trong phạm vi này là cầm tay nắm
const CLIP_AXES = [0, 0, 1, 1, 2, 2];          // trục của 6 mặt: -X +X -Y +Y -Z +Z
const CLIP_SIGN = [-1, 1, -1, 1, -1, 1];
const CLIP_COLORS = [0xff5a5a, 0xff5a5a, 0x5adc5a, 0x5adc5a, 0x5a9bff, 0x5a9bff];
const clip = {
  on: false,
  box: new THREE.Box3(),
  planes: [0, 1, 2, 3, 4, 5].map(() => new THREE.Plane()),
  group: new THREE.Group(),
  handles: [],
  lines: null,
  drag: { idx: -1, id: null, s0: 0, v0: 0 },
  lastIdx: -1,   // mặt hộp vừa kéo gần nhất (dùng cho nút nhìn thẳng góc)
};
clip.group.name = '__clip';
clip.group.visible = false;
scene.add(clip.group);
{
  const sg = new THREE.SphereGeometry(1, 20, 14);
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: CLIP_COLORS[i], depthTest: false, transparent: true, opacity: 0.95 }));
    m.renderOrder = 1002;
    m.frustumCulled = false;
    clip.handles.push(m);
    clip.group.add(m);
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(new Array(24 * 3).fill(0), 3));
  clip.lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xffe14d, depthTest: false, transparent: true, opacity: 0.8 }));
  clip.lines.renderOrder = 1001;
  clip.lines.frustumCulled = false;
  clip.group.add(clip.lines);
}
const _cv = new THREE.Vector3();

// ---- Tô mặt cắt màu xanh (solid) ----
// Cách làm: từ giao tuyến tam giác × mặt cắt, nối thành các vòng kín cho từng chi tiết, rồi tam giác hoá
// (vòng nằm trong vòng khác = lỗ). Tính bằng CPU nên chạy giống nhau trên PC và iPad.
// Vòng không kín (mô hình hở) thì bỏ qua, chỉ còn viền đỏ.
const capScene = new THREE.Scene();
const capMat = new THREE.MeshBasicMaterial({ color: 0x0000ff, side: THREE.DoubleSide });
const capMeshes = [];
for (let i = 0; i < 6; i++) {
  const m = new THREE.Mesh(new THREE.BufferGeometry(), capMat);
  m.frustumCulled = false;
  m.visible = false;
  capMeshes.push(m);
  capScene.add(m);
}
let capsReady = false;
clip.modelBox = new THREE.Box3();

// Mặt hộp nào đang thực sự cắt qua model thì mới tô (đỡ tốn công vẽ).
function capActive(i) {
  const ax = CLIP_AXES[i];
  const v = boxVal(i);
  return v > clip.modelBox.min.getComponent(ax) && v < clip.modelBox.max.getComponent(ax);
}

function renderClipCaps() {
  if (!state.root || !capsReady) return;
  for (let i = 0; i < 6; i++) {
    if (!capActive(i)) continue;
    renderer.clippingPlanes = clip.planes.filter((_, j) => j !== i);
    capMeshes.forEach((m, j) => { m.visible = j === i; });
    renderer.render(capScene, camera);
  }
}

// nối các đoạn 2D thành vòng kín, tam giác hoá (chẵn-lẻ: vòng nằm trong vòng khác là lỗ)
function capTriangles(segs, q, out, to3) {
  const key = (p) => Math.round(p.x / q) + ',' + Math.round(p.y / q);
  const adj = new Map();
  const ks = segs.map(([a, b]) => [key(a), key(b)]);
  ks.forEach(([ka, kb], s) => {
    if (ka === kb) return;
    (adj.get(ka) || adj.set(ka, []).get(ka)).push(s);
    (adj.get(kb) || adj.set(kb, []).get(kb)).push(s);
  });
  const used = new Uint8Array(segs.length);
  const loops = [];
  for (let s0 = 0; s0 < segs.length; s0++) {
    if (used[s0] || ks[s0][0] === ks[s0][1]) continue;
    used[s0] = 1;
    const pts = [segs[s0][0], segs[s0][1]];
    const kStart = ks[s0][0];
    let kCur = ks[s0][1], closed = false;
    for (let guard = 0; guard < segs.length; guard++) {
      if (kCur === kStart) { closed = true; break; }
      const nx = (adj.get(kCur) || []).find((s) => !used[s]);
      if (nx === undefined) break;
      used[nx] = 1;
      const fwd = ks[nx][0] === kCur;
      pts.push(fwd ? segs[nx][1] : segs[nx][0]);
      kCur = fwd ? ks[nx][1] : ks[nx][0];
    }
    if (closed) { pts.pop(); if (pts.length >= 3) loops.push(pts); }
  }
  if (!loops.length) return;
  const inside = (p, poly) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  const area = loops.map((l) => Math.abs(THREE.ShapeUtils.area(l)));
  const depth = loops.map((l, i) => loops.reduce((n, o, j) => n + (j !== i && area[j] > area[i] && inside(l[0], o) ? 1 : 0), 0));
  loops.forEach((outer, i) => {
    if (depth[i] % 2) return;
    const holes = [];
    loops.forEach((h, j) => {
      if (depth[j] === depth[i] + 1 && area[j] < area[i] && inside(h[0], outer)) holes.push(h);
    });
    const all = outer.concat(...holes);
    for (const f of THREE.ShapeUtils.triangulateShape(outer.slice(), holes.map((h) => h.slice()))) {
      for (const k of f) to3(all[k], out);
    }
  });
}

// ---- Viền đỏ quanh tiết diện cắt ----
// Tính giao tuyến giữa các tam giác và mặt cắt (CPU). Trong lúc kéo tay nắm thì ẩn, thả tay ra mới tính
// (model lớn tính mất một chút).
// nét dày (đơn vị: pixel màn hình). Màu đỏ / đen đổi bằng nút trong bảng 断面, nhớ lựa chọn.
const OUTLINE_PX = 1;
const OUTLINE_COLORS = { red: 0xff0000, black: 0x000000 };
let outlineColor = localStorage.getItem('fw.outlineColor') === 'black' ? 'black' : 'red';
const outlineMat = new LineMaterial({ color: OUTLINE_COLORS[outlineColor], linewidth: OUTLINE_PX, depthFunc: THREE.LessEqualDepth });
const clipOutline = new LineSegments2(new LineSegmentsGeometry(), outlineMat);
clipOutline.frustumCulled = false;
clipOutline.renderOrder = 1000;
clip.group.add(clipOutline);
let outlineTimer = 0;

function segInBox(a, b, box, e) {
  // cắt đoạn ab theo hộp (Liang–Barsky); trả về [p, q] hoặc null
  let t0 = 0, t1 = 1;
  for (let k = 0; k < 3; k++) {
    const p0 = a.getComponent(k), d = b.getComponent(k) - p0;
    const lo = box.min.getComponent(k) - e, hi = box.max.getComponent(k) + e;
    if (Math.abs(d) < 1e-12) { if (p0 < lo || p0 > hi) return null; continue; }
    let ta = (lo - p0) / d, tb = (hi - p0) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    if (t0 > t1) return null;
  }
  return [a.clone().lerp(b, t0), a.clone().lerp(b, t1)];
}

function rebuildClipOutline() {
  const out = [];
  if (clip.on && state.root) {
    const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
    const wb = new THREE.Box3();
    const tol = Math.max(clip.box.getSize(new THREE.Vector3()).length() * 1e-5, 1e-3);
    for (let i = 0; i < 6; i++) {
      capMeshes[i].geometry.dispose();
      capMeshes[i].geometry = new THREE.BufferGeometry();
      if (!capActive(i)) continue;
      const ax = CLIP_AXES[i], v = boxVal(i);
      const ua = (ax + 1) % 3, wa = (ax + 2) % 3;
      const capPos = [];
      const to3 = (p2, arr) => { _cv.set(0, 0, 0).setComponent(ax, v).setComponent(ua, p2.x).setComponent(wa, p2.y); arr.push(_cv.x, _cv.y, _cv.z); };
      for (const inst of state.index.instances) {
        if (!isInstanceVisible(inst)) continue;
        for (const mesh of inst.meshes) {
          const g = mesh.geometry;
          if (!g.boundingBox) g.computeBoundingBox();
          wb.copy(g.boundingBox).applyMatrix4(mesh.matrixWorld);
          if (wb.min.getComponent(ax) > v || wb.max.getComponent(ax) < v || !wb.intersectsBox(clip.box)) continue;
          const pos = g.getAttribute('position');
          const idx = g.index;
          const n = idx ? idx.count : pos.count;
          const mw = mesh.matrixWorld;
          const vi = (k) => (idx ? idx.getX(k) : k);
          const segs2 = [];
          for (let k = 0; k < n; k += 3) {
            va.fromBufferAttribute(pos, vi(k)).applyMatrix4(mw);
            vb.fromBufferAttribute(pos, vi(k + 1)).applyMatrix4(mw);
            vc.fromBufferAttribute(pos, vi(k + 2)).applyMatrix4(mw);
            const da = va.getComponent(ax) - v, db = vb.getComponent(ax) - v, dc = vc.getComponent(ax) - v;
            if ((da > 0 && db > 0 && dc > 0) || (da < 0 && db < 0 && dc < 0)) continue;
            const pts = [];
            const edge = (p, q, dp, dq) => {
              if ((dp > 0) === (dq > 0) || dp === dq) return;
              // luôn nội suy từ cùng một đầu để 2 tam giác chung cạnh cho ra đúng 1 điểm
              if (dp > 0) { [p, q] = [q, p]; [dp, dq] = [dq, dp]; }
              pts.push(p.clone().lerp(q, dp / (dp - dq)));
            };
            edge(va, vb, da, db); edge(vb, vc, db, dc); edge(vc, va, dc, da);
            if (pts.length < 2) continue;
            segs2.push([new THREE.Vector2(pts[0].getComponent(ua), pts[0].getComponent(wa)),
              new THREE.Vector2(pts[1].getComponent(ua), pts[1].getComponent(wa))]);
            const s = segInBox(pts[0], pts[1], clip.box, tol);
            if (!s) continue;
            out.push(s[0].x, s[0].y, s[0].z, s[1].x, s[1].y, s[1].z);
          }
          if (segs2.length >= 3) capTriangles(segs2, 0.01, capPos, to3);
        }
      }
      const cg = new THREE.BufferGeometry();
      cg.setAttribute('position', new THREE.Float32BufferAttribute(capPos, 3));
      capMeshes[i].geometry = cg;
    }
  }
  capsReady = true;
  clipOutline.geometry.dispose();
  const g = new LineSegmentsGeometry();
  if (out.length) g.setPositions(out);
  clipOutline.geometry = g;
  clipOutline.visible = out.length > 0;
  requestRender();
}
function scheduleClipOutline() {
  clipOutline.visible = false;
  capsReady = false;
  clearTimeout(outlineTimer);
  if (clip.drag.idx >= 0) return; // đang kéo: thả tay mới tính
  outlineTimer = setTimeout(rebuildClipOutline, 60);
}

// ---- Nhìn thẳng góc vào mặt cắt (giống 平面に垂直に表示 của SW) ----
// mặt hộp đang hướng về màn hình nhiều nhất (có thể không phải mặt bị cắt)
function faceTowardScreen() {
  const v = camera.position.clone().sub(controls.target).normalize();
  let best = 0, bd = -Infinity;
  for (let i = 0; i < 6; i++) {
    const d = v.getComponent(CLIP_AXES[i]) * CLIP_SIGN[i];
    if (d > bd) { bd = d; best = i; }
  }
  return best;
}
function viewNormalToFace(i) {
  if (i < 0) return;
  const ax = CLIP_AXES[i];
  const keep = clip.box.clone();
  if (!keep.intersectsBox(clip.modelBox)) return;
  keep.intersect(clip.modelBox);
  const center = keep.getCenter(new THREE.Vector3());
  center.setComponent(ax, boxVal(i));
  // nhìn từ phía đã bị cắt bỏ vào phần còn lại
  const dir = new THREE.Vector3().setComponent(ax, CLIP_SIGN[i]);
  // bấm lần 2 khi đang nhìn đúng mặt đó thì xoay 180° nhìn từ phía ngược lại (giống SW)
  const cur = camera.position.clone().sub(controls.target).normalize();
  if (cur.dot(dir) > 0.999 && controls.target.distanceTo(center) < 1e-3 * Math.max(lastSceneRadius, 1)) dir.negate();
  if (ax === 1) dir.z += 1e-4; // tránh nhìn đúng trục "lên" của camera
  dir.normalize();
  const size = keep.getSize(new THREE.Vector3());
  const u = (ax + 1) % 3, w = (ax + 2) % 3;
  const radius = Math.max(size.getComponent(u), size.getComponent(w), 1) / 2;
  const dist = Math.max(lastSceneRadius * 3, radius * 4);
  orthoHalfH = radius * 1.15 / Math.min(1, viewAspect);
  orthoCam.zoom = 1;
  orthoCam.far = lastSceneRadius * 50 + dist;
  camera.position.copy(center).addScaledVector(dir, dist);
  updateOrthoFrustum();
  controls.target.copy(center);
  controls.update();
  requestRender();
}

const clipInfo = $('clipInfo');
function updateClipInfo() {
  if (!clip.on) { clipInfo.hidden = true; return; }
  clipInfo.innerHTML = `<div>${t('clipHint')}</div>`
    + `<button id="btnClipNormal">${t('clipNormal')}</button>`
    + `<button id="btnClipReset">${t('clipReset')}</button>`
    + `<button id="btnClipLine">${t('clipLine')}: ${t(outlineColor === 'red' ? 'colRed' : 'colBlack')}</button>`;
  clipInfo.hidden = false;
}
clipInfo.addEventListener('click', (e) => {
  if (e.target.id === 'btnClipNormal') viewNormalToFace(faceTowardScreen());
  if (e.target.id === 'btnClipLine') {
    outlineColor = outlineColor === 'red' ? 'black' : 'red';
    localStorage.setItem('fw.outlineColor', outlineColor);
    outlineMat.color.setHex(OUTLINE_COLORS[outlineColor]);
    updateClipInfo();
    requestRender();
  }
  if (e.target.id === 'btnClipReset') { clip.lastIdx = -1; clipResetBox(); updateClipInfo(); }
});

function clipInside(p) {
  if (!clip.on) return true;
  const b = clip.box;
  const e = 1e-3;
  return p.x >= b.min.x - e && p.x <= b.max.x + e && p.y >= b.min.y - e && p.y <= b.max.y + e && p.z >= b.min.z - e && p.z <= b.max.z + e;
}
const boxVal = (i) => (CLIP_SIGN[i] < 0 ? clip.box.min : clip.box.max).getComponent(CLIP_AXES[i]);

function clipSync() {
  const b = clip.box;
  // mặt phẳng giữ lại phía bên trong hộp
  clip.planes[0].set(new THREE.Vector3(1, 0, 0), -b.min.x);
  clip.planes[1].set(new THREE.Vector3(-1, 0, 0), b.max.x);
  clip.planes[2].set(new THREE.Vector3(0, 1, 0), -b.min.y);
  clip.planes[3].set(new THREE.Vector3(0, -1, 0), b.max.y);
  clip.planes[4].set(new THREE.Vector3(0, 0, 1), -b.min.z);
  clip.planes[5].set(new THREE.Vector3(0, 0, -1), b.max.z);
  const c = b.getCenter(new THREE.Vector3());
  for (let i = 0; i < 6; i++) {
    const h = clip.handles[i].position.copy(c);
    h.setComponent(CLIP_AXES[i], boxVal(i));
  }
  const { min: a, max: z } = b;
  const P = [[a.x, a.y, a.z], [z.x, a.y, a.z], [z.x, z.y, a.z], [a.x, z.y, a.z], [a.x, a.y, z.z], [z.x, a.y, z.z], [z.x, z.y, z.z], [a.x, z.y, z.z]];
  const E = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];
  const pos = clip.lines.geometry.getAttribute('position');
  E.forEach((k, j) => pos.setXYZ(j, P[k][0], P[k][1], P[k][2]));
  pos.needsUpdate = true;
  scheduleClipOutline();
  requestRender();
}

// tay nắm luôn cùng cỡ trên màn hình
function updateClipHandles() {
  const h = viewport.clientHeight || 1;
  let worldPerPx;
  if (camera.isOrthographicCamera) worldPerPx = (camera.top - camera.bottom) / camera.zoom / h;
  else worldPerPx = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * camera.position.distanceTo(controls.target) / h;
  for (const m of clip.handles) m.scale.setScalar(CLIP_HANDLE_PX * worldPerPx);
}

function clipResetBox() {
  if (!state.index) return;
  const b = visibleBox(state.index.instances);
  if (b.isEmpty()) return;
  clip.modelBox.copy(b);
  const pad = Math.max(b.getSize(_cv).length() * 0.01, 1);
  clip.box.copy(b).expandByScalar(pad);
  clipSync();
}
function clipEnsureBox() {
  const b = visibleBox(state.index.instances);
  clip.modelBox.copy(b);
  if (b.isEmpty() || !b.intersectsBox(clip.box)) clipResetBox();
  else clipSync();
}

function setClipMode(on) {
  if (on && !state.index) return;
  clip.on = on;
  $('btnClip').classList.toggle('on', on);
  clip.group.visible = on;
  if (on) { clip.lastIdx = -1; clipResetBox(); }
  updateClipInfo();
  renderer.clippingPlanes = [];
  requestRender();
}

function clipHandleAt(sx, sy, rect) {
  let idx = -1;
  let best = CLIP_HIT_PX;
  clip.handles.forEach((m, i) => {
    _cv.copy(m.position).project(camera);
    if (_cv.z > 1) return;
    const d = Math.hypot((_cv.x + 1) / 2 * rect.width - sx, (1 - _cv.y) / 2 * rect.height - sy);
    if (d < best) { best = d; idx = i; }
  });
  return idx;
}

// Vị trí dọc theo trục (toạ độ thế giới) gần tia chạm nhất -> kéo tay nắm theo đúng trục của nó.
function clipAxisParam(i, sx, sy, rect) {
  pointer.set((sx / rect.width) * 2 - 1, -(sy / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const o = raycaster.ray.origin, d = raycaster.ray.direction;
  const p0 = clip.handles[i].position;
  const a = new THREE.Vector3().setComponent(CLIP_AXES[i], 1);
  const w0 = new THREE.Vector3().subVectors(p0, o);
  const b = a.dot(d);
  const den = 1 - b * b;
  if (den < 1e-6) return null; // trục đang hướng thẳng vào màn hình
  const s = (b * d.dot(w0) - a.dot(w0)) / den;
  return p0.getComponent(CLIP_AXES[i]) + s;
}

viewport.addEventListener('pointerdown', (e) => {
  if (clip.drag.idx >= 0) { e.stopPropagation(); return; }
  if (!clip.on || drag.idx >= 0 || e.target !== canvas) return;
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  const idx = clipHandleAt(sx, sy, rect);
  if (idx < 0) return;
  const s0 = clipAxisParam(idx, sx, sy, rect);
  if (s0 == null) return;
  e.stopPropagation();
  e.preventDefault();
  clip.drag = { idx, id: e.pointerId, s0, v0: boxVal(idx) };
  clip.lastIdx = idx;
  clipOutline.visible = false;
  clip.handles[idx].material.opacity = 1;
  canvas.setPointerCapture(e.pointerId);
}, { capture: true });
viewport.addEventListener('pointermove', (e) => {
  const dg = clip.drag;
  if (dg.idx < 0) return;
  e.stopPropagation();
  if (e.pointerId !== dg.id) return;
  const rect = canvas.getBoundingClientRect();
  const s = clipAxisParam(dg.idx, e.clientX - rect.left, e.clientY - rect.top, rect);
  if (s == null) return;
  const ax = CLIP_AXES[dg.idx];
  const size = clip.box.getSize(_cv);
  const minGap = Math.max(size.length() * 0.002, 1); // không cho 2 mặt đối diện chạm nhau
  let v = dg.v0 + (s - dg.s0);
  if (CLIP_SIGN[dg.idx] < 0) {
    v = Math.min(v, clip.box.max.getComponent(ax) - minGap);
    clip.box.min.setComponent(ax, v);
  } else {
    v = Math.max(v, clip.box.min.getComponent(ax) + minGap);
    clip.box.max.setComponent(ax, v);
  }
  // giữ nguyên điểm bắt đầu theo vị trí mới của tay nắm
  dg.s0 = s; dg.v0 = v;
  clipSync();
}, { capture: true });
function endClipDrag(e) {
  if (clip.drag.idx < 0) return;
  e.stopPropagation();
  if (e.pointerId !== clip.drag.id) return;
  clip.drag = { idx: -1, id: null, s0: 0, v0: 0 };
  updateClipInfo();
  scheduleClipOutline();
  requestRender();
}
viewport.addEventListener('pointerup', endClipDrag, { capture: true });
viewport.addEventListener('pointercancel', endClipDrag, { capture: true });

function rebuildMeasure() {
  for (const c of [...measure.group.children]) {
    c.geometry.dispose();
    measure.group.remove(c);
  }
  const pts = measure.pts;
  const fres = faceMeasureCompute();
  measure.faces.forEach((f, i) => {
    if (!f.tris.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(f.tris, 3));
    const m = new THREE.Mesh(g, faceMats[i]);
    m.renderOrder = 999;
    m.frustumCulled = false;
    measure.group.add(m);
  });
  if (measure.faceLine) {
    const g = new THREE.BufferGeometry().setFromPoints(measure.faceLine);
    const cols = [];
    for (const x of [0, 1]) { const c = new THREE.Color(FACE_COLORS[x]); cols.push(c.r, c.g, c.b); }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const dots = new THREE.Points(g, measureDotMat);
    dots.renderOrder = 1001;
    dots.frustumCulled = false;
    measure.group.add(dots);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(measure.faceLine), measureLineMat);
    line.renderOrder = 1000;
    line.frustumCulled = false;
    measure.group.add(line);
  }
  if (pts.length) {
    const g = new THREE.BufferGeometry().setFromPoints(pts.map((x) => x.p));
    const cols = [];
    for (const x of pts) {
      const c = new THREE.Color(SNAP_TYPES[x.type]?.color ?? 0xffe14d);
      cols.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const dots = new THREE.Points(g, measureDotMat);
    dots.renderOrder = 1001;
    dots.frustumCulled = false;
    measure.group.add(dots);
    if (pts.length === 2) {
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([pts[0].p, pts[1].p]), measureLineMat);
      line.renderOrder = 1000;
      line.frustumCulled = false;
      measure.group.add(line);
    }
  }
  // Ô thông tin đo
  if (!measure.on) {
    measureInfo.hidden = true;
  } else {
    let html;
    const modeBar = `<div class="mkind">`
      + `<button data-mkind="pt" class="${measure.kind === 'pt' ? 'on' : ''}">${t('mkindPt')}</button>`
      + `<button data-mkind="face" class="${measure.kind === 'face' ? 'on' : ''}">${t('mkindFace')}</button></div>`;
    const tag = (x) => `<span style="color:${SNAP_TYPES[x.type]?.css}">●</span> ${SNAP_TYPES[x.type] ? t('snap_' + x.type) : ''}`;
    if (measure.kind === 'face') {
      const fl = measure.faces.length;
      if (fl === 0) html = t('faceMeasure1');
      else if (fl === 1) html = t('faceMeasure2');
      else if (fres.parallel) {
        html = `<div class="muted">${t('faceParallel')}</div><div><span class="big">${mm(fres.dist)}</span>mm</div>`
          + `<div class="muted">${t('faceHint')}</div>`;
      } else {
        html = `<div class="muted">${t('faceNotParallel', fres.ang.toFixed(1))}</div>`
          + `<div><span class="big">${mm(fres.dist)}</span>mm</div>`
          + `<div class="muted">${t('faceDistToPlane')}</div>`
          + `<div class="muted">${t('faceHint')}</div>`;
      }
    } else if (pts.length === 0) html = t('measure1');
    else if (pts.length === 1) html = `${t('measure2')}<div class="muted">${t('point1')}: ${tag(pts[0])}</div>`;
    else {
      const a = pts[0].p;
      const b = pts[1].p;
      html = `<div><span class="big">${mm(a.distanceTo(b))}</span>mm</div>`
        + `<div>ΔX ${mm(Math.abs(b.x - a.x))} · ΔY ${mm(Math.abs(b.y - a.y))} · ΔZ ${mm(Math.abs(b.z - a.z))}</div>`
        + `<div class="muted">${tag(pts[0])} → ${tag(pts[1])}</div>`
        + `<div class="muted">${t('measureHint')}</div>`;
    }
    measureInfo.innerHTML = modeBar + html;
    measureInfo.hidden = false;
  }
  requestRender();
}

// Nhãn khoảng cách đi theo trung điểm đoạn đo (gọi sau mỗi lần vẽ).
function updateMeasureLabel() {
  let a, b, text;
  if (measure.kind === 'face' && measure.faceLine) {
    [a, b] = measure.faceLine;
    text = measure.faceText;
  } else if (measure.kind === 'pt' && measure.pts.length === 2) {
    a = measure.pts[0].p;
    b = measure.pts[1].p;
    text = `${mm(a.distanceTo(b))} mm`;
  } else { measureLabel.hidden = true; return; }
  _mv.copy(a).add(b).multiplyScalar(0.5).project(camera);
  if (_mv.z > 1) { measureLabel.hidden = true; return; }
  measureLabel.style.left = `${(_mv.x + 1) / 2 * canvas.clientWidth}px`;
  measureLabel.style.top = `${(1 - _mv.y) / 2 * canvas.clientHeight}px`;
  measureLabel.textContent = text;
  measureLabel.hidden = false;
}

// ---------- Đường ケガキ (sketch vẽ tay trong part) ----------
// Macro SW xuất "<Assembly>.kegaki.txt" (cp932): đường xây dựng trong các sketch đang hiện của
// từng part, toạ độ theo hệ toạ độ PART (mm). Viewer gắn vào MỌI vị trí lắp của part đó, nên
// ẩn / "Chỉ xem" part thì ケガキ ẩn / hiện theo. Không gộp vào GLB (file nhỏ, tải riêng).
// Nét ケガキ giống đường tâm (中心線) của SW: một chấm gạch (一点鎖線) màu trắng, độ dài nét tính
// theo pixel màn hình (phóng to / thu nhỏ vẫn giữ nhịp nét). Thuộc tính "lineDist" = chiều dài
// tích luỹ (mm) dọc theo đường, cung tròn tính liên tục qua các đoạn chia.
const DPR = Math.min(window.devicePixelRatio || 1, 2);
const kegakiMat = new THREE.ShaderMaterial({
  uniforms: {
    color: { value: new THREE.Color(0xffffff) },
    resY: { value: 1000 },
    dash: { value: 16 * DPR }, gap: { value: 4 * DPR }, dot: { value: 2 * DPR },
  },
  clipping: true,
  vertexShader: `
    #include <clipping_planes_pars_vertex>
    attribute float lineDist;
    uniform float resY;
    varying float vDistPx;
    void main() {
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      // chieu song song: projectionMatrix[3][3] = 1 -> so pixel / mm khong phu thuoc khoang cach
      float w = projectionMatrix[3][3] > 0.5 ? 1.0 : max(-mvPosition.z, 1e-3);
      float pxPerUnit = projectionMatrix[1][1] * 0.5 * resY / w;
      vDistPx = lineDist * pxPerUnit;
      gl_Position = projectionMatrix * mvPosition;
      #include <clipping_planes_vertex>
    }`,
  fragmentShader: `
    #include <clipping_planes_pars_fragment>
    uniform vec3 color;
    uniform float dash, gap, dot;
    varying float vDistPx;
    void main() {
      #include <clipping_planes_fragment>
      float period = dash + gap + dot + gap;
      float t = mod(vDistPx, period);
      if ((t > dash && t < dash + gap) || t > dash + gap + dot) discard;
      gl_FragColor = vec4(color, 1.0);
    }`,
});
// Điểm đầu mút sketch (chấm trắng như SW)
const kegakiDotMat = new THREE.PointsMaterial({
  color: 0xffffff, size: 5 * DPR, sizeAttenuation: false, alphaTest: 0.5,
  map: (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.beginPath();
    x.arc(16, 16, 15, 0, Math.PI * 2);
    x.fill();
    return new THREE.CanvasTexture(c);
  })(),
});
let kegakiToken = 0;

function parseKegaki(text) {
  // "file|cauhinh" -> { pos: number[], box, arcs: [{c:[x,y,z]}], segArc: number[], ends: number[] }
  const parts = new Map();
  let cur = null;
  let arc = -1;
  let arcFirst = -1;
  for (const raw of text.split(/\r?\n/)) {
    const nums = () => raw.slice(1).trim().split(/\s+/).map(Number);
    if (raw.startsWith('P\t')) {
      const f = raw.split('\t');
      const box = (f[3] || '').trim().split(/\s+/).map(Number);
      cur = { pos: [], box: box.length === 6 && box.every(Number.isFinite) ? box : null, arcs: [], segArc: [], ends: [], dist: [] };
      parts.set(`${f[1]}|${f[2] ?? ''}`, cur);
      arc = -1;
    } else if (!cur) {
      continue;
    } else if (raw.startsWith('L')) {
      const v = nums();
      if (v.length !== 6 || !v.every(Number.isFinite)) continue;
      cur.pos.push(...v);
      const len = Math.hypot(v[3] - v[0], v[4] - v[1], v[5] - v[2]);
      const n = cur.segArc.length;
      const d0 = arc >= 0 && n > arcFirst ? cur.dist[cur.dist.length - 1] : 0; // nối tiếp trong cung
      cur.dist.push(d0, d0 + len);
      cur.segArc.push(arc);
      if (arc < 0) cur.ends.push(...v);
    } else if (raw.startsWith('C')) { // bắt đầu cung tròn: tâm
      const v = nums();
      if (v.length === 3 && v.every(Number.isFinite)) {
        cur.arcs.push({ c: v });
        arc = cur.arcs.length - 1;
        arcFirst = cur.segArc.length;
      }
    } else if (raw.startsWith('E') && arc >= 0) { // hết cung: 2 đầu cung là đầu mút
      const n = cur.segArc.length;
      if (n > arcFirst) {
        cur.ends.push(...cur.pos.slice(arcFirst * 6, arcFirst * 6 + 3));
        cur.ends.push(...cur.pos.slice((n - 1) * 6 + 3, n * 6));
      }
      arc = -1;
    } else if (raw.startsWith('S')) {
      arc = -1;
    } else if (raw.startsWith('K\t')) { // màu (appearance) SW: r g b trong_suốt (0..1)
      const v = raw.split('\t')[1].trim().split(/\s+/).map(Number);
      if (v.length >= 3 && v.every(Number.isFinite)) cur.color = { rgb: v.slice(0, 3), transparency: v[3] || 0 };
    } else if (raw.startsWith('B\t')) { // màu theo body: r g b t <TAB> bbox (mm, toạ độ part)
      const f = raw.split('\t');
      const v = (f[1] || '').trim().split(/\s+/).map(Number);
      const bb = (f[2] || '').trim().split(/\s+/).map(Number);
      if (v.length >= 3 && v.every(Number.isFinite) && bb.length === 6 && bb.every(Number.isFinite)) {
        (cur.bodies ||= []).push({ rgb: v.slice(0, 3), transparency: v[3] || 0, box: bb });
      }
    } else if (raw.startsWith('M\t')) { // tên vật liệu
      cur.material = raw.slice(2).trim();
    }
  }
  return parts;
}

async function loadKegaki(entry) {
  const token = ++kegakiToken;
  if (!entry || !state.index) return;
  let parts;
  try {
    if (entry.pack) {
      if (!state.pack.kegaki) return;
      parts = state.pack.kegakiParts ||= parseKegaki(state.pack.kegaki);
    } else {
      const res = await fetch(MODEL_BASE + encodeURIComponent(entry.base + '.kegaki.txt'), { cache: 'no-cache' });
      if (!res.ok) return; // chưa xuất ケガキ cho model này
      parts = parseKegaki(new TextDecoder('shift_jis').decode(await res.arrayBuffer()));
    }
  } catch (err) {
    console.warn('Không đọc được file ケガキ', err);
    return;
  }
  if (token !== kegakiToken || !state.index) return; // đã chuyển sang model khác
  const geoms = new Map();
  let nInst = 0;
  let nColor = 0;
  for (const inst of state.index.instances) {
    const info = parseSwName(nameOf(inst.node));
    const k = parts.get(`${info.base}|${info.config}`);
    if (!k) continue;
    const part = partOf(inst);
    if (part && !part.swInfo) {
      part.swInfo = true;
      if (k.color) {
        part.swMat = swMaterial(k.color.rgb, k.color.transparency);
        part.swColor = part.swMat.color.getHex();
        nColor++;
      }
      if (k.material) part.material = k.material;
    }
    if (k.bodies?.length) nColor += matchBodyColors(inst, k.bodies);
    if (!k.pos.length) continue;
    let g = geoms.get(k);
    if (!g) {
      g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(k.pos, 3));
      g.setAttribute('lineDist', new THREE.Float32BufferAttribute(k.dist, 1));
      if (k.ends.length) {
        const dg = new THREE.BufferGeometry();
        dg.setAttribute('position', new THREE.Float32BufferAttribute(k.ends, 3));
        g.userData.dots = dg;
      }
      geoms.set(k, g);
    }
    const lines = new THREE.LineSegments(g, kegakiMat);
    if (g.userData.dots) {
      const dots = new THREE.Points(g.userData.dots, kegakiDotMat);
      dots.name = '__kegakiDots';
      dots.raycast = () => {};
      lines.add(dots);
    }
    lines.name = '__kegaki';
    lines.userData.keg = k;
    lines.raycast = () => {};
    inst.node.add(lines);
    inst.kegaki = lines;
    nInst++;
  }
  state.kegaki = { parts: parts.size, instances: nInst, colors: nColor };
  console.info(`ケガキ: ${parts.size} part trong file, gắn vào ${nInst} vị trí; màu SW: ${nColor} mã Part`);
  applyColorMode();
  updateInfo();
  requestRender();
}

// ---------- Màu: màu SW (appearance) / màu theo mã Part ----------
// Màu SW lấy từ file "<Assembly>.kegaki.txt" (dòng K). Part chưa có màu SW thì giữ màu theo mã.

// Vật liệu màu SW, dùng chung theo màu (màu SW là sRGB 0..1)
function swMaterial(rgb, transparency = 0) {
  const key = rgb.map((v) => v.toFixed(3)).join(',') + '|' + transparency.toFixed(2);
  let m = state.swMats.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      metalness: 0.15, roughness: 0.65, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    m.color.setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);
    if (transparency > 0.01) { m.transparent = true; m.opacity = 1 - transparency; m.depthWrite = false; }
    state.swMats.set(key, m);
  }
  return m;
}

// Màu theo body: ghép mesh (1 body) với body trong SW theo khung bao (toạ độ part, mm).
function matchBodyColors(inst, bodies) {
  let n = 0;
  inst.node.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(inst.node.matrixWorld).invert();
  for (const mesh of inst.meshes) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const m = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
    const bb = mesh.geometry.boundingBox.clone().applyMatrix4(m);
    const mb = [bb.min.x, bb.min.y, bb.min.z, bb.max.x, bb.max.y, bb.max.z];
    let best = null;
    let bestErr = Infinity;
    for (const b of bodies) {
      let err = 0;
      for (let i = 0; i < 6; i++) err = Math.max(err, Math.abs(b.box[i] - mb[i]));
      if (err < bestErr) { bestErr = err; best = b; }
    }
    const size = bb.getSize(new THREE.Vector3()).length();
    if (best && bestErr <= 0.5 + 0.005 * size) { mesh.userData.swMat = swMaterial(best.rgb, best.transparency); n++; }
  }
  return n;
}

function applyColorMode() {
  if (!state.index) return;
  const useSw = true; // luôn dùng màu SW; part chưa có màu SW thì dùng màu theo mã
  for (const inst of state.index.instances) {
    const part = partOf(inst);
    for (const mesh of inst.meshes) {
      const sw = useSw ? (mesh.userData.swMat || part?.swMat) : null;
      mesh.userData.baseMat = sw || state.partMats.get(inst.partKey);
      if (!state.selected.has(inst)) mesh.material = mesh.userData.baseMat;
    }
  }
  for (const part of state.index.parts) {
    const c = useSw && part.swMat ? part.swMat.color : state.partMats.get(part.key)?.color;
    if (c) part.color = '#' + c.getHexString();
  }
  renderPartList();
  requestRender();
}

// ---------- Nút trên thanh công cụ ----------
$('btnPanel').onclick = () => { document.body.classList.toggle('panel-hidden'); resize(); };
$('btnClear').onclick = clearSelection;
$('btnShowAll').onclick = () => { if (state.index) setVisible(state.index.instances, true); };
$('btnHide').onclick = () => {
  if (!state.selected.size) return;
  const list = [...state.selected];
  state.selected.clear();
  setVisible(list, false);
  applyHighlight();
};
$('btnMulti').onclick = () => setMultiSel(!multiSel);
$('btnIsolate').onclick = () => {
  if (!state.index || !state.selected.size) return;
  state.index.instances.forEach((i) => { i.node.visible = state.selected.has(i); });
  fitView(); // phóng vừa nhóm đang chọn trước khi bỏ chọn
  // Sau khi 単独表示 thì bỏ chọn để chi tiết hiện đúng màu thật (màu cam chỉ dùng lúc đang chọn)
  state.selected.clear();
  applyHighlight();
  renderPartList();
};
modelSelect.onchange = () => {
  const base = modelSelect.value;
  if (!base) return;
  const group = fillConfigSelect(base, '');
  if (group.length === 1) {
    setUrlFor(group[0]);
    openEntry(group[0]);
  } else {
    setStatus(() => t('pickConfigOf', base));
  }
};
configSelect.onchange = () => {
  const e = state.models.find((m) => m.stem === configSelect.value);
  if (!e) return;
  setUrlFor(e);
  openEntry(e);
};
$('btnGlb').onclick = () => convertToGlb();
$('btnMeasure').onclick = () => setMeasureMode(!measure.on);
$('btnClip').onclick = () => setClipMode(!clip.on);
$('btnBg').onclick = () => {
  bgIndex = (bgIndex + 1) % BACKGROUNDS.length;
  localStorage.setItem('fw.bg', BACKGROUNDS[bgIndex].id);
  applyBackground();
};
applyBackground();
$('btnGlbAll').onclick = convertAll;

// Nút ngôn ngữ: 日本語 <-> Tiếng Việt (nhớ trên từng máy). Vẽ lại mọi chữ đang hiện.
$('btnLang').onclick = () => {
  setLang(getLang() === 'ja' ? 'vi' : 'ja');
  applyBackground();
  updateProjBtn();
  updateClipInfo();
  renderModelSelect();
  if (!configSelect.hidden) fillConfigSelect(modelSelect.value, configSelect.value);
  updateGlbButton();
  if (state.index) { renderPartList(); updateInfo(); updateStats(); }
  if (measure.on) rebuildMeasure();
  if (lastStatus) setStatus(lastStatus.msg, lastStatus.isError);
};

// ---------- Thống kê (phục vụ đo hiệu năng POC) ----------
function updateStats() {
  const ix = state.index;
  if (!ix) { statsEl.textContent = ''; return; }
  const n = (v) => v.toLocaleString(locale());
  statsEl.textContent = t('stats', n(ix.parts.length), n(ix.instances.length), n(ix.triangles), n(ix.uniqueTriangles), (state.loadMs / 1000).toFixed(1));
}

// ---------- Tham số URL: ?model=...&part=4M (chuẩn bị cho QR) ----------
function applyUrlSelection() {
  const p = new URLSearchParams(location.search).get('part');
  if (!p || !state.index) return;
  const insts = state.index.instances.filter((i) => i.partId === p);
  if (insts.length) {
    insts.forEach((i) => state.expanded.add(i.partKey));
    selectInstances(insts);
    renderPartList();
    fitView();
  } else {
    setStatus(() => t('partNotFound', p), true);
    setTimeout(() => setStatus(''), 4000);
  }
}

// ---------- File gói 1 assembly (Dropbox / Google Drive / server bất kỳ) ----------
// ?src=<link file .fw.glb> : tải 1 lần, đổi cấu hình không cần tải lại.
async function openPack(link) {
  const url = directUrl(link);
  setStatus(() => t('loading', 'GLB'));
  const t0 = performance.now();
  let pack;
  try {
    pack = await loadPack(url, (pct) => setStatus(() => t('loading', 'GLB', pct)));
  } catch (err) {
    console.error(err);
    setStatus(() => t('packFail', err?.message || err), true);
    return;
  }
  state.loadMs = performance.now() - t0;
  state.pack = { assembly: pack.assembly, kegaki: pack.kegaki, scenes: new Map(pack.configs.map((c) => [c.name, c.scene])) };
  state.models = pack.configs.map((c) => ({ stem: c.name, base: pack.assembly, config: c.name, pack: true, glb: { name: pack.assembly }, m3f: null }));
  state.listFailed = false;
  renderModelSelect();
  const want = new URLSearchParams(location.search).get('config');
  const e = state.models.find((m) => m.config === want) || (state.models.length === 1 ? state.models[0] : null);
  if (e) return openEntry(e);
  modelSelect.value = pack.assembly;
  fillConfigSelect(pack.assembly, '');
  setStatus(() => t('pickConfigOf', pack.assembly));
}

function openPackEntry(e) {
  modelSelect.value = e.base;
  fillConfigSelect(e.base, e.stem);
  setUrlFor(e);
  // clone: mỗi lần mở là cây node mới (hình học dùng chung, không tải lại)
  showModel(state.pack.scenes.get(e.stem).clone(), `${e.base} / ${e.config}`, 'glb', e);
}

// Tạo file gói từ các GLB trong thư mục (chạy trên máy tạo file, sau bước đổi GLB).
async function makePack() {
  const groups = new Map();
  for (const e of state.models) if (e.glb && !isGlbStale(e)) (groups.get(e.base) || groups.set(e.base, []).get(e.base)).push(e);
  const made = [];
  for (const [base, list] of groups) {
    const entries = list.map((e) => ({ config: e.config || e.base, url: MODEL_BASE + encodeURIComponent(e.glb.name) }));
    let keg = '';
    try {
      const r = await fetch(MODEL_BASE + encodeURIComponent(base + '.kegaki.txt'), { cache: 'no-store' });
      if (r.ok) keg = new TextDecoder('shift_jis').decode(await r.arrayBuffer());
    } catch { /* không có ケガキ */ }
    const { buffer, uniqueGeometries } = await buildPack(base, entries, keg, (i, n, c) => setStatus(() => t('packBuilding', i + 1, n, c)));
    const name = base + PACK_SUFFIX;
    const res = await fetch(API_SAVE_GLB + '?name=' + encodeURIComponent(name) + (DIR_QS ? '&' + DIR_QS : ''), {
      method: 'POST', headers: { 'Content-Type': 'model/gltf-binary' }, body: buffer,
    });
    if (!res.ok) throw new Error(await res.text() || res.status);
    made.push({ name, size: buffer.byteLength, configs: entries.length, geometries: uniqueGeometries });
  }
  setStatus('');
  return made;
}

// ---------- Khởi động ----------
(async function init() {
  resize();
  const list = new URLSearchParams(location.search).get('src') ? [] : await loadModelList();
  updateGlbButton();
  const qs = new URLSearchParams(location.search);
  if (qs.get('src')) return openPack(qs.get('src'));
  // ?autoglb=1 : tool desktop "SW → QR" mở trang này bằng Edge chạy ngầm để tự đổi mọi 3MF sang GLB,
  // xong thì báo kết quả cho tool (POST ../api/glb-done). Chỉ chạy trên chính máy đó (localhost).
  if (qs.get('autoglb') === '1' && isLocalPC) {
    let result;
    try {
      result = await convertAll();
      // ?autopack=1 : sau khi đổi GLB, ghép thành 1 file gói "<Assembly>.fw.glb"
      if (qs.get('autopack') === '1') {
        await loadModelList();
        result.packs = await makePack();
      }
    } catch (err) {
      result = { ok: 0, total: -1, fails: [String(err?.message || err)] };
    }
    await fetch('../api/glb-done', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result || {}) }).catch(() => {});
    return;
  }
  const want = qs.get('model');
  const wanted = findEntry(want, qs.get('config') || '');
  if (want && !wanted) {
    setStatus(() => t('modelNotFound', want), true);
  } else if (wanted) {
    openEntry(wanted);
  } else if (want && state.models.some((e) => e.base === stemOf(want))) {
    modelSelect.value = stemOf(want);
    fillConfigSelect(stemOf(want), '');
    setStatus(() => t('pickConfigHere'));
  } else if (list.length === 1) {
    openEntry(list[0]);
  } else if (list.length && new Set(list.map((e) => e.base)).size === 1) {
    // Quét QR của 1 assembly: thư mục chỉ có 1 assembly -> chọn sẵn, chờ chọn cấu hình
    const base = list[0].base;
    modelSelect.value = base;
    fillConfigSelect(base, '');
    setStatus(() => t('pickConfigOf', base));
  } else {
    setStatus(() => (list.length ? t('pickModelTop') : t('noModelOnServer')));
  }
})();

// Cho phép kiểm tra từ console / test tự động
window.__viewer = { clip, setClipMode, clipSync, viewNormalToFace, updateClipInfo, facePickAt, setMeasureKind, makePack, openPack, state, loadKegaki, parseKegaki, measureSnapAt, loopCenter, THREE, measure, setMeasureMode, scene, camera, controls, fitView, selectInstances, requestRender, convertToGlb, convertAll, loadModelList };
