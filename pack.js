// Reads textures from a Java client .jar / resource pack, or a Bedrock resource pack zip. Only needed files are unzipped.
async function unzip(blob) {
  const bytes = async (a, b) => new Uint8Array(await blob.slice(a, b).arrayBuffer());
  const u = (d, p, n = 4) => { let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + d[p + i]; return v; };
  const tail = await bytes(Math.max(0, blob.size - 66000), blob.size);
  let e = tail.length - 22;
  while (e >= 0 && u(tail, e) !== 0x06054b50) e--;
  if (e < 0) throw Error('Not a zip, jar or mcpack file');
  const at = u(tail, e + 16), dir = await bytes(at, at + u(tail, e + 12)), files = new Map();
  for (let p = 0; p + 46 <= dir.length; p += 46 + u(dir, p + 28, 2) + u(dir, p + 30, 2) + u(dir, p + 32, 2)) {
    const name = new TextDecoder().decode(dir.subarray(p + 46, p + 46 + u(dir, p + 28, 2)));
    files.set(name, { method: u(dir, p + 10, 2), size: u(dir, p + 20), off: u(dir, p + 42) });
  }
  files.read = async name => {
    const f = files.get(name), h = await bytes(f.off, f.off + 30), start = f.off + 30 + u(h, 26, 2) + u(h, 28, 2);
    const raw = blob.slice(start, start + f.size);
    return f.method ? new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() : raw;
  };
  return files;
}

const TINT = [[/^(grass_block_top|grass_top|short_grass|tall_grass|tallgrass|fern|vine)/, '#91bd59'], [/spruce_leaves|leaves_spruce/, '#619961'], [/birch_leaves|leaves_birch/, '#80a755'], [/^(oak|jungle|acacia|dark_oak|mangrove)_leaves|^leaves_/, '#77ab2f'], [/^water/, '#3f76e4']];

function aliases(n) {
  const base = n.replace(/^(waxed_|infested_)/, '').replace(/_(slab|stairs|wall|fence_gate|fence|button|pressure_plate)$/, '');
  return [n, base, base + '_planks', base + 's', base + '_block', base.replace(/_wood$/, '_log').replace(/_hyphae$/, '_stem'),
    base.replace(/_carpet$/, '_wool'), base.replace(/_pane$/, ''), base.replace(/^smooth_(.*sandstone)$/, '$1_top'), base + '_still'];
}

export async function openPack(blob) {
  const zip = await unzip(blob), byName = new Map();
  let blocks = {}, terrain = {}, root = '';
  for (const path of zip.keys()) {
    const m = path.match(/textures\/blocks?\/(?:.*\/)?([^/]+)\.png$/);
    if (m) byName.set(m[1], path);
  }
  if (!byName.size) throw Error('No block textures found in this file');
  const manifest = [...zip.keys()].find(p => /(^|\/)blocks\.json$/.test(p) && zip.has(p.replace('blocks.json', 'textures/terrain_texture.json')));
  if (manifest) {
    root = manifest.replace('blocks.json', '');
    const json = async p => JSON.parse((await (await zip.read(p)).text()).replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''));
    blocks = await json(manifest);
    terrain = (await json(root + 'textures/terrain_texture.json')).texture_data;
  }
  function bedrock(name, face) {
    let key = blocks[name]?.textures;
    if (key && typeof key === 'object') key = key[face] ?? key.side ?? key.north;
    let t = terrain[key]?.textures;
    if (Array.isArray(t)) t = t[0];
    const path = root + (t?.path ?? t) + '.png';
    return t && zip.has(path) ? path : null;
  }
  function find(name, face) {
    const hit = bedrock(name, face);
    if (hit) return hit;
    const suffix = face === 'up' ? ['_top', ''] : face === 'down' ? ['_bottom', '_top', ''] : ['_side', ''];
    for (const a of aliases(name)) for (const s of suffix) if (byName.has(a + s)) return byName.get(a + s);
    return byName.get(name + '_front') || null;
  }
  return {
    read: path => zip.read(path),
    // face order matches three.js BoxGeometry: +x -x +y -y +z -z
    faces(full) {
      const name = full.replace('minecraft:', '');
      const list = ['east', 'west', 'up', 'down', 'south', 'north'].map(face => {
        const path = name === 'grass_block' && face === 'down' ? find('dirt', face) : find(name, face);
        const file = path?.split('/').pop().slice(0, -4);
        return path && { path, tint: TINT.find(([re]) => re.test(file))?.[1] };
      });
      return list.every(Boolean) ? list : null;
    }
  };
}

// remember the chosen pack between visits
export function store(blob) {
  return new Promise((done, fail) => {
    const open = indexedDB.open('studio', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const s = open.result.transaction('kv', blob ? 'readwrite' : 'readonly').objectStore('kv');
      const r = blob ? s.put(blob, 'pack') : s.get('pack');
      r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error);
    };
  });
}
