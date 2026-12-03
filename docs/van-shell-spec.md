# Van shell model contract

The van body is either generated from the numbers in the van's JSON (the default) or loaded from a glTF
binary you provide. This page is the contract for the second option: follow it and the shell drops in
with no code changes.

```jsonc
// src/data/vans/my-van.json
{ "shellGltf": "/models/my-van.glb" /* ...the usual dimensions, still required... */ }
```

The JSON dimensions are still required and still used for everything that is not drawing: snapping,
collision, warnings, walkway checks and the cut list. The glTF only changes what you see and click on.
If the model and the numbers disagree, the numbers win and your furniture will appear to float or sink.

## Coordinate system

Metres in the file. Y up. The app converts to millimetres itself.

| Axis | Direction                                                                               | Origin                                                        |
| ---- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| x    | across the van. **+x is the vehicle's left** (the side with the sliding door in the UK) | centre line = 0                                               |
| y    | up                                                                                      | finished floor surface = 0 (floor panel top, not the chassis) |
| z    | along the van, increasing toward the cab                                                | inside face of the rear doors = 0                             |

The interior is the space you can put furniture in: x from about -0.89 to +0.89, y from 0 to about 1.97,
z from 0 to the bulkhead.

## Node names

Meshes are found by **name**, case-insensitive. Each of the first six is one mesh and is what the
Surfaces tab re-textures (lining, flooring, paint).

| Name                      | What it is                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `floor`                   | Floor, interior face.                                                              |
| `wall_left`               | Left wall (+x), including its share of the curved lower roof edge if you want.     |
| `wall_right`              | Right wall (-x).                                                                   |
| `roof`                    | Roof, interior face.                                                               |
| `bulkhead`                | Wall behind the cab.                                                               |
| `rear_doors`              | Inside of the rear doors.                                                          |
| `arch_left`, `arch_right` | Wheel arch intrusions as closed solids. Picked as "arch" so parts can sit on them. |
| anything else             | Drawn, never picked, never snapped to. Put trim, door seals and decoration here.   |

Missing names are fine, the corresponding surface just is not drawn or editable.

## Normals decide whether the cutaway works

In Orbit view the app hides the near wall and roof by drawing the shell with back-face rendering. That
only works if **normals point outward**, the way a normal closed car body would. A shell modelled with
inward-facing normals will look like a solid box from outside. Turn "Cutaway" off in Settings to draw both
sides if you cannot fix the normals.

## Materials and textures

Whatever material the mesh has in the file is replaced: surface meshes get the app's material for the
finish chosen in the Surfaces tab (or a neutral grey when none is chosen). UVs matter, because lining and
flooring tile by real-world size: **one UV unit = one metre** on the surface.

## Practical limits

- A few thousand triangles per surface is plenty. Everything is re-drawn every time you drag something.
- Keep the file under about 5 MB. It loads when the van is selected, not up front.
- One draw call per named mesh is ideal.

## Getting a starting point

Run the app in dev (`npm run dev`) and, in the browser console:

```js
const b64 = await __vanlife.dev.exportShellGlb('large-panel-van-lwb-high')
```

That returns the procedural shell as a correctly named and scaled GLB (base64). Open it in Blender,
remodel over it, export glTF binary with "+Y up", and point `shellGltf` at the result.

The bundled shell, `public/models/vans/large-panel-van-lwb-high.glb`, is generated instead by
`tools/blender/build_shell.py` straight from the van JSON (see [tools/blender/README.md](../tools/blender/README.md)).
It is the shell of the main Sprinter entry. Copy that script for a new van, or pass it another JSON with
`--van`.

## Decoration meshes and the cutaway

Meshes with other names (ribs, seals, door pressings, trims, lights) are drawn as decoration. In the orbit
view the app looks through the near wall by culling back faces, so decoration has to follow the same rule
to disappear with it:

- Make materials single-sided (in Blender, tick Backface Culling, otherwise the exporter writes
  `doubleSided` and the piece shows through the cutaway).
- Build decoration on the walls as open sheets facing into the cabin, not closed solids. A closed box on
  the wall has faces pointing out of the van that stay visible from outside.
- Keep normals pointing toward where it is seen from. Decoration receives shadows but casts none.

If the file is missing or cannot be parsed the app logs a console warning and falls back to the generated
shell, it never shows a blank van.

## Exterior model (optional)

A van can also name a decorative exterior, drawn around the shell so it looks like a van from outside:

```jsonc
{ "exteriorGltf": "/models/vans/my-van-exterior.glb" /* ...next to shellGltf... */ }
```

Same coordinate system as the shell (metres, Y up, +x the vehicle's left, y = 0 the finished floor, z = 0 the
inside of the rear doors). The ground is drawn at y = -0.62 m, so tyres should touch that. Nothing in it is
ever picked, snapped to or used for checks. Without it (or if it fails to load) the app draws a plain box cab
and cylinder wheels.

The cutaway looks into the load area through the near wall, so **never wrap the load area in a second body**:

- Put the cab ahead of the bulkhead (z beyond the van length) and make its cross-section at the bulkhead the
  shell's cross-section, so the two meet without a step.
- Below the floor anything goes: skirts, wheels, wheel arch liners and lips, bumpers.
- Anything on the outside of the load-area walls, roof or rear doors (door shut lines, handles, rear lights,
  third brake light) must be named `cargo_*`. The app hides those meshes while the cutaway is on, because
  the wall they sit on is hidden too.
- Put `glass` in the name of transparent glass meshes and give them a blended (alpha) material. Glass and
  thin trim cast no shadows; bodywork, wheels and mirrors do.
- Keep materials single-sided and under about 600 KB.

The bundled exterior is generated by `tools/blender/build_exterior.py`; every exterior figure in it is an
estimate, see [van-data-sources.md](van-data-sources.md).
