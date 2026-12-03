# Vanlife Planner

A browser-based 3D planner for van conversions. Pick a van, drop in a bed, kitchen, tanks and electrics, drag
them around with snapping, and get a warnings list, bill of materials, cut list, weight and cost out the other
end. No account and no backend: your projects live in your browser, with JSON export and import.

Metric (mm and kg), prices in GBP. The bundled van is a Sprinter-class long-wheelbase high-roof panel van.

> **Read this first.** The van dimensions are planning data. Several (wheel arch position, wall curve, ribs)
> are estimates, not measurements. Prices are rough UK guide prices. Weights come from material densities.
> This is for planning and quoting a first pass, not for cutting wood or for signing off a payload.
> See [docs/van-data-sources.md](docs/van-data-sources.md).

## Run it

Needs Node 20 or newer.

```bash
npm install
npm run dev        # http://localhost:5173
```

```bash
npm run build      # type-check, then build to dist/
npm run preview    # serve the production build
npm run check      # typecheck + lint + unit tests
npm test           # unit tests only
npm run e2e        # Playwright, drives a real browser (see below)
```

`.npmrc` sets `legacy-peer-deps=true`. One of the 3D dependencies declares a peer range that lags behind
the three.js version in use, and npm would otherwise refuse to install.

## Using it

|                   |                                                                                                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Place**         | Click a part in the left panel, move over the van (it snaps to walls, floor and other parts), click to drop. `R` rotates, `Esc` cancels. Hold `Alt` to skip snapping. |
| **Move / resize** | Select tool (`V`). Drag an item to move it. Drag the dots on its faces to resize it. Everything you do in one drag is one undo step.                                  |
| **Select**        | Click, `Shift`-click to add, drag on empty space to box-select. `Ctrl+A` selects all.                                                                                 |
| **Cameras**       | `1` Orbit (cutaway view), `2` Walk (first person with collision, WASD and drag to look), `3` Top, `4` Side.                                                           |
| **Measure**       | `M`, click two points. Selected items also show live distances to walls and neighbours.                                                                               |
| **Push/pull**     | `P`. Drag a rectangle on any surface, then pull it out into a box (or type a height and press Enter).                                                                 |
| **Floorplan**     | `F`. In the top view click corners to draw a footprint, close it, give it a height. Drag its corner and edge handles to reshape.                                      |
| **Edit**          | `Ctrl+C/V/D` copy, paste, duplicate. `X` mirror, `G` group, `L` lock, `H` hide, arrows nudge. `?` lists everything.                                                   |
| **Cutouts**       | Worktops and custom boxes take rectangular holes (sink, hob) in the Properties tab. Rectangles only.                                                                  |

The right panel has four tabs: **Properties** (exact size and position, materials, cutouts, distances),
**Warnings**, **Summary** (weight against payload, cost, bill of materials, cut list with sheet layouts)
and **Surfaces** (insulation, lining and flooring for each wall).

Warnings never block you. They flag: items overlapping each other or poking through the shell, parts that need
a different mount, narrow walkways, a short bed or low headroom over it, a blocked door swing or sliding
door, clearances in front of cabinets, and total weight over payload. Dismiss ones you know about.

### Output

Export menu: PNG screenshot, bill of materials CSV, cut list CSV, **quote PDF**, **share link**, project
JSON. The quote uses the name and accent colour from Settings (white-label) and the customer name from the
Projects dialog. The share link puts the whole design compressed in the URL fragment, so it works with no
server, but it is long and anyone with it can read the design.

**Render** (`E`) runs a progressive path tracer on your GPU for a nicer picture. It loads on demand, is
slow on weak GPUs, and is the least polished part of the app (see Known limits).

## Adding things without touching code

Everything below is plain JSON, validated with zod when the app loads. A mistake gives an error naming the
file and field.

### A van

Copy `src/data/vans/sprinter-l3h2.json`, change `id` and `name`, edit the numbers. It appears in the Projects
dialog's new-project list. To use a modelled shell, set `shellGltf` and follow
[docs/van-shell-spec.md](docs/van-shell-spec.md). Label each `quality` entry honestly.

### A part

