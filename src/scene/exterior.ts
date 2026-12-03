// How the decorative van exterior (public/models/vans/*-exterior.glb, made by
// tools/blender/build_exterior.py) is drawn. Mesh names carry the rules, see docs/van-shell-spec.md.

/** Meshes on the outside of the load-area walls and rear doors (shut lines, handles, brake light). */
export const CARGO_PREFIX = 'cargo_'

/** Pieces inside the cab or flat on a surface: they never need to throw a shadow. */
const NO_SHADOW = [
  'glass',
  'cab_interior',
  'cab_dash',
  'cab_seats',
  'cab_steering',
  'cab_shut_lines',
  'cab_window_rubber',
  'underbody',
  'wheel_arch_liners',
  'number_plates',
  'plate_',
  'headlight',
  'indicators',
  'grille_bars',
  'wipers',
  'mirror_glass',
]

export interface ExteriorMeshFlags {
  visible: boolean
  castShadow: boolean
  receiveShadow: boolean
}

/**
 * Visibility and shadows for one exterior mesh. With the cutaway on, the shell's near wall is hidden by
 * back-face culling, so anything drawn on the outside of the load area would float: `cargo_*` meshes
 * are hidden then. Glass and flat trim cast no shadow.
 */
export function exteriorMeshFlags(name: string, transparent: boolean, cutaway: boolean): ExteriorMeshFlags {
  const n = name.toLowerCase()
  const cargo = n.startsWith(CARGO_PREFIX)
  return {
    visible: !(cargo && cutaway),
    castShadow: !transparent && !cargo && !NO_SHADOW.some((p) => n.includes(p)),
    receiveShadow: !transparent,
  }
}
