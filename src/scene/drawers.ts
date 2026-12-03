// Drawer layout shared by the procedural drawer-unit template. tools/blender/build_parts.py
// (drawer_fronts) uses the same split for the modelled GLB.

/** Bottom and top (mm from the item centre) of each drawer front, lowest first: equal fronts with 3 mm gaps. */
export function drawerFronts(h: number, count = 3, plinth = 80, gap = 3): [number, number][] {
  const y0 = -h / 2 + plinth + 2
  const y1 = h / 2 - 2
  const fh = (y1 - y0 - (count - 1) * gap) / count
  return Array.from({ length: count }, (_, i) => [y0 + i * (fh + gap), y0 + i * (fh + gap) + fh])
}
