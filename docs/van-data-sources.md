# Van data sources and confidence

The bundled van, `large-panel-van-lwb-high` (a Sprinter-class long-wheelbase, high-roof panel van), is
**planning data, not survey data**. Every number in `src/data/vans/sprinter-l3h2.json` carries a
confidence label in its `quality` block, and the app is built so a better number can be dropped in without
touching code. Measure your own van before you cut anything.

## Confidence labels

| Label           | Meaning                                                                        |
| --------------- | ------------------------------------------------------------------------------ |
| `verified`      | Two or more independent published sources agree.                               |
| `single-source` | One published figure, or two that disagree and the more conservative was used. |
| `estimated`     | Not published. Reasoned from photos, typical panel-van geometry, or the other numbers. |

## What is and is not solid

| Field                                  | Value used          | Confidence    | Notes |
| -------------------------------------- | ------------------- | ------------- | ----- |
| Interior length (floor, rear to bulkhead) | 4,307 mm         | single-source | Published figures conflict: 4,307 mm vs a manufacturer-derived 4,410 mm. The smaller one is used so you do not plan something that will not fit. |
| Interior height                        | 1,974 mm            | single-source | Same conflict: 1,974 mm vs 2,009 mm. Smaller used. |
| Max interior width                     | 1,787 mm            | single-source | Wall to wall at the widest point. |
| Width at floor                         | 1,740 mm            | **estimated** | Walls curve in near the floor. |
| Width between wheel arches             | 1,304 mm (1,740 - 2 x 218) | verified | Widely quoted, the one number everyone agrees on. |
| Wheel arch position, length, height    | z 1,200 / 800 / 380 | **estimated** | Position along the van in particular. Differs by wheelbase and axle. |
| Cross-section profile (wall curve, roof curve) | 7-point polyline | **estimated** | The shape is plausible, the exact radii are not published. |
| Ribs (structural cross-members)        | 5 at fixed z        | **estimated** | Real vans have more, and they vary. |
| Rear door opening                      | 1,555 x 1,846 mm    | single-source | |
| Side door opening                      | 1,260 x 1,818 mm    | single-source | Opening size only. Its position along the van is **estimated**. |
| Payload                                | 1,085 kg            | single-source | Best-case 3.5 t figure. Your plate weight will be lower once options, fuel and people are counted. |

## Where the figures came from

The numbers were collected from public dimension pages while building the app. They were not measured from a
physical van, and which page each individual figure came from was not recorded, so treat this as a reading
list rather than a citation table:

- Parkers (UK) Sprinter dimensions pages, 2018 and later
- Vans Direct (UK) Sprinter load sizing guide
- Van Shelves (UK) Sprinter dimensions article
- Mercedes-Benz Vans pages for the Sprinter panel van (UK/IE and other markets)
- Vanify (UK) conversion notes

If you can measure a van, the most useful corrections in order are: the wheel arch position and size, the
true cross-section (a cardboard template pressed against the wall and traced is plenty), and the rib
positions.

## Adding or correcting a van

1. Copy `src/data/vans/sprinter-l3h2.json`, give it a new `id` and `name`.
2. Edit the numbers. Set each `quality` entry honestly.
3. Reload. Files in `src/data/vans/` are picked up automatically and validated on load, a typo gives a
   message naming the file and field instead of a blank screen.

To use a modelled shell instead of the generated one, see [van-shell-spec.md](./van-shell-spec.md).
