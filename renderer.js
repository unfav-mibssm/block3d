import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { lod, visible } from './lod.js';

const COLORS = [['grass_block','#6a9e45'],['deepslate','#4f4f55'],['cobble','#7b7b7b'],['stone_brick','#7d7d7d'],['sandstone','#d8cb92'],['stone','#888888'],['dirt','#86603f'],['dark_oak','#43301a'],['spruce','#6f5231'],['birch','#c8b77a'],['jungle','#a87b55'],['acacia','#ab5d34'],['mangrove','#753630'],['cherry','#e2b3ad'],['oak','#a8854f'],['leaves','#3e7a2c'],['glass','#b8dce8'],['water','#3763d8'],['lava','#e8741c'],['sand','#dccf9e'],['brick','#96574a'],['quartz','#ece7df'],['iron','#d8d8d8'],['gold','#f4cc3d'],['diamond','#63dbd3'],['redstone','#b02a1c'],['obsidian','#1b1428'],['white','#e9ecec'],['light_gray','#8e8e86'],['gray','#43484b'],['black','#17181c'],['red','#a12d27'],['orange','#e8741c'],['yellow','#f5c527'],['lime','#70b919'],['green','#556d1b'],['cyan','#158991'],['light_blue','#3aafd9'],['blue','#35399d'],['purple','#792aac'],['magenta','#bd44b3'],['pink','#ed8dac'],['brown','#724728']];
export function colorOf(name) {
  const hit = COLORS.find(([k]) => name.includes(k));
  if (hit) return hit[1];
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return '#' + new THREE.Color().setHSL(h / 360, .3, .5).getHexString();
}
const SEE_THROUGH = /glass|leaves|water|slab|stairs|fence|wall|pane|door|torch|carpet|sign|rail|button|lever|flower|ladder|chain|lantern/;

export function createViewer(host, onPick) {
  const gl = new THREE.WebGLRenderer({ antialias: true });
  gl.setPixelRatio(Math.min(devicePixelRatio, 2));
  host.prepend(gl.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#09090c');
  const cam = new THREE.PerspectiveCamera(50, 1, .1, 5000);
  const controls = new OrbitControls(cam, gl.domElement);
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(3, 5, 2);
  scene.add(new THREE.AmbientLight(0xffffff, 1.4), sun);
  const group = new THREE.Group(); scene.add(group);
  const box = new THREE.BoxGeometry();
  let g, grid, pack;
  const textures = new Map(), loaded = new Map();
  async function texture(path) {
    if (!textures.has(path)) textures.set(path, (async () => {
      const img = await createImageBitmap(await pack.read(path)), c = document.createElement('canvas');
      c.width = c.height = img.width; c.getContext('2d').drawImage(img, 0, 0); // first animation frame
      const t = new THREE.CanvasTexture(c);
      t.magFilter = t.minFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })());
    return textures.get(path);
  }
  async function prepare() {
    if (!pack || !g) return;
    for (const { name } of g.palette.slice(1)) if (!loaded.has(name)) {
      const faces = pack.faces(name);
      try { loaded.set(name, faces && await Promise.all(faces.map(async f => ({ map: await texture(f.path), color: f.tint || '#ffffff' })))); }
      catch { loaded.set(name, null); }
    }
  }
  const draw = () => gl.render(scene, cam);
  controls.addEventListener('change', draw);
  new ResizeObserver(() => {
    const w = host.clientWidth, h = host.clientHeight;
    gl.setSize(w, h); cam.aspect = w / h || 1; cam.updateProjectionMatrix(); draw();
  }).observe(host);

  function build(opts) {
    group.children.forEach(m => { [m.material].flat().forEach(x => x.dispose()); m.dispose(); }); group.clear();
    if (!g) return draw();
    const [sx, sy, sz] = g.size, { palette } = g;
    const solid = palette.map((p, i) => i > 0 && !SEE_THROUGH.test(p.name));
    let f = !opts.layer && sx * sy * sz > 2e7 ? 2 : 1, src, lists;
    while (!(lists = visible(src = lod(g, f), solid, opts.layer && Math.ceil(opts.layer / f), opts.xray, 600000))) f++;
    const [W, , L] = src.size, m4 = new THREE.Matrix4();
    lists.forEach((list, p) => {
      if (!list.length) return;
      const see = opts.xray || /glass|water/.test(palette[p].name);
      const name = palette[p].name, faces = loaded.get(name);
      const make = extra => new THREE.MeshLambertMaterial({ wireframe: opts.wire, transparent: see, opacity: opts.xray ? .35 : 1, depthWrite: !opts.xray, alphaTest: .1, ...extra });
      const material = faces ? faces.map(make) : make({ color: colorOf(name), opacity: see ? .35 : 1 });
      const mesh = new THREE.InstancedMesh(box, material, list.length);
      const at = i => [i % W * f, Math.floor(i / (W * L)) * f, Math.floor(i / W) % L * f];
      list.forEach((i, n) => { const [x, y, z] = at(i); mesh.setMatrixAt(n, m4.makeScale(f, f, f).setPosition(x - sx/2 + f/2, y - sy/2 + f/2, z - sz/2 + f/2)); });
      mesh.userData = { p, list, at };
      group.add(mesh);
    });
    draw();
    return f;
  }
  function view(dir) {
    if (!g) return;
    const d = Math.max(...g.size) * 1.8 + 4;
    const v = { iso: [1, .8, 1], top: [0, 1, .001], front: [0, 0, 1], side: [1, 0, 0] }[dir];
    cam.position.set(...v).normalize().multiplyScalar(d); controls.target.set(0, 0, 0); controls.update(); draw();
  }
  let down;
  gl.domElement.addEventListener('pointerdown', e => down = [e.clientX, e.clientY]);
  gl.domElement.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const r = gl.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), cam);
    const hit = ray.intersectObjects(group.children)[0];
    if (hit) onPick(g.palette[hit.object.userData.p], hit.object.userData.at(hit.object.userData.list[hit.instanceId]));
  });
  return {
    view, build,
    async setPack(next) { pack = next; textures.clear(); loaded.clear(); await prepare(); },
    missing: () => [...loaded].filter(([, v]) => !v).map(([k]) => k.replace('minecraft:', '')),
    async load(next, opts) {
      g = next; await prepare();
      if (grid) scene.remove(grid);
      const s = Math.max(g.size[0], g.size[2]) + 2;
      grid = new THREE.GridHelper(s, s, 0x5fbf4a, 0x2a2a33); grid.position.y = -g.size[1] / 2;
      scene.add(grid);
      const f = build(opts); view('iso'); return f;
    }
  };
}
