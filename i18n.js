/**
 * Ngôn ngữ giao diện: tiếng Nhật (mặc định) / tiếng Việt.
 * Lựa chọn được nhớ trên từng máy (localStorage 'fw.lang').
 * Thêm chữ mới: thêm 1 khóa vào cả 2 bảng ja / vi, rồi gọi t('khóa', ...).
 */
const DICT = {
  ja: {
    langBtn: '🌐 日本語',
    langTitle: '表示言語の切替（日本語 / ベトナム語）',
    // thanh công cụ
    btnPanel: '☰ 部品', btnPanelT: '部品一覧',
    modelSelectT: 'モデルを選択',
    configSelectT: '構成（コンフィギュレーション）を選択',
    btnFit: 'フィット', btnFitT: 'ズームして合わせる（選択中の部品、または全体）',
    btnHide: '非表示', btnHideT: '選択中の部品を非表示',
    btnIsolate: '単独表示', btnIsolateT: '選択中の部品だけを表示',
    btnShowAll: 'すべて表示', btnShowAllT: 'すべて表示',
    btnMulti: '複数選択', btnMultiT: 'オンにすると、タップするたびに部品を選択に追加／解除（単独表示・非表示をまとめて実行）',
    btnClear: '選択解除', btnClearT: '選択を解除',
    btnBgT: '背景色を切替',
    clipHint: '色の丸をドラッグして断面位置を調整（赤=X 緑=Y 青=Z）', clipNormal: '平面に垂直に表示', clipReset: '範囲リセット', clipLine: '輪郭線', colRed: '赤', colBlack: '黒',
    btnClip: '断面', btnClipT: '断面表示：箱の6面のハンドルをドラッグして表示範囲を絞る',
    projOrtho: '平行投影', projPersp: '透視投影', btnProjT: '表示の切替：平行投影（SolidWorks と同じ）⇄ 透視投影（パース）',
    btnMeasure: '📏 測定', btnMeasureT: '距離を測定（点–点 / 面–面、mm）',
    btnGlbT: '開いているモデルのGLBを再作成（サーバーのWindows PCのみ）',
    btnGlbAll: (n) => `→ GLB 一括 (${n})`,
    btnGlbAllT: 'GLB未作成の3MFをすべてGLBに変換（サーバーのWindows PCのみ）',
    search: '部品番号・名称で検索…',
    bg_sw: '背景 SW', bg_blue: '背景 青',
    // danh sách model / cấu hình
    listFail: '(一覧を取得できません)',
    pickModel: '— モデルを選択 —',
    noModel: '(モデルなし)',
    nConfigs: (n) => `${n} 構成`,
    glbOld: '古い',
    noGlb: 'GLB未作成',
    pickConfig: (n) => `— 構成を選択 (${n}) —`,
    noConfigName: '(構成名なし)',
    // trạng thái
    glbMissing: (name) => `「${name}」はGLBが未作成のため、iPadでは開けません（3MFが大きすぎます）。\n`
      + 'サーバーのWindows PCで http://localhost:8080/viewer/ を開き、このモデルを一度選択して\n'
      + 'GLBを作成してから、このページを再読み込みしてください。',
    glbStale: (name) => `「${name}」のGLBは、新しく出力された3MFより古いです。\nサーバーのWindows PC（localhost）でこのモデルを一度開き、GLBを再作成してください。`,
    loading: (k, pct) => `${k} 読込中…` + (pct != null ? ` ${pct}%` : ''),
    openFail: (name, msg) => `モデルを開けません:\n${name}\n${msg}`,
    toGlb: 'GLBに変換中…',
    saving: (f, mb) => `${f} を保存中 (${mb} MB)…`,
    glbDone: (f, mb, s) => `${f} を作成しました\n${mb} MB · ${s} 秒\niPadではこのGLBが自動で開きます。`,
    glbFail: (msg) => `GLBを作成できません:\n${msg}`,
    glbBatch: (label) => `GLB変換中 ${label}…`,
    glbBatchDone: (ok, all, min) => `GLBを ${ok}/${all} 件作成しました（${min} 分）。`,
    errors: 'エラー',
    pickConfigOf: (b) => `${b} の構成を横の欄で選択してください。`,
    pickConfigHere: '横の欄で構成を選択してください。',
    pickModelTop: '上のバーでモデルを選択してください。',
    noModelOnServer: 'サーバーにモデルがありません（3d model\\export フォルダ）。',
    partNotFound: (p) => `このモデルに部品「${p}」が見つかりません。`,
    modelNotFound: (m) => `サーバーにモデル「${m}」が見つかりません。`,
    // ô thông tin
    position: (i, n) => `位置 #${i} / ${n}`,
    selectedOf: (k, n) => `${n} 箇所中 ${k} 箇所を選択中`,
    qty: '数量',
    material: '材質',
    config: '構成',
    nSelected: '個の部品を選択中',
    eyeT: '表示／非表示',
    // đo
    snap_end: '端点', snap_center: '中心', snap_inter: '交点', snap_perp: '垂直', snap_face: '面上',
    measure1: '測定: <b>1点目</b>をタップ',
    measure2: '測定: <b>2点目</b>をタップ',
    point1: '1点目',
    measureHint: 'タップで新しく測定 · 点を長押しでドラッグ',
    mkindPt: '点–点', mkindFace: '面–面',
    faceMeasure1: '面測定: <b>1つ目の面</b>をタップ',
    faceMeasure2: '面測定: <b>2つ目の面</b>をタップ',
    faceParallel: '平行な面の間の距離',
    faceNotParallel: (a) => `面が平行ではありません（角度 ${a}°）`,
    faceDistToPlane: '2つ目のタップ位置から1つ目の面までの垂直距離',
    faceHint: 'タップで新しく測定',
    // thống kê
    // trang tạo QR
    qrTitle: 'QRコード作成',
    qrHost: 'サーバーのアドレス（QRに入る）',
    qrHostHint: 'IT部門が固定したIPアドレスまたはPC名を入力。変更すると印刷済みQRは使えなくなります。',
    qrFolder: 'アセンブリのフォルダ',
    qrRoot: 'ルート',
    qrUp: '↑ 上へ',
    qrNoSub: '(サブフォルダなし)',
    qrModels: (n) => `${n} モデル`,
    qrSummary: (asm, nCfg, nGlb) => `アセンブリ: <b>${asm}</b> · 構成 ${nCfg} 件 · GLB ${nGlb} 件`,
    qrNoModels: 'このフォルダにはマクロで出力したファイル（.3mf / .glb）がありません。',
    qrGlbWarn: (n) => `⚠ GLB未作成または古いファイルが ${n} 件あります。サーバーPCでビューアを開き「→ GLB 一括」を押してください（iPadで開けないため）。`,
    qrLabel: 'QRの下に名前を入れる',
    qrSave: 'PNG保存',
    qrCopy: 'コピー（図面に貼付）',
    qrCopied: 'コピーしました。SOLIDWORKSの図面に貼り付けてください。',
    qrCopyFail: 'ここでは自動コピーできません。QR画像を右クリック →「画像をコピー」、またはPNG保存を使ってください。',
    qrOpen: 'ビューアで開いて確認',
    qrBack: '← ビューアへ',
    qrBtn: 'QR',
    qrBtnT: 'QRコード作成（図面貼付用）',
    packFail: (msg) => `ファイルを読み込めません。\n共有リンクが「リンクを知っている全員が閲覧可」になっているか確認してください。\n${msg}`,
    packBuilding: (i, n, c) => `1ファイルにまとめています ${i}/${n}: ${c}`,
    stats: (p, i, tri, u, s) => `部品 ${p} 種 · ${i} 個 · 三角形 ${tri}（固有 ${u}）· 読込 ${s} 秒`,
  },
  vi: {
    langBtn: '🌐 Tiếng Việt',
    langTitle: 'Đổi ngôn ngữ giao diện (Nhật / Việt)',
    btnPanel: '☰ Part', btnPanelT: 'Danh sách Part',
    modelSelectT: 'Chọn model',
    configSelectT: 'Chọn cấu hình (configuration)',
    btnFit: 'Fit', btnFitT: 'Phóng vừa (chi tiết đang chọn, hoặc toàn bộ)',
    btnHide: 'Ẩn', btnHideT: 'Ẩn chi tiết đang chọn',
    btnIsolate: 'Chỉ xem', btnIsolateT: 'Chỉ hiện chi tiết đang chọn',
    btnShowAll: 'Hiện hết', btnShowAllT: 'Hiện tất cả',
    btnMulti: 'Chọn nhiều', btnMultiT: 'Bật lên thì mỗi lần chạm sẽ thêm / bỏ chi tiết khỏi vùng chọn',
    btnClear: 'Bỏ chọn', btnClearT: 'Bỏ chọn',
    btnBgT: 'Đổi màu nền',
    clipHint: 'Kéo chấm màu để chỉnh vị trí cắt (đỏ=X, xanh lá=Y, xanh dương=Z)', clipNormal: 'Xoay vuông góc màn hình', clipReset: 'Đặt lại hộp', clipLine: 'Viền', colRed: 'Đỏ', colBlack: 'Đen',
    btnClip: 'Mặt cắt', btnClipT: 'Mặt cắt: kéo 6 tay nắm trên các mặt hộp để thu hẹp vùng hiển thị',
    projOrtho: 'Chiếu song song', projPersp: 'Phối cảnh', btnProjT: 'Đổi kiểu hiển thị: chiếu song song (giống SolidWorks) ⇄ phối cảnh',
    btnMeasure: '📏 Đo', btnMeasureT: 'Đo khoảng cách (điểm–điểm / mặt–mặt, mm)',
    btnGlbT: 'Tạo lại bản GLB của model đang mở (chỉ trên máy Windows chạy server)',
    btnGlbAll: (n) => `→ GLB tất cả (${n})`,
    btnGlbAllT: 'Tạo GLB cho mọi file 3MF chưa có GLB (chỉ trên máy Windows chạy server)',
    search: 'Tìm mã Part / tên…',
    bg_sw: 'Nền SW', bg_blue: 'Nền xanh dương',
    listFail: '(không lấy được danh sách)',
    pickModel: '— Chọn model —',
    noModel: '(chưa có model)',
    nConfigs: (n) => `${n} cấu hình`,
    glbOld: 'CŨ',
    noGlb: 'chưa có GLB',
    pickConfig: (n) => `— Chọn cấu hình (${n}) —`,
    noConfigName: '(bản xuất không ghi cấu hình)',
    glbMissing: (name) => `Model "${name}" chưa có bản GLB nên iPad không mở được (file 3MF quá lớn).\n`
      + 'Trên máy Windows chạy server: mở http://localhost:8080/viewer/ và chọn model này một lần\n'
      + 'để tạo bản GLB, rồi tải lại trang này.',
    glbStale: (name) => `Bản GLB của "${name}" cũ hơn file 3MF mới xuất.\nHãy mở model này một lần trên máy Windows (localhost) để tạo lại GLB.`,
    loading: (k, pct) => `Đang tải ${k}…` + (pct != null ? ` ${pct}%` : ''),
    openFail: (name, msg) => `Không mở được model:\n${name}\n${msg}`,
    toGlb: 'Đang chuyển sang GLB…',
    saving: (f, mb) => `Đang lưu ${f} (${mb} MB)…`,
    glbDone: (f, mb, s) => `Đã tạo ${f}\n${mb} MB · ${s} s\niPad sẽ tự mở bản GLB này.`,
    glbFail: (msg) => `Không tạo được GLB:\n${msg}`,
    glbBatch: (label) => `Đang chuyển GLB ${label}…`,
    glbBatchDone: (ok, all, min) => `Đã tạo ${ok}/${all} file GLB trong ${min} phút.`,
    errors: 'Lỗi',
    pickConfigOf: (b) => `Chọn cấu hình của ${b} ở ô bên cạnh.`,
    pickConfigHere: 'Chọn cấu hình ở ô bên cạnh.',
    pickModelTop: 'Chọn model ở thanh trên.',
    noModelOnServer: 'Chưa có model trên server (thư mục 3d model\\export).',
    partNotFound: (p) => `Không tìm thấy Part "${p}" trong model này.`,
    modelNotFound: (m) => `Không tìm thấy model "${m}" trên server.`,
    position: (i, n) => `Vị trí #${i} / ${n}`,
    selectedOf: (k, n) => `Đang chọn ${k} / ${n} vị trí`,
    qty: 'Số lượng trong bộ',
    material: 'Vật liệu',
    config: 'Cấu hình',
    nSelected: 'chi tiết đang chọn',
    eyeT: 'Ẩn/hiện',
    snap_end: 'Đầu mút', snap_center: 'Tâm', snap_inter: 'Giao điểm', snap_perp: 'Vuông góc', snap_face: 'Trên mặt',
    measure1: 'Đo: chạm <b>điểm thứ nhất</b>',
    measure2: 'Đo: chạm <b>điểm thứ hai</b>',
    point1: 'Điểm 1',
    measureHint: 'Chạm tiếp để đo lần mới · giữ chấm để kéo',
    mkindPt: 'Điểm–điểm', mkindFace: 'Mặt–mặt',
    faceMeasure1: 'Đo mặt: chạm <b>mặt thứ nhất</b>',
    faceMeasure2: 'Đo mặt: chạm <b>mặt thứ hai</b>',
    faceParallel: 'Khoảng cách giữa 2 mặt song song',
    faceNotParallel: (a) => `2 mặt không song song (góc ${a}°)`,
    faceDistToPlane: 'Khoảng cách vuông góc từ chỗ chạm thứ 2 tới mặt 1',
    faceHint: 'Chạm tiếp để đo lần mới',
    qrTitle: 'Tạo mã QR',
    qrHost: 'Địa chỉ server (nằm trong mã QR)',
    qrHostHint: 'Nhập IP cố định hoặc tên máy do IT cấp. Đổi địa chỉ này thì các QR đã in sẽ không dùng được.',
    qrFolder: 'Thư mục assembly',
    qrRoot: 'Gốc',
    qrUp: '↑ Lên trên',
    qrNoSub: '(không có thư mục con)',
    qrModels: (n) => `${n} model`,
    qrSummary: (asm, nCfg, nGlb) => `Assembly: <b>${asm}</b> · ${nCfg} cấu hình · ${nGlb} GLB`,
    qrNoModels: 'Thư mục này chưa có file do macro xuất (.3mf / .glb).',
    qrGlbWarn: (n) => `⚠ Còn ${n} file chưa có GLB hoặc GLB cũ. Mở viewer trên máy server và bấm "→ GLB tất cả" (nếu không iPad sẽ không mở được).`,
    qrLabel: 'Ghi tên dưới mã QR',
    qrSave: 'Lưu PNG',
    qrCopy: 'Copy (dán vào bản vẽ)',
    qrCopied: 'Đã copy. Dán vào bản vẽ SolidWorks.',
    qrCopyFail: 'Ở đây không tự copy được. Bấm chuột phải vào ảnh QR → "Sao chép hình ảnh", hoặc dùng Lưu PNG.',
    qrOpen: 'Mở thử trong viewer',
    qrBack: '← Về viewer',
    qrBtn: 'QR',
    qrBtnT: 'Tạo mã QR (để dán lên bản vẽ)',
    packFail: (msg) => `Không tải được file.\nKiểm tra link chia sẻ đã để "ai có link đều xem được" chưa.\n${msg}`,
    packBuilding: (i, n, c) => `Đang gom thành 1 file ${i}/${n}: ${c}`,
    stats: (p, i, tri, u, s) => `${p} mã Part · ${i} instance · ${tri} tam giác (${u} riêng) · tải ${s} s`,
  },
};

export const LANGS = ['ja', 'vi'];
let lang = LANGS.includes(localStorage.getItem('fw.lang')) ? localStorage.getItem('fw.lang') : 'ja';

export const getLang = () => lang;
export const locale = () => (lang === 'ja' ? 'ja-JP' : 'vi-VN');

export function t(key, ...args) {
  const v = DICT[lang][key] ?? DICT.ja[key] ?? key;
  return typeof v === 'function' ? v(...args) : v;
}

export function setLang(l) {
  lang = LANGS.includes(l) ? l : 'ja';
  localStorage.setItem('fw.lang', lang);
  applyStatic();
}

/** Chữ cố định trong index.html: data-i18n (nội dung), data-i18n-title (chú thích), data-i18n-ph (gợi ý ô nhập). */
export function applyStatic(root = document) {
  document.documentElement.lang = lang;
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
  root.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
}
