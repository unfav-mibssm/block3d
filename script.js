import { createViewer, colorOf } from './renderer.js';
import { openPack, store } from './pack.js';
const $ = s => document.querySelector(s);
const files = [], opts = { layer: 0, xray: false, wire: false };
let current;
const viewer = createViewer($('#view'), (b, [x, y, z]) => {
  const states = Object.entries(b.states || {}).map(([k, v]) => `${k}=${v}`).join(', ');
  $('#picked').textContent = `${b.name} at x ${x}, y ${y}, z ${z}${states ? ' | ' + states : ''}`;
});
const worker = new Worker('parser.js', { type: 'module' });
worker.onerror = () => $('#status').textContent = 'Parser failed to start. Serve the folder over http(s), not file://';
worker.onmessage = ({ data: { key, g, error } }) => {
  const f = files[key];
  if (error) { $('#status').textContent = `${f.name}: ${error}`; return; }
  f.g = g;
  $('#files').add(new Option(f.name, key)); $('#files').value = key;
  show(key);
};
async function open(list) {
  for (const file of list) {
    const key = files.push({ name: file.name, bytes: file.size }) - 1;
    $('#status').textContent = `Reading ${file.name}…`;
    try { const buffer = await file.arrayBuffer(); worker.postMessage({ key, name: file.name, buffer }, [buffer]); }
    catch (e) { $('#status').textContent = `${file.name}: ${e.message}`; }
  }
}
async function show(key) {
  current = files[key];
  const [x, y, z] = current.g.size;
  opts.layer = 0; Object.assign($('#layer'), { max: y, value: 0 });
  const f = await viewer.load(current.g, opts);
  $('#status').textContent = f > 1 ? `Large build: preview at 1/${f} detail. Counts are exact; pick a layer for full detail.` : '';
  $('#picked').textContent = 'Tap a block to inspect it';
  stats();
}
function counts() {
  const { g } = current, [sx, , sz] = g.size, from = opts.layer ? (opts.layer - 1) * sx * sz : 0, to = opts.layer ? from + sx * sz : g.data.length;
  const key = opts.layer;
  if (current.cache?.key === key) return current.cache.rows;
  const hist = new Uint32Array(g.palette.length), n = new Map();
  for (let i = from; i < to; i++) hist[g.data[i]]++;
  hist.forEach((c, p) => { if (p && c) { const name = g.palette[p].name; n.set(name, (n.get(name) || 0) + c); } });
  const rows = [...n].sort((a, b) => b[1] - a[1]);
  current.cache = { key, rows };
  return rows;
}
function stats() {
  if (!current) return;
  const rows = counts(), total = rows.reduce((s, r) => s + r[1], 0), q = $('#search').value.toLowerCase();
  $('#layerText').textContent = opts.layer || 'all';
  $('#info').textContent = `${current.g.size.join(' × ')} | ${total.toLocaleString()} blocks | ${rows.length} types | ${(current.bytes / 1024).toFixed(1)} KB`;
  $('#list').replaceChildren(...rows.filter(r => r[0].includes(q)).map(([name, c]) => {
    const tr = document.createElement('tr');
    for (const t of [name.replace('minecraft:', ''), c, `${Math.floor(c / 64)} + ${c % 64}`]) tr.insertCell().textContent = t;
    const sw = document.createElement('i'); sw.style.background = colorOf(name); tr.cells[0].prepend(sw);
    return tr;
  }));
}
function redraw() { if (current) { viewer.build(opts); stats(); } }
$('#pick').onchange = e => { open(e.target.files); };
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); open(e.dataTransfer.files); });
$('#files').onchange = e => show(e.target.value);
$('#layer').onchange = e => { const v = +e.target.value; opts.layer = v; redraw(); };
$('#search').oninput = stats;
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => viewer.view(b.dataset.view);
for (const k of ['xray', 'wire']) $('#' + k).onclick = e => { opts[k] = !opts[k]; e.target.classList.toggle('on', opts[k]); redraw(); };
$('#full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : $('#view').requestFullscreen?.();
$('#csv').onclick = () => {
  if (!current) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['block,count\n' + counts().map(r => r.join(',')).join('\n')], { type: 'text/csv' }));
  a.download = current.name + '.csv'; a.click();
};
async function usePack(blob, save) {
  try {
    $('#status').textContent = 'Loading textures…';
    await viewer.setPack(await openPack(blob));
    redraw();
    const gone = viewer.missing();
    $('#status').textContent = gone.length ? `No texture for: ${gone.slice(0, 5).join(', ')}${gone.length > 5 ? ` and ${gone.length - 5} more` : ''}` : 'Textures loaded';
    if (save) await store(blob);
  } catch (e) { $('#status').textContent = `Textures: ${e.message}`; }
}
$('#tex').onchange = e => e.target.files[0] && usePack(e.target.files[0], true);
store().then(blob => blob && usePack(blob)).catch(() => {});
