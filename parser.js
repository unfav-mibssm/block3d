// NBT + format parsers. Output: {size:[x,y,z], palette:[{name,states}], data:Uint16Array (x + z*sx + y*sx*sz)}
const MAX = 1e8;

export function readNBT(buf, little) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), td = new TextDecoder();
  let p = 0;
  const num = (fn, n) => { const r = v[fn](p, little); p += n; return r; };
  const str = () => { const n = num('getUint16', 2); const s = td.decode(buf.subarray(p, p + n)); p += n; return s; };
  const len = () => { const n = num('getInt32', 4); if (n < 0 || n > buf.length) throw Error('Corrupt NBT length'); return n; };
  function tag(t) {
    switch (t) {
      case 1: return num('getInt8', 1);
      case 2: return num('getInt16', 2);
      case 3: return num('getInt32', 4);
      case 4: return num('getBigInt64', 8);
      case 5: return num('getFloat32', 4);
      case 6: return num('getFloat64', 8);
      case 7: { const n = len(); const a = buf.subarray(p, p + n); p += n; return a; }
      case 8: return str();
      case 9: { const it = num('getUint8', 1), n = len(), a = []; for (let i = 0; i < n; i++) a.push(tag(it)); return a; }
      case 10: { const o = {}; let c; while ((c = num('getUint8', 1))) { const k = str(); o[k] = tag(c); } return o; }
      case 11: { const n = len(), a = new Int32Array(n); for (let i = 0; i < n; i++) a[i] = num('getInt32', 4); return a; }
      case 12: { // long array as 32-bit words, low word first
        const n = len(), a = new Uint32Array(n * 2);
        for (let i = 0; i < n; i++) { const x = num('getUint32', 4), y = num('getUint32', 4); a[2 * i] = little ? x : y; a[2 * i + 1] = little ? y : x; }
        return a; }
      default: throw Error('Unknown NBT tag ' + t + ' (not a valid structure file)');
    }
  }
  const root = num('getUint8', 1);
  if (root !== 10) throw Error('Not an NBT file');
  str();
  return tag(10);
}

function grid(sx, sy, sz) {
  const vol = sx * sy * sz;
  if (!(vol > 0) || vol > MAX) throw Error(`Unsupported size ${sx}×${sy}×${sz} (limit ${MAX} cells)`);
  return { size: [sx, sy, sz], palette: [{ name: 'minecraft:air', states: {} }], data: new Uint16Array(vol), ids: new Map() };
}
function id(g, name, states = {}) {
  if (/(^|:)(cave_|void_)?air$/.test(name)) return 0;
  const key = name + JSON.stringify(states);
  if (g.palette.length > 65535) throw Error('Too many block states');
  if (!g.ids.has(key)) g.ids.set(key, g.palette.push({ name, states }) - 1);
  return g.ids.get(key);
}

function litematic(n) {
  const regs = Object.values(n.Regions).map(r => {
    const s = ['x', 'y', 'z'].map(a => r.Size[a]);
    return { r, size: s.map(Math.abs), min: ['x', 'y', 'z'].map((a, i) => r.Position[a] + (s[i] < 0 ? s[i] + 1 : 0)) };
  });
  const lo = [0, 1, 2].map(i => Math.min(...regs.map(r => r.min[i])));
  const hi = [0, 1, 2].map(i => Math.max(...regs.map(r => r.min[i] + r.size[i])));
  const g = grid(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), [W, , L] = g.size;
  for (const { r, size: [sx, sy, sz], min } of regs) {
    const pal = r.BlockStatePalette.map(e => id(g, e.Name, e.Properties));
    const bits = Math.max(2, 32 - Math.clz32(pal.length - 1)), mask = 2 ** bits - 1, w = r.BlockStates;
    if (w.length * 32 < sx * sy * sz * bits) throw Error('Truncated block data');
    let i = 0;
    for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++, i++) {
      const bit = i * bits, k = Math.floor(bit / 32), off = bit % 32;
      let val = w[k] >>> off;
      if (off + bits > 32) val |= w[k + 1] << (32 - off);
      const b = pal[val & mask];
      if (b) g.data[x + min[0] - lo[0] + (z + min[2] - lo[2]) * W + (y + min[1] - lo[1]) * W * L] = b;
    }
  }
  return g;
}

function schem(n) {
  const src = n.Blocks?.Palette ? n.Blocks : { Palette: n.Palette, Data: n.BlockData };
  if (!src.Palette || !src.Data) throw Error('Not a Sponge .schem (legacy MCEdit files are not supported)');
  const g = grid(n.Width & 65535, n.Height & 65535, n.Length & 65535), pal = [];
  for (const [key, i] of Object.entries(src.Palette)) {
    const [name, props] = key.replace(']', '').split('[');
    pal[i] = id(g, name, props ? Object.fromEntries(props.split(',').map(s => s.split('='))) : {});
  }
  let p = 0;
  for (let i = 0; i < g.data.length; i++) { // index order y, z, x
    let val = 0, shift = 0, b;
    do { if (p >= src.Data.length) throw Error('Truncated block data'); b = src.Data[p++]; val |= (b & 127) << shift; shift += 7; } while (b & 128);
    g.data[i] = pal[val] ?? 0;
  }
  return g;
}

function mcstructure(n) {
  const g = grid(...n.size), [sx, sy, sz] = g.size;
  const pal = n.structure.palette.default.block_palette.map(e => id(g, e.name, e.states));
  const layers = n.structure.block_indices;
  let i = 0; // index order x, y, z
  for (let x = 0; x < sx; x++) for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++, i++) {
    let b = pal[layers[0][i]] ?? 0;
    if (!b) b = pal[layers[1]?.[i]] ?? 0;
    g.data[x + z * sx + y * sx * sz] = b;
  }
  return g;
}

export async function parseStructure(fileName, buffer) {
  let bytes = new Uint8Array(buffer);
  if (bytes[0] === 31 && bytes[1] === 139)
    bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const ext = fileName.toLowerCase().replace(/\.gz$/, '').split('.').pop();
  if (ext === 'bp') throw Error('.bp is not supported yet');
  if (!['litematic', 'schem', 'mcstructure'].includes(ext)) throw Error('Unsupported file type .' + ext);
  let n = readNBT(bytes, ext === 'mcstructure');
  if (n.Schematic) n = n.Schematic;
  const g = ext === 'litematic' ? litematic(n) : ext === 'schem' ? schem(n) : mcstructure(n);
  delete g.ids;
  return g;
}

if (typeof WorkerGlobalScope !== 'undefined') self.onmessage = async ({ data: { key, name, buffer } }) => {
  try { const g = await parseStructure(name, buffer); self.postMessage({ key, g }, [g.data.buffer]); }
  catch (e) { self.postMessage({ key, error: e.message }); }
};
