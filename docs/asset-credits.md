# Asset credits

## Textures

All bundled textures are **CC0 (public domain)**, no attribution is required, but they are credited here
because someone made them. They were downloaded by `scripts/fetch-textures.py`, resized to 1024 x 1024 JPEG
and packed as `diff.jpg` (colour), `nor.jpg` (normal, OpenGL convention) and `arm.jpg`
(R ambient occlusion, G roughness, B metalness).

| Folder in `public/textures` | Used for          | Source                                                   |
| --------------------------- | ----------------- | -------------------------------------------------------- |
| `plywood`                   | Plywood           | [Poly Haven](https://polyhaven.com/a/plywood)            |
| `white_maple_veneer`        | Birch ply         | [Poly Haven](https://polyhaven.com/a/white_maple_veneer) |
| `oak_veneer_01`             | Oak               | [Poly Haven](https://polyhaven.com/a/oak_veneer_01)      |
| `walnut_veneer`             | Walnut            | [Poly Haven](https://polyhaven.com/a/walnut_veneer)      |
| `laminate_floor_02`         | Laminate flooring | [Poly Haven](https://polyhaven.com/a/laminate_floor_02)  |
| `anti_skid_tiles`           | Anti-slip vinyl   | [Poly Haven](https://polyhaven.com/a/anti_skid_tiles)    |
| `fabric_pattern_05`         | Check fabric      | [Poly Haven](https://polyhaven.com/a/fabric_pattern_05)  |
| `floor_tiles_06`            | Tile              | [Poly Haven](https://polyhaven.com/a/floor_tiles_06)     |
| `rubber_tiles`              | Rubber flooring   | [Poly Haven](https://polyhaven.com/a/rubber_tiles)       |
| `metal_plate_02`            | Steel             | [Poly Haven](https://polyhaven.com/a/metal_plate_02)     |
| `Cork001`                   | Cork              | [ambientCG](https://ambientcg.com/view?id=Cork001)       |
| `Foam001`                   | Insulation foam   | [ambientCG](https://ambientcg.com/view?id=Foam001)       |
| `Metal032`                  | Van metal         | [ambientCG](https://ambientcg.com/view?id=Metal032)      |

Poly Haven licence: CC0, <https://polyhaven.com/license>. ambientCG licence: CC0, <https://docs.ambientcg.com/license/>.

At 2K and 4K quality (Settings) the app streams higher-resolution versions of the Poly Haven sets directly
from the Poly Haven CDN, and falls back to the bundled 1K set if that fails (offline, blocked). Nothing is
sent to that CDN unless you pick 2K or 4K.

**Not compressed to KTX2/Basis.** The brief asked for it, but there is no GPU-texture encoder available in
the build environment, so textures are plain JPEG. They load lazily (a material's textures are only
fetched when something using it is first drawn) so the cost is deferred, not removed. The full set is 5.4 MB.

## Models

All geometry is original. Every file under `public/models/` is written by the scripts in `tools/blender/`
(run with Blender as a Python module), from the van and part JSON in this repository. No third-party meshes,
scans, kits or textures are used in them, and nothing is downloaded during the build.

- `public/models/vans/large-panel-van-lwb-high.glb`: the van shell, from `tools/blender/build_shell.py`.
- `public/models/vans/large-panel-van-lwb-high-exterior.glb`: the decorative exterior (cab, wheels, bumpers,
  lights, mirrors), from `tools/blender/build_exterior.py`. No badges or logos; the shapes are generic.
- `public/models/parts/*.glb`: one per part (20, including `drawer-unit.glb`), from
  `tools/blender/build_parts.py`.

The models carry plain colours only. Wood, fabric and metal textures come from the material the user picks
in the app (see above). The shapes are generic and are not copies of any manufacturer's product or drawings.
Blender itself (GPL) is a build tool only; its output is not covered by its licence.

## Software

Runtime libraries and their licences are in `package.json` and `node_modules/*/LICENSE`. Notably three.js,
React Three Fiber and drei (MIT), three-gpu-pathtracer (MIT), jsPDF (MIT), zustand (MIT), zod (MIT).
