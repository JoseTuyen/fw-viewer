// qr.js — Trang tạo mã QR cho 1 assembly.
// QR chứa link: <địa chỉ server>/viewer/?dir=<thư mục assembly>
// Quét QR trên iPad -> viewer mở thư mục đó, chọn sẵn assembly, chọn cấu hình ở ô bên cạnh.
// Luôn mở bản mới nhất: macro xuất lại vào cùng thư mục thì QR cũ vẫn dùng được.
import { t, getLang, setLang, applyStatic } from './i18n.js';

const $ = (id) => document.getElementById(id);
const hostEl = $('host');
const canvas = $('qrCanvas');
let curDir = localStorage.getItem('fw.qrDir') || '';
let asmName = '';
let qrUrl = '';

applyStatic();

const encDir = (d) => d.split('/').map(encodeURIComponent).join('/');
const stemOf = (n) => n.replace(/\.(3mf|glb)$/i, '');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Địa chỉ server: nhớ trên máy; lần đầu: mở trên chính máy server -> lấy IP LAN, mở từ máy khác -> địa chỉ đang dùng.
async function initHost() {
  let h = localStorage.getItem('fw.qrHost');
  if (!h) {
    h = location.origin;
    if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
      try {
        const info = await (await fetch('../api/info', { cache: 'no-store' })).json();
        if (info.ips?.length) h = `http://${info.ips[0]}:${info.port}`;
      } catch { /* giữ localhost */ }
    }
  }
  hostEl.value = h;
}
hostEl.addEventListener('input', () => {
  localStorage.setItem('fw.qrHost', hostEl.value.trim());
  drawQr();
});

async function openDir(dir) {
  let data;
  try {
    const res = await fetch('../api/dirs' + (dir ? '?dir=' + encodeURIComponent(dir) : ''), { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
  } catch {
    if (dir) return openDir(''); // thư mục đã nhớ không còn -> về gốc
    $('dirs').innerHTML = `<li class="muted">${esc(t('listFail'))}</li>`;
    return;
  }
  curDir = data.dir || '';
  localStorage.setItem('fw.qrDir', curDir);

  // Đường dẫn dạng: Gốc / a / b
  const segs = curDir ? curDir.split('/') : [];
  const crumbs = $('crumbs');
  crumbs.innerHTML = '';
  const link = (label, target) => {
    const a = document.createElement('a');
    a.textContent = label;
    a.onclick = () => openDir(target);
    crumbs.appendChild(a);
  };
  link(t('qrRoot'), '');
  segs.forEach((s, i) => {
    const sp = document.createElement('span');
    sp.className = 'sep';
    sp.textContent = '/';
    crumbs.appendChild(sp);
    link(s, segs.slice(0, i + 1).join('/'));
  });

  const ul = $('dirs');
  ul.innerHTML = '';
  if (curDir) {
    const up = document.createElement('li');
    up.textContent = t('qrUp');
    up.onclick = () => openDir(segs.slice(0, -1).join('/'));
    ul.appendChild(up);
  }
  for (const d of data.dirs) {
    const li = document.createElement('li');
    li.className = d.models ? 'has' : '';
    li.innerHTML = `<span>📁 ${esc(d.name)}</span>` + (d.models ? `<span class="n">${esc(t('qrModels', d.models))}</span>` : '');
    li.onclick = () => openDir(curDir ? curDir + '/' + d.name : d.name);
    ul.appendChild(li);
  }
  if (!data.dirs.length && !curDir) ul.innerHTML = `<li class="muted">${esc(t('qrNoSub'))}</li>`;

  // Tóm tắt thư mục đang chọn
  const files = data.models || [];
  const map = new Map();
  for (const f of files) {
    const stem = stemOf(f.name);
    const e = map.get(stem) || {};
    if (/\.glb$/i.test(f.name)) e.glb = f; else e.m3f = f;
    map.set(stem, e);
  }
  const stems = [...map.keys()];
  const bases = [...new Set(stems.map((s) => (s.includes('__') ? s.slice(0, s.indexOf('__')) : s)))];
  asmName = bases.length === 1 ? bases[0] : (segs[segs.length - 1] || '');
  const nCfg = stems.filter((s) => s.includes('__')).length || stems.length;
  const nGlbOk = [...map.values()].filter((e) => e.glb && !(e.m3f && e.m3f.mtime > e.glb.mtime)).length;
  const nBad = map.size - nGlbOk;
  const sum = $('summary');
  if (!map.size) sum.innerHTML = `<div class="warn">${esc(t('qrNoModels'))}</div>`;
  else {
    sum.innerHTML = t('qrSummary', esc(bases.join(', ')), nCfg, nGlbOk)
      + (nBad ? `<div class="warn">${esc(t('qrGlbWarn', nBad))}</div>` : '');
  }
  drawQr(map.size > 0);
}

let hasModels = false;
function drawQr(has = hasModels) {
  hasModels = has;
  const host = hostEl.value.trim().replace(/\/+$/, '');
  qrUrl = `${host}/viewer/` + (curDir ? `?dir=${encDir(curDir)}` : '');
  $('url').textContent = qrUrl;
  $('btnOpen').href = './' + (curDir ? `?dir=${encDir(curDir)}` : '');
  for (const id of ['btnCopy', 'btnSave']) $(id).disabled = !hasModels;
  $('msg').textContent = '';

  const qr = qrcode(0, 'M'); // M: chịu được ~15% bị bẩn/mờ
  qr.addData(qrUrl);
  qr.make();
  const n = qr.getModuleCount();
  const cell = Math.max(4, Math.floor(640 / (n + 8)));
  const size = (n + 8) * cell; // chừa lề trắng 4 ô mỗi bên (chuẩn QR)
  const withLabel = $('withLabel').checked && asmName;
  const labelH = withLabel ? Math.round(size * 0.12) : 0;
  canvas.width = size;
  canvas.height = size + labelH;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = hasModels ? '#000' : '#bbb';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect((c + 4) * cell, (r + 4) * cell, cell, cell);
  }
  if (withLabel) {
    let fs = Math.round(labelH * 0.55);
    g.font = `bold ${fs}px "Yu Gothic UI", "Meiryo", sans-serif`;
    while (g.measureText(asmName).width > size - 2 * cell && fs > 10) {
      fs -= 1;
      g.font = `bold ${fs}px "Yu Gothic UI", "Meiryo", sans-serif`;
    }
    g.fillStyle = '#000';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(asmName, size / 2, size - cell * 1.5 + labelH / 2);
  }
}
$('withLabel').onchange = () => drawQr();

$('btnSave').onclick = () => {
  const a = document.createElement('a');
  a.download = `QR_${(asmName || 'model').replace(/[\\/:*?"<>|]/g, '_')}.png`;
  a.href = canvas.toDataURL('image/png');
  a.click();
};

$('btnCopy').onclick = async () => {
  try {
    if (!window.ClipboardItem || !navigator.clipboard?.write) throw new Error('no clipboard');
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    $('msg').textContent = t('qrCopied');
  } catch {
    $('msg').textContent = t('qrCopyFail');
  }
};

$('btnLang').onclick = () => {
  setLang(getLang() === 'ja' ? 'vi' : 'ja');
  openDir(curDir);
};

(async () => {
  await initHost();
  await openDir(curDir);
})();

window.__qr = { openDir, get url() { return qrUrl; } };
