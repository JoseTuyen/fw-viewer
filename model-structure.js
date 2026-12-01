// model-structure.js
// Đọc cây Object3D do 3MFLoader tạo ra và lập danh sách Part / instance.
// Không phụ thuộc DOM nên dùng chung được cho viewer (trình duyệt) và test (Node).

/**
 * Tách tên component SolidWorks xuất ra trong 3MF.
 * Ví dụ: "4M】巾止め 主筋吊り治具・1(ﾃﾞﾌｫﾙﾄ)表示状態 1"
 *   -> partId "4M", title "巾止め 主筋吊り治具・1", config "ﾃﾞﾌｫﾙﾄ", display "表示状態 1"
 *      base "4M】巾止め 主筋吊り治具・1" (= tên file part, dùng để ghép ケガキ)
 * Nếu tên không có dấu 】 thì partId = toàn bộ phần tên (bỏ cấu hình).
 */
export function parseSwName(raw) {
  const name = String(raw ?? '').trim();
  let base = name;
  let config = '';
  let display = '';
  // Lấy cặp ngoặc CUỐI cùng làm tên cấu hình, phía sau có thể có "表示状態 n".
  const m = name.match(/^(.*)\(([^()]*)\)\s*(表示状態.*)?$/);
  if (m) {
    base = m[1].trim();
    config = m[2].trim();
    display = (m[3] || '').trim();
  }
  let partId = base;
  let title = '';
  const k = base.indexOf('】');
  if (k > 0) {
    partId = base.slice(0, k).trim();
    title = base.slice(k + 1).trim();
  }
  return { raw: name, base, partId, title, config, display };
}

/** Tên gốc của node: GLB lưu ở userData (GLTFLoader đổi dấu cách thành "_" trong .name). */
export function nameOf(node) {
  return node?.userData?.swName ?? node?.userData?.name ?? node?.name ?? '';
}

function countTriangles(mesh) {
  const g = mesh.geometry;
  if (!g) return 0;
  if (g.index) return g.index.count / 3;
  const p = g.getAttribute('position');
  return p ? p.count / 3 : 0;
}

/**
 * Duyệt cây model. 3MFLoader tạo cây dạng:
 *   Assembly (Group) > Part instance (Group, tên Part) > Body (Group) > Mesh
 * Quy ước:
 *  - "Lá" = Mesh, hoặc Group chỉ chứa Mesh (một body).
 *  - Node mà mọi con đều là lá = 1 instance của Part (gồm nhiều body).
 *  - Node có con không phải lá = Assembly / subassembly (ghi vào path).
 *    Nếu một Assembly chứa lẫn lá thì mỗi lá đó được tính là 1 instance riêng.
 * Trả về { parts, instances, triangles, uniqueTriangles, subassemblies }.
 */
export function buildIndex(root) {
  const instances = [];
  const parts = new Map();
  const subassemblies = [];
  const seenGeom = new Set();
  let triangles = 0;
  let uniqueTriangles = 0;

  function addInstance(node, meshes, path) {
    const info = parseSwName(nameOf(node));
    const key = `${info.partId}|${info.config}`;
    let part = parts.get(key);
    if (!part) {
      part = { key, partId: info.partId, title: info.title, config: info.config, rawName: info.raw, instances: [], triangles: 0 };
      parts.set(key, part);
    }
    const inst = {
      instanceId: '',
      partKey: key,
      partId: info.partId,
      index: part.instances.length + 1,
      node,
      meshes,
      path: path.slice(),
      triangles: 0,
    };
    for (const m of meshes) {
      const t = countTriangles(m);
      inst.triangles += t;
      if (!seenGeom.has(m.geometry)) {
        seenGeom.add(m.geometry);
        uniqueTriangles += t;
      }
    }
    triangles += inst.triangles;
    if (part.instances.length === 0) part.triangles = inst.triangles;
    part.instances.push(inst);
    instances.push(inst);
  }

  const isLeaf = (n) => n.isMesh || (n.children.length > 0 && n.children.every((c) => c.isMesh));
  const meshesOf = (n) => {
    const out = [];
    n.traverse((o) => { if (o.isMesh) out.push(o); });
    return out;
  };

  function walk(node, path) {
    if (node.isMesh) {
      addInstance(node, [node], path);
      return;
    }
    if (node.children.length === 0) return;
    if (node.children.every(isLeaf)) {
      addInstance(node, meshesOf(node), path);
      return;
    }
    const nm = nameOf(node);
    const nextPath = nm ? [...path, nm] : path;
    if (nm) subassemblies.push({ name: nm, depth: path.length, node });
    for (const c of node.children) {
      if (isLeaf(c)) addInstance(c, meshesOf(c), nextPath);
      else walk(c, nextPath);
    }
  }
  walk(root, []);

  instances.forEach((inst, i) => {
    inst.instanceId = 'I' + String(i + 1).padStart(4, '0');
  });

  const partList = [...parts.values()].sort((a, b) =>
    a.partId.localeCompare(b.partId, 'ja', { numeric: true }) || a.config.localeCompare(b.config, 'ja'),
  );

  return { parts: partList, instances, triangles, uniqueTriangles, subassemblies };
}