Add a file to `src/data/parts/`. Easiest is to copy a similar one. Key fields:

- `render.template`: the simple procedural look. One of `cabinet drawers shelf worktop sink hob hobtop fridge
bench tank battery inverter fusebox tap window vent bed`. Dimensions come from the item, so one template covers
  many sizes. It is always the fallback.
- `render.model` (optional): a GLB drawn instead of the template, for example `/models/parts/sink-unit.glb`.
  See [Asset pipeline](#asset-pipeline) for the stretching rules a model needs to resize properly.
- `dims`: `min`, `max`, `step`, `default` per axis (x width, y height, z depth). Drives the Properties limits.
- `mount`: `floor`, `wall`, `ceiling`, `item` (sits on another part; set `parentTags`) or `any`.
- `mass` and `cost`: formulas over `w h d` (mm), `vol` (m3) and `area` (m2). Arithmetic, `min max round ceil
floor abs sqrt`. No code is evaluated.
- `cutList`: panels with formula `qty`, `length`, `width`, the material slot and the sheet (`sheetId`).
- `clearances`, `snapPoints`, `materialSlots`, `tags`, `kind` (`cutout` for windows and vents).
- `snapPoints` are named spots as fractions of the size. A child part with mount `item` dropped anywhere on
  the top of a parent that has a snap point named after one of the child's tags lands exactly on that point
  and turns to face the way the parent faces (with object snapping off it goes where it is dropped). The
  sink unit's `tap` point is how the Tap finds its place behind the basin.

### A material or sheet

`src/data/materials.json` and `src/data/sheets.json`. Plain colours need only `baseColor`, `roughness` and
`metalness`. For a texture add a folder to `public/textures/<id>/` with `diff.jpg`, `nor.jpg`, `arm.jpg` and
set `textureId`. See `scripts/fetch-textures.py` and [docs/asset-credits.md](docs/asset-credits.md).

## Asset pipeline

All 3D models (the van shell, its decorative exterior and the 20 parts) are generated by Python scripts that drive Blender headless,
in [`tools/blender/`](tools/blender/README.md). Nothing is hand-modelled or downloaded.

```bash
pip install bpy                        # Blender as a Python module
python tools/blender/build_all.py      # writes public/models/**, deterministic, about 20 s
python tools/blender/build_all.py --previews /tmp/previews   # plus PNG previews
npx vitest run src/data/models.test.ts # checks the files against the JSON
```

Why generated GLBs, and how resizing works:

- **Why not keep the procedural parts?** Built from boxes in TypeScript they stay crude: bevels, handles, a
  lathed basin or a hob grate are tedious to write and slow to draw every frame. Blender gives real modelling
  tools (bevels, lathes, booleans, smooth normals) and the result is a static file the browser just loads.
- **Why scripts and not hand modelling?** The output is reviewable, reproducible and changes with the JSON.
  Licences are simple: everything is original.
- **Resizing.** Parts are resized in the app, so models cannot just be scaled (doors would get fat edges, a
  sink hole would turn oval). Each GLB is built at the default size and carries a "nine-slice in 3D" recipe in
  glTF extras: keep zones per axis that hold their size while the gaps stretch, rigid pieces (handles, hob,
  taps) that move with an anchor and never stretch, and door modules that repeat with the same
  `ceil(w/600)` rule as the cut list. `src/scene/partModel.ts` applies it on the CPU when the size changes,
  then box-projects UVs in metres so textures tile at real size. Details in the
  [generator README](tools/blender/README.md#how-parts-stay-correct-when-resized).
- **Loading.** A model loads the first time something uses it and is cached per file. Until then, if it
  fails, if the item has cutouts, or with "Detailed part models" off in Settings, the procedural template is
  drawn. Generated geometry is disposed when the size changes or the item goes away. Picking, shadows, the
  cutaway, walk collision and the path tracer work the same on both.
- **Exterior.** The cab, wheels, bumpers, lights and mirrors come from a separate decorative model
  (`exteriorGltf` in the van JSON), never picked. It draws nothing around the load area except trim named
  `cargo_*` (door shut lines, handles, rear lights), which is hidden while the cutaway is on because the wall
  it sits on is hidden too. Without the model, the old box cab and cylinder wheels are drawn. All exterior
  dimensions are estimates; the cab is drawn at the shell's (interior) width, so it is about 200 mm narrower
  than a real van of this class.
- **Size.** `public/models` is about 2.1 MB (shell about 470 KB, exterior about 600 KB, parts 5 to 155 KB
  each, about 1.05 MB together). A test keeps it under 8 MB.

## How it is built

React, TypeScript (strict), three.js through React Three Fiber, Zustand, Tailwind, Vite. Vitest for
unit tests and Playwright for end to end.

```
src/lib/       pure logic, no React or three: geometry, shell maths, warnings, BOM, cut list, formulas
src/snapping/  snap targets, placement solver, resize, distances
src/data/      van, part and material JSON plus the zod schemas that validate them
src/store/     Zustand: project (with undo/redo), UI state, persistence
src/scene/     3D: shell, parts, items, overlays, camera, lights
src/tools/     pointer interaction: place, move, resize, push/pull, draw, measure
src/ui/        panels and dialogs
src/app/       app shell, hotkeys, exports, quote PDF, path tracer
```

Conventions that matter when you touch the geometry: millimetres, **x across the van with +x the vehicle's
left**, y up from the finished floor, z from the rear doors toward the cab. The scene is built in millimetres
inside a group scaled by 0.001.

Saved projects have a `schemaVersion` and go through `src/lib/migrate.ts` on load, so old saves keep opening.

## Deploying (CapRover or any Docker host)

```bash
docker build -t vanlife-planner .
docker run -p 8080:80 vanlife-planner
```

The image is a static build behind nginx with SPA fallback and long-lived caching for hashed assets. For
CapRover, the `captain-definition` in the repo root is all it needs: create an app, deploy from the repo (or
`caprover deploy`). There is no database, no environment variables and nothing to configure. Serving from a
sub-path: set `VITE_BASE=/sub/` at build time (`docker build --build-arg VITE_BASE=/sub/ ...`).

## Known limits and rough edges

Honest list of what is not as good as it should be:

- **Van data is partly estimated** (see above). Only one van ships. Its modelled shell adds invented detail
  (rib sections, seals, door pressings) that looks typical, not measured. A second entry is the same van with
  the simple generated shell and the simple box cab. The exterior (cab, wheels, lamps) is generic and only
  roughly proportioned: no badges, no separate door panels, simple extruded lamps, and it is drawn at the
  load area's width. The Side and Top views are framed on the load area, so the front of the cab is cut off
  at the default zoom.
- **Part models are generic**, not any product. Proportions are ordinary campervan practice. Hardware
  shrinks proportionally when a part is made much smaller than its default. The drawer unit shows fronts,
  handles and the carcass only: the drawer boxes and runners are in the cut list, mass and cost but are not
  drawn, and its pull-out clearance is a fixed 450 mm whatever the depth. The sink unit has no tap of its own: add the Tap part, which snaps onto the deck behind
  the basin. That spot is a fixed fraction of the sink's size, so on a sink resized far from its default depth
  the tap can land a little off the basin's centre line or too close to the rim. Turn object snapping off in
  Settings to put it somewhere else.
- **Snapping is axis-aligned.** Parts can be rotated freely and still snap by their bounding box, which is
  approximate for angles that are not multiples of 90 degrees.
- **The cut list is a simple shelf-packing estimate**, not an optimiser, and ignores grain direction. Order a
  little extra.
- **Textures are JPEG, not KTX2.** There was no encoder in the build environment. Loading is lazy.
- **Path-traced render** works but is slow without a good GPU, and the lighting is a simple sky plus the
  preset lights, not a faithful copy of the live view. It was only exercised on a software renderer.
- **Performance** was not measured against a 60 fps target on real hardware. Ambient occlusion is off by
  default and switches itself off if frames drop.
- **Not tested on touch devices.** Mouse and keyboard only.
- **Share links** are long (the whole project is in the URL) and have no expiry or revocation.
- Wall-mounted and ceiling parts snap by their back face, but their own "mounting" warnings are basic.
