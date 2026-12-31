// Large-build helpers. lod(): shrink by factor f for preview. visible(): exposed block indices per palette entry, or null if over max.
export function lod(g, f) {
  if (f === 1) return g;
  const [sx, sy, sz] = g.size, size = g.size.map(n => Math.ceil(n / f)), [W, , L] = size;
  const data = new Uint16Array(size[0] * size[1] * size[2]);
  let i = 0;
  for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) {
    const row = ((z / f) | 0) * W + ((y / f) | 0) * W * L;
    for (let x = 0; x < sx; x++, i++) if (g.data[i]) data[row + ((x / f) | 0)] = g.data[i];
  }
  return { size, data, palette: g.palette };
}
export function visible(g, solid, layer, xray, max) {
  const [sx, sy, sz] = g.size, d = g.data, area = sx * sz, lists = g.palette.map(() => []);
  const from = layer ? (layer - 1) * area : 0, to = layer ? Math.min(from + area, d.length) : d.length;
  let total = 0;
  for (let i = from; i < to; i++) {
    if (!d[i]) continue;
    if (!xray) {
      const x = i % sx, z = ((i / sx) | 0) % sz, y = (i / area) | 0;
      if (x && x < sx-1 && z && z < sz-1 && solid[d[i-1]] && solid[d[i+1]] && solid[d[i-sx]] && solid[d[i+sx]] &&
          !layer && y && y < sy-1 && solid[d[i-area]] && solid[d[i+area]]) continue;
    }
    if (++total > max) return null;
    lists[d[i]].push(i);
  }
  return lists;
}
