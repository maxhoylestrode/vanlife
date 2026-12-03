"""Generate public/models/parts/<part-id>.glb for every part in src/data/parts.

Run headless:  python tools/blender/build_parts.py [--previews DIR] [--only id,id]

Conventions (shared with src/scene/partModel.ts):
- metres in the file, y up, origin at the centre of the part's default-size box, +z is the front.
- built at the part's default size from its JSON; the size is stored in scene extras `vl_size` (mm).
- each mesh object has one material. Extras on the object say how the app treats it:
    vl_slot   "body" / "front" / "top" / "cushion" / "mattress": takes the app material for that slot.
              "tint": takes render.params.color from the part JSON when set.
              absent: keeps the material authored here (hardware, glass, plastics).
    vl_rigid  true: never stretched when the part is resized, only moved (and shrunk if the part is
              smaller than default). vl_anchor "x,y,z" (mm) is the point it moves with; meshes that
              share an anchor move together.
    vl_repeat "x": a door module repeated across the width. vl_count is a formula over w h d (mm)
              giving how many, e.g. "ceil(w/600)", matching the cut list.
- scene extras `vl_keep` (JSON): per axis, intervals in mm (default-size coordinates) that keep their
  size when the part is resized; everything between them stretches. `vl_keep_repeat` is the same for
  repeated door modules.

Build units below are millimetres; the export scales to metres.
"""

from __future__ import annotations

import glob
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402

import vlb  # noqa: E402
from vlb import Model, box, cylinder, hexc, lathe, material, rrect, ring_slab, slab, torus, tube  # noqa: E402

OUT = os.path.join(vlb.ROOT, "public", "models", "parts")

# Preview colours for slot materials (the app replaces these with the chosen finish).
MAT_PREVIEW = {
    "plywood": ("#d6b98c", 0.7),
    "birch-ply": ("#e6d3ad", 0.65),
    "mdf-white": ("#f1efe9", 0.6),
    "mdf-cream": ("#e6dcc3", 0.6),
    "mdf-sage": ("#8fa58a", 0.6),
    "mdf-charcoal": ("#3a3d42", 0.6),
    "steel": ("#c9ccd0", 0.35),
    "upholstery-grey": ("#7e8796", 0.95),
}


def slot_mat(slot: str, default_id: str):
    col, rough = MAT_PREVIEW.get(default_id, ("#bbbbbb", 0.6))
    return material(f"slot_{slot}", hexc(col), roughness=rough, metallic=0.6 if default_id == "steel" else 0.0)


def mats():
    return {
        "steel": material("brushed_steel", hexc("#c3c7cc"), 0.28, 1.0),
        "chrome": material("chrome", hexc("#e4e7ea"), 0.12, 1.0),
        "black": material("black_plastic", hexc("#1d1f22"), 0.55),
        "cast": material("cast_iron", hexc("#141414"), 0.7, 0.3),
        "glass_black": material("black_glass", hexc("#0c0d0f"), 0.08),
        "glass": material("window_glass", hexc("#5f7480"), 0.05, 0.0, alpha=0.38),
        "smoke": material("smoked_lid", hexc("#3a3f45"), 0.1, 0.0, alpha=0.45),
        "white": material("white_plastic", hexc("#efefec"), 0.45),
        "grey": material("grey_plastic", hexc("#8b9096"), 0.5),
        "alu": material("aluminium", hexc("#aeb3b8"), 0.35, 1.0),
        "red": material("red_plastic", hexc("#b3261e"), 0.45),
        "blue": material("blue_plastic", hexc("#1f5fa8"), 0.45),
        "yellow": material("yellow_plastic", hexc("#e0b21a"), 0.45),
        "green": material("green_plastic", hexc("#2f8f3a"), 0.45),
        "led": material("led_green", hexc("#3ddc84"), 0.3, emission=hexc("#3ddc84")),
        "label": material("label_grey", hexc("#c8ccd0"), 0.5),
        "fabric": material("pillow_fabric", hexc("#ece6da"), 0.95),
        "brass": material("brass", hexc("#c9a64a"), 0.3, 1.0),
        "rubber": material("rubber", hexc("#232426"), 0.85),
    }


class Ctx:
    """Per-part state: the part JSON, the model, keep zones and a running group counter."""

    def __init__(self, part):
        self.part = part
        self.W = part["dims"]["x"]["default"]
        self.H = part["dims"]["y"]["default"]
        self.D = part["dims"]["z"]["default"]
        self.m = Model()
        self.M = mats()
        self.keep = {"x": [], "y": [], "z": []}
        self.keep_repeat = None
        self.n = 0
        self.slots = {s["slot"]: s["default"] for s in part["materialSlots"]}

    def slot(self, slot, smooth=35.0, **extras):
        name = f"{slot}" if not extras else f"{slot}_{self._next()}"
        return self.m.group(name, slot_mat(slot, self.slots.get(slot, "plywood")), smooth, vl_slot=slot, **extras)

    def tint(self, colour):
        return self.m.group("tint", material("tint", hexc(colour), 0.55), 35.0, vl_slot="tint")

    def auth(self, key, name=None, smooth=35.0, **extras):
        return self.m.group(name or f"{key}_{self._next()}", self.M[key], smooth, **extras)

    def rigid(self, key, anchor, smooth=35.0, slot=None, **extras):
        a = ",".join(f"{v:.2f}" for v in anchor)
        if slot:
            return self.m.group(
                f"{slot}_rigid_{self._next()}", slot_mat(slot, self.slots.get(slot, "steel")), smooth, vl_slot=slot, vl_rigid=True, vl_anchor=a, **extras
            )
        return self.m.group(f"{key}_rigid_{self._next()}", self.M[key], smooth, vl_rigid=True, vl_anchor=a, **extras)

    def _next(self):
        self.n += 1
        return self.n

    def edges(self, x=None, y=None, z=None):
        """Keep zones at both ends of each axis (mm from each face)."""
        for ax, v, size in (("x", x, self.W), ("y", y, self.H), ("z", z, self.D)):
            if v is None:
                continue
            lo, hi = (v, v) if not isinstance(v, tuple) else v
            if lo:
                self.keep[ax].append([-size / 2, -size / 2 + lo])
            if hi:
                self.keep[ax].append([size / 2 - hi, size / 2])

    def keep_mid(self, ax, a, b):
        self.keep[ax].append([a, b])


# -------------------------------------------------------------------------------------------------
# Reusable pieces


def bar_handle(c: Ctx, g, x, y, z_face, length=128, vertical=True):
    """Stainless bar handle on two stand-offs, front face at z_face."""
    stand = 30
    r = 6
    for s in (-1, 1):
        dx, dy = (0, s * length / 2) if vertical else (s * length / 2, 0)
        c.m.add(g, cylinder(4.5, stand, 16, "z"), (x + dx, y + dy, z_face + stand / 2))
    L = length + 30
    c.m.add(g, cylinder(r, L, 20, "y" if vertical else "x"), (x, y, z_face + stand))


def push_latch(c: Ctx, g, x, y, z_face):
    """Round push-button latch, as used on van lockers."""
    c.m.add(g, lathe([(0, 0), (17, 0), (17, 2), (14, 4.5), (0, 4.5)], 32), (x, y, z_face), rotate=(math.pi / 2, 0, 0))
    c.m.add(g, lathe([(0, 0), (10, 0), (10, 5.5), (8, 7.5), (0, 8)], 28), (x, y, z_face), rotate=(math.pi / 2, 0, 0))


def carcass(c: Ctx, W, H, D, *, plinth=80, top_y=None, front_inset=18, back=6, top_panel=True, g=None):
    """Plywood box: two sides, top, bottom, back and a recessed kick board. Its front plane is at
    D/2 - front_inset so doors can sit in front of it. top_y is the top of the carcass."""
    g = g or c.slot("body")
    t = 18
    top_y = H / 2 if top_y is None else top_y
    bot = -H / 2
    zf = D / 2 - front_inset
    depth = zf + D / 2
    zc = (zf - D / 2) / 2
    h = top_y - bot
    for s in (-1, 1):
        c.m.add(g, box(t, h, depth, 1.0, 1), (s * (W / 2 - t / 2), bot + h / 2, zc))
    if top_panel:
        c.m.add(g, box(W - 2 * t, t, depth, 0.8, 1), (0, top_y - t / 2, zc))
    c.m.add(g, box(W - 2 * t, t, depth - (60 if plinth else 0), 0.8, 1), (0, bot + plinth + t / 2, zc - (30 if plinth else 0)))
    c.m.add(g, box(W - 2 * t, h - (plinth + t) - (t if top_panel else 0), back), (0, bot + plinth + t + (h - plinth - t - (t if top_panel else 0)) / 2, -D / 2 + back / 2))
    if plinth:
        c.m.add(g, box(W - 2 * t, plinth, t, 0.8, 1), (0, bot + plinth / 2, zf - 60 - t / 2))
    return g


def doors(c: Ctx, W, y0, y1, z_face, handle="bar", handle_y=None, gap=2.0):
    """One door module (repeated across the width by the app, see vl_repeat), front face at z_face."""
    g = c.slot("front", vl_repeat="x", vl_count="ceil(w/600)")
    t = 18
    dh = y1 - y0
    c.m.add(g, box(W - 2 * gap, dh, t, 2.5, 2), (0, (y0 + y1) / 2, z_face - t / 2))
    hx = W / 2 - 34
    if handle == "bar":
        hy = handle_y if handle_y is not None else y1 - 110
        hg = c.rigid("steel", (hx, hy, z_face), vl_repeat="x", vl_count="ceil(w/600)")
        bar_handle(c, hg, hx, hy, z_face, 128, vertical=True)
    elif handle == "latch":
        hy = handle_y if handle_y is not None else y0 + 40
        hg = c.rigid("chrome", (0, hy, z_face), vl_repeat="x", vl_count="ceil(w/600)")
        push_latch(c, hg, 0, hy, z_face)
    # Door modules keep only their own edges and the handle corner.
    return g


def finish_cabinet_keep(c: Ctx, plinth, top_keep):
    c.edges(x=60, z=(25, 60))
    if plinth:
        c.keep["y"].append([-c.H / 2, -c.H / 2 + plinth + 20])
    c.keep["y"].append([c.H / 2 - top_keep, c.H / 2])
    c.keep_repeat = {"x": [[-c.W / 2, -c.W / 2 + 60], [c.W / 2 - 60, c.W / 2]]}


# -------------------------------------------------------------------------------------------------
# Parts


def base_cabinet(c: Ctx):
    W, H, D = c.W, c.H, c.D
    carcass(c, W, H, D, plinth=80)
    doors(c, W, -H / 2 + 82, H / 2 - 2, D / 2)
    finish_cabinet_keep(c, 80, 190)


DRAWERS = 3
DRAWER_GAP = 3.0  # shadow gap between fronts, mm
DRAWER_FREE_MARGIN = 20.0  # band at each edge of a front that keeps its size when the unit is resized


def drawer_fronts(H, plinth=80):
    """(bottom, top) of each drawer front, lowest first, at height H: equal fronts between the plinth and
    a 2 mm top reveal. The procedural template in src/scene/parts.tsx uses the same split."""
    y0 = -H / 2 + plinth + 2
    y1 = H / 2 - 2
    fh = (y1 - y0 - (DRAWERS - 1) * DRAWER_GAP) / DRAWERS
    return [(y0 + i * (fh + DRAWER_GAP), y0 + i * (fh + DRAWER_GAP) + fh) for i in range(DRAWERS)]


def drawer_unit(c: Ctx):
    """Base unit with three equal drawers. Each front is its own mesh so the app (and the tests) can see
    them; the vertical keep zones cover everything except an equal band inside each front, so resizing
    the height grows or shrinks the three fronts by the same amount and the gaps stay 3 mm."""
    W, H, D = c.W, c.H, c.D
    plinth = 80
    carcass(c, W, H, D, plinth=plinth)
    fronts = drawer_fronts(H, plinth)
    zf = D / 2 - 18
    # Dark band behind the fronts so the shadow gaps read as gaps, not as the carcass edge.
    shadow = c.auth("black", "drawer_shadow", smooth=0)
    c.m.add(shadow, box(W - 36, fronts[-1][1] - fronts[0][0], 2), (0, (fronts[0][0] + fronts[-1][1]) / 2, zf - 1))
    t = 18
    for i, (yb, yt) in enumerate(fronts):
        g = c.m.group(f"drawer_front_{i + 1}", slot_mat("front", c.slots.get("front", "mdf-sage")), 35.0, vl_slot="front")
        c.m.add(g, box(W - 4, yt - yb, t, 2.5, 2), (0, (yb + yt) / 2, D / 2 - t / 2))
        # Drawer box sides peeking out of the carcass are not modelled; the front and handle are what shows.
        yc = (yb + yt) / 2
        hg = c.rigid("steel", (0, yc, D / 2))
        bar_handle(c, hg, 0, yc, D / 2, 160, vertical=False)
    c.edges(x=60, z=(25, 60))
    m = DRAWER_FREE_MARGIN
    c.keep["y"].append([-H / 2, fronts[0][0] + m])
    for (_, yt), (yb, _) in zip(fronts, fronts[1:]):
        c.keep["y"].append([yt - m, yb + m])
    c.keep["y"].append([fronts[-1][1] - m, H / 2])


def tall_cabinet(c: Ctx):
    W, H, D = c.W, c.H, c.D
    carcass(c, W, H, D, plinth=80)
    g = doors(c, W, -H / 2 + 82, H / 2 - 2, D / 2, handle_y=-H / 2 + 1000)
    del g
    # Handle sits at a fixed height from the floor: keep the band around it so it does not drift.
    c.edges(x=60, z=(25, 60))
    c.keep["y"].append([-H / 2, -H / 2 + 1100])
    c.keep["y"].append([H / 2 - 40, H / 2])
    c.keep_repeat = {"x": [[-W / 2, -W / 2 + 60], [W / 2 - 60, W / 2]]}


def wall_cabinet(c: Ctx):
    W, H, D = c.W, c.H, c.D
    carcass(c, W, H, D, plinth=0)
    doors(c, W, -H / 2 + 2, H / 2 - 2, D / 2, handle="latch", handle_y=-H / 2 + 45)
    # A thin LED strip under the front edge, the usual way lockers light a worktop.
    led = c.auth("white", "led_strip", smooth=0)
    c.m.add(led, box(W - 80, 4, 10, 1, 1), (0, -H / 2 - 2, D / 2 - 40))
    c.edges(x=60, y=(80, 40), z=(25, 60))
    c.keep_repeat = {"x": [[-W / 2, -W / 2 + 60], [W / 2 - 60, W / 2]]}


def hob_insert(c: Ctx, cx, top, cz, pw, pd, plate_slot=None, anchor=None, per_burner_anchor=False):
    """Two-burner gas hob: plate, burners with caps, cast pan supports and knobs at the front."""
    M = c.M
    anchor = anchor or (cx, top, cz)
    if plate_slot:
        gp = c.slot(plate_slot)
    else:
        gp = c.rigid("glass_black", anchor)
    c.m.add(gp, slab(rrect(pw, pd, 14, 6), 0, 6), (cx, top, cz))
    bx = pw * 0.24
    bz = cz - pd * 0.08
    for s in (-1, 1):
        a = (cx + s * bx, top, bz) if per_burner_anchor else anchor
        r = 34 if s < 0 else 42
        gs = c.rigid("steel", a)
        c.m.add(gs, lathe([(r + 14, 0), (r + 14, 3), (r + 6, 6), (r + 2, 12), (0, 12)], 36), (cx + s * bx, top + 6, bz))
        gc = c.rigid("black", a)
        c.m.add(gc, lathe([(r * 0.62, 0), (r * 0.62, 8), (r * 0.5, 11), (0, 12)], 32), (cx + s * bx, top + 18, bz))
        gg = c.rigid("cast", a, smooth=40)
        R = r + 46
        c.m.add(gg, torus(R, 4.5, 40, 8), (cx + s * bx, top + 22, bz))
        for k in range(4):
            ang = math.pi / 4 + k * math.pi / 2
            px, pz = math.cos(ang) * (R - 22), math.sin(ang) * (R - 22)
            c.m.add(gg, box(46, 9, 8, 2, 1), (cx + s * bx + px, top + 23, bz + pz), rotate=(0, -ang, 0))
            c.m.add(gg, box(8, 18, 8, 1.5, 1), (cx + s * bx + math.cos(ang) * R, top + 14, bz + math.sin(ang) * R))
    # Knobs along the front strip.
    kz = cz + pd / 2 - 34
    for kx in (-bx, bx):
        a = (cx + kx, top, kz) if per_burner_anchor else anchor
        gk = c.rigid("black", a)
        c.m.add(gk, lathe([(0, 0), (17, 0), (17, 3), (15, 16), (13, 19), (0, 19)], 28), (cx + kx, top + 6, kz))
        c.m.add(gk, box(5, 8, 26, 1.5, 1), (cx + kx, top + 27, kz))
        gm = c.rigid("chrome", a)
        c.m.add(gm, torus(18, 1.6, 32, 6), (cx + kx, top + 7, kz))


def worktop_slab(c: Ctx, W, H, D, thickness, slot="top"):
    g = c.slot(slot)
    c.m.add(g, box(W, thickness, D, 3, 2), (0, H / 2 - thickness / 2, 0))
    return g


def hob_unit(c: Ctx):
    W, H, D = c.W, c.H, c.D
    ts = 38
    carcass(c, W, H, D, plinth=80, top_y=H / 2 - ts)
    worktop_slab(c, W, H, D, ts)
    doors(c, W, -H / 2 + 82, H / 2 - ts - 3, D / 2)
    hob_insert(c, 0, H / 2, -10, 500, 380)
    finish_cabinet_keep(c, 80, 200)


def sink_unit(c: Ctx):
    W, H, D = c.W, c.H, c.D
    ts = 38
    carcass(c, W, H, D, plinth=80, top_y=H / 2 - ts)
    doors(c, W, -H / 2 + 82, H / 2 - ts - 3, D / 2)
    # Top with a round hole; the hole lies in keep zones so it stays round when the unit is resized.
    r_hole, cz = 176, 10
    outer, inner = vlb.hole_ring(W, D, r_hole, 0, cz, 48)
    gt = c.slot("top")
    c.m.add(gt, ring_slab(outer, inner, H / 2 - ts, H / 2), (0, 0, 0))
    a = (0, H / 2, cz)
    gb = c.rigid("steel", a, smooth=40)
    # Basin: one closed cross-section revolved, flange sits on the top.
    prof = [
        (196, 3), (182, 4.5), (172, 2), (171, -12), (165, -128), (150, -146), (28, -150), (28, -155),
        (152, -151), (170, -132), (176, -12), (178, -1), (196, -1),
    ]
    c.m.add(gb, lathe(prof, 56, closed=True), (0, H / 2, cz))
    gd = c.rigid("chrome", a)
    c.m.add(gd, lathe([(0, 0), (32, 0), (32, 2.5), (27, 3.5), (0, 3.5)], 32), (0, H / 2 - 150, cz))
    gdh = c.rigid("black", a)
    for k in range(6):
        ang = k * math.pi / 3
        c.m.add(gdh, box(14, 1.2, 3, 0, 1), (math.cos(ang) * 14, H / 2 - 146.2, cz + math.sin(ang) * 14), rotate=(0, -ang, 0))
    # No tap here: the Tap part is separate and snaps onto the flat deck behind the basin.
    c.edges(x=60, z=(20, 60))
    c.keep["x"].append([-200, 200])
    c.keep["z"].append([cz - 200, cz + 196])
    c.keep["y"].append([-H / 2, -H / 2 + 100])
    c.keep["y"].append([H / 2 - 240, H / 2])
    c.keep_repeat = {"x": [[-W / 2, -W / 2 + 60], [W / 2 - 60, W / 2]]}


def tap(c: Ctx):
    # Tap as its own part: x 40, y 180, z 120 by default. Base at the bottom, spout toward +z.
    W, H, D = c.W, c.H, c.D
    s = H / 180
    x, y, z = 0, -H / 2, -D / 2 + 24 * s
    g = c.slot("body")
    c.m.add(g, lathe([(0, 0), (20, 0), (20, 4), (17, 8), (0, 8)], 32), (x, y, z))
    c.m.add(g, lathe([(15, 0), (14, 92), (12.5, 104), (0, 106)], 32), (x, y + 6, z))
    R = (D / 2 - 8.5 - z) / 2
    top = H / 2 - 9
    pts = [(x, top - R - 40, z)]
    for k in range(17):
        a = math.pi * k / 16
        pts.append((x, top - R + R * math.sin(a), z + R - R * math.cos(a)))
    pts.append((x, top - R - 24, z + 2 * R))
    c.m.add(g, tube(pts, 8.5, 18), (0, 0, 0))
    ga = c.auth("black")
    c.m.add(ga, cylinder(7.5, 6, 18, "y"), (x, top - R - 27, z + 2 * R))
    c.m.add(g, box(8, 9, 50, 3, 2), (x, y + 112, z - 6), rotate=(-0.5, 0, 0))
    c.m.add(g, cylinder(9, 14, 20, "x"), (x, y + 96, z))


def fridge(c: Ctx):
    W, H, D = c.W, c.H, c.D
    t = 18
    gb = c.slot("body")
    # Housing: sides, top and bottom, open front with the fridge set in it.
    for s in (-1, 1):
        c.m.add(gb, box(t, H, D, 1, 1), (s * (W / 2 - t / 2), 0, 0))
    for s in (-1, 1):
        c.m.add(gb, box(W - 2 * t, t, D, 1, 1), (0, s * (H / 2 - t / 2), 0))
    c.m.add(gb, box(W - 2 * t, H - 2 * t, 6), (0, 0, -D / 2 + 3))
    fw, fh = W - 2 * t - 4, H - 2 * t - 4
    zf = D / 2 - 6
    gk = c.auth("black", "fridge_frame")
    # Black cabinet frame of the fridge with the door inset.
    c.m.add(gk, ring_slab(rrect(fw, fh, 10, 4), rrect(fw - 34, fh - 34, 6, 4), zf - 40, zf), rotate=(math.pi / 2, 0, 0))
    c.m.add(gk, box(fw - 6, fh - 6, 6), (0, 0, zf - 37))
    door_h = fh - 34 - 110
    gf = c.slot("front")
    c.m.add(gf, box(fw - 40, door_h, 30, 4, 3), (0, (fh - 34) / 2 - door_h / 2 + 0 - 3, zf - 20))
    # Recessed grip along the top of the door.
    gh = c.auth("grey", "grip", smooth=40)
    c.m.add(gh, box(fw - 120, 14, 8, 4, 2), (0, (fh - 34) / 2 - 22, zf - 4))
    # Ventilation grille below the door.
    gv = c.auth("black", "grille", smooth=0)
    vy = -(fh - 34) / 2 + 52
    c.m.add(gv, box(fw - 50, 86, 8), (0, vy, zf - 14))
    for k in range(7):
        c.m.add(gv, box(fw - 70, 4, 10, 1, 1), (0, vy - 33 + k * 11, zf - 8), rotate=(0.5, 0, 0))
    # Control panel with a small display.
    a = (fw / 2 - 70, vy, zf)
    gp = c.rigid("grey", a)
    c.m.add(gp, box(70, 26, 4, 2, 1), (fw / 2 - 70, vy + 26, zf - 7))
    gl = c.rigid("led", a)
    c.m.add(gl, box(26, 10, 2), (fw / 2 - 80, vy + 26, zf - 4.5))
    c.edges(x=50, y=(150, 70), z=(20, 50))


def bench(c: Ctx):
    W, H, D = c.W, c.H, c.D
    t = 18
    ch = 80
    bh = H - ch
    gb = c.slot("body")
    y0 = -H / 2
    for s in (-1, 1):
        c.m.add(gb, box(t, bh - t, D - 2 * t, 1, 1), (s * (W / 2 - t / 2), y0 + (bh - t) / 2, 0))
        c.m.add(gb, box(W, bh - t, t, 1.2, 1), (0, y0 + (bh - t) / 2, s * (D / 2 - t / 2)))
    # Lid in two halves with a hinge gap, and a finger hole.
    for s in (-1, 1):
        c.m.add(gb, box(W / 2 - 1.5, t, D, 1.2, 1), (s * (W / 4 + 0.75), y0 + bh - t / 2, 0))
    # Cushion: soft rounded block plus a piped front edge.
    gc = c.slot("cushion", smooth=50)
    c.m.add(gc, box(W - 10, ch, D - 10, 22, 4), (0, y0 + bh + ch / 2, 0))
    c.m.add(gc, tube([(-W / 2 + 26, y0 + bh + ch - 8, D / 2 - 10), (W / 2 - 26, y0 + bh + ch - 8, D / 2 - 10)], 4, 10), (0, 0, 0))
    # Front vent grilles (rigid, one per end) so the space can hold a heater or battery.
    for s in (-1, 1):
        a = (s * W / 4, y0 + bh / 2, D / 2)
        gv = c.rigid("black", a, smooth=0)
        c.m.add(gv, box(150, 70, 4, 3, 1), (s * W / 4, y0 + bh / 2 - 20, D / 2 + 2))
        for k in range(5):
            c.m.add(gv, box(130, 4, 5, 1, 1), (s * W / 4, y0 + bh / 2 - 44 + k * 12, D / 2 + 4.5))
    c.edges(x=40, y=(20, 120), z=40)


def bed(c: Ctx):
    W, H, D = c.W, c.H, c.D
    mh, dt, ft = 150, 18, 12
    fh = H - mh - dt
    y0 = -H / 2
    gb = c.slot("body")
    # Side frames (solid) and end frames with a big access opening into the garage.
    for s in (-1, 1):
        c.m.add(gb, box(ft, fh, D, 1, 1), (s * (W / 2 - ft / 2), y0 + fh / 2, 0))
    ow, oh = W - 2 * ft - 160, fh - 160
    for s in (-1, 1):
        outer = rrect(W - 2 * ft, fh, 1, 4)
        inner = rrect(ow, oh, 60, 4)
        c.m.add(gb, ring_slab(outer, inner, -ft / 2, ft / 2), (0, y0 + fh / 2, s * (D / 2 - ft / 2)), rotate=(math.pi / 2, 0, 0))
    # Cross bearers and the deck.
    for z in (-D / 4, 0, D / 4):
        c.m.add(gb, box(W - 2 * ft, 44, 44, 1, 1), (0, y0 + fh - 22, z))
    c.m.add(gb, box(W, dt, D, 1.5, 1), (0, y0 + fh + dt / 2, 0))
    # Mattress with a soft edge and a stitched border.
    gm = c.slot("mattress", smooth=50)
    my = y0 + fh + dt + mh / 2
    c.m.add(gm, box(W - 6, mh - 4, D - 6, 28, 4), (0, my - 1, 0))
    gs = c.auth("grey", "piping", smooth=50)
    for yy in (my + mh / 2 - 26, my - mh / 2 + 24):
        pts = [(x, yy, z) for x, z in rrect(W - 6 + 2, D - 6 + 2, 28, 5)]
        pts.append(pts[0])
        c.m.add(gs, tube(pts, 2.2, 6, caps=False), (0, 0, 0))
    # Two pillows at the +z end.
    for s in (-1, 1):
        a = (s * W / 4, my + mh / 2, D / 2 - 230)
        gp = c.rigid("fabric", a, smooth=60)
        c.m.add(gp, box(min(560, W / 2 - 60), 80, 360, 36, 5), (s * W / 4, my + mh / 2 + 22, D / 2 - 230))
    c.edges(x=90, y=(0, mh + dt + 60), z=90)


def shelf(c: Ctx):
    W, H, D = c.W, c.H, c.D
    gb = c.slot("body")
    c.m.add(gb, box(W, H, D, 2, 2), (0, 0, 0))
    # Fiddle rail along the front so things stay put on the road.
    c.m.add(gb, box(W - 40, 30, 12, 2, 2), (0, H / 2 + 15, D / 2 - 6))
    for s in (-1, 1):
        c.m.add(gb, box(18, 30, 30, 2, 2), (s * (W / 2 - 20 - 9), H / 2 + 15, D / 2 - 15))
    for s in (-1, 1):
        a = (s * (W / 2 - 60), -H / 2, -D / 2)
        g = c.rigid("steel", a, smooth=0)
        x = s * (W / 2 - 60)
        L = min(D - 20, 160)
        c.m.add(g, box(25, 3, L), (x, -H / 2 - 1.5, -D / 2 + L / 2))
        c.m.add(g, box(25, 120, 3), (x, -H / 2 - 60, -D / 2 + 1.5))
        diag = math.hypot(L - 20, 100)
        c.m.add(g, box(18, diag, 3), (x, -H / 2 - 55, -D / 2 + (L - 20) / 2 + 6), rotate=(math.atan2(L - 20, 100), 0, 0))
    c.edges(x=110, z=(40, 20))


def worktop(c: Ctx):
    W, H, D = c.W, c.H, c.D
    g = c.slot("body")
    c.m.add(g, box(W, H, D, 4, 3), (0, 0, 0))
    c.edges(x=20, y=20, z=20)


def hob_top(c: Ctx):
    W, H, D = c.W, c.H, c.D
    gb = c.slot("body", smooth=40)
    c.m.add(gb, slab(rrect(W, D, 14, 6), -H / 2, H / 2 - 6), (0, 0, 0))
    c.m.add(gb, ring_slab(rrect(W, D, 14, 6), rrect(W - 16, D - 16, 8, 6), H / 2 - 6, H / 2 - 2), (0, 0, 0))
    hob_insert(c, 0, H / 2 - 6, -6, W - 20, D - 20, plate_slot=None, per_burner_anchor=True)
    c.edges(x=30, z=30, y=(0, 10))


def window(c: Ctx):
    W, H, D = c.W, c.H, c.D
    fr = 70
    gb = c.slot("body", smooth=40)
    outer = rrect(W, H, 60, 8)
    inner = rrect(W - 2 * fr, H - 2 * fr, 28, 8)
    c.m.add(gb, ring_slab(outer, inner, -D / 2, D / 2), rotate=(math.pi / 2, 0, 0))
    # Raised inner lip and the blind cassette along the top.
    c.m.add(gb, ring_slab(rrect(W - 2 * fr + 24, H - 2 * fr + 24, 34, 8), inner, D / 2, D / 2 + 6), rotate=(math.pi / 2, 0, 0))
    gg = c.auth("glass", "glass", smooth=0)
    c.m.add(gg, slab(rrect(W - 2 * fr + 10, H - 2 * fr + 10, 32, 8), -2, 2), (0, 0, -D / 2 + 8), rotate=(math.pi / 2, 0, 0))
    gk = c.auth("grey", "blind_rail", smooth=40)
    c.m.add(gk, box(W - 2 * fr - 20, 16, 14, 4, 2), (0, H / 2 - fr - 8, D / 2 - 7))
    for s in (-1, 1):
        a = (s * (W / 2 - fr - 70), -H / 2 + fr, D / 2)
        g = c.rigid("black", a)
        x = s * (W / 2 - fr - 70)
        c.m.add(g, box(44, 18, 10, 3, 2), (x, -H / 2 + fr - 4, D / 2 + 5))
        c.m.add(g, box(14, 40, 12, 4, 2), (x, -H / 2 + fr - 26, D / 2 + 10))
    c.edges(x=fr + 10, y=fr + 10)


def roof_vent(c: Ctx):
    W, H, D = c.W, c.H, c.D
    fr = 36
    y0 = -H / 2
    gt = c.auth("white", "trim", smooth=40)
    # Interior trim ring (the bit you see from inside), then the liner walls up into the roof.
    c.m.add(gt, ring_slab(rrect(W, D, 34, 6), rrect(W - 2 * fr, D - 2 * fr, 18, 6), y0, y0 + 14), (0, 0, 0))
    c.m.add(gt, ring_slab(rrect(W - 2 * fr + 8, D - 2 * fr + 8, 20, 6), rrect(W - 2 * fr, D - 2 * fr, 18, 6), y0 + 14, H / 2, bottom=False), (0, 0, 0))
    # Fly screen grid.
    gs = c.auth("grey", "screen", smooth=0)
    sw, sd = W - 2 * fr - 4, D - 2 * fr - 4
    n = 18
    for k in range(1, n):
        x = -sw / 2 + sw * k / n
        c.m.add(gs, box(1.6, 2, sd), (x, y0 + 12, 0))
        z = -sd / 2 + sd * k / n
        c.m.add(gs, box(sw, 2, 1.6), (0, y0 + 13, z))
    # Fan behind the screen.
    a = (0, 0, 0)
    gf = c.rigid("black", a, smooth=30)
    c.m.add(gf, cylinder(32, 16, 28, "y"), (0, y0 + 36, 0))
    rb = min(W, D) / 2 - fr - 18
    for k in range(7):
        ang = 2 * math.pi * k / 7
        blade = slab(rrect(rb - 26, 78, 34, 6), -1.2, 1.2)
        vlb.transform(blade, (0, 0, 0), rotate=(0.32, 0, 0))
        c.m.add(gf, blade, ((rb + 26) / 2 * math.cos(ang), y0 + 38, -(rb + 26) / 2 * math.sin(ang)), rotate=(0, ang, 0))
    # Crank handle hanging at the front edge.
    a2 = (0, y0, D / 2 - fr)
    gk = c.rigid("grey", a2)
    c.m.add(gk, cylinder(9, 30, 18, "y"), (0, y0 - 6, D / 2 - fr / 2))
    c.m.add(gk, box(12, 8, 46, 3, 2), (0, y0 - 18, D / 2 - fr / 2 - 18))
    c.edges(x=fr + 6, z=fr + 6, y=(16, 0))


def battery(c: Ctx):
    W, H, D = c.W, c.H, c.D
    y0 = -H / 2
    gc = c.m.group("case", material("battery_case", hexc("#2b3440"), 0.55), 30)
    c.m.add(gc, box(W, H - 20, D, 6, 2), (0, y0 + (H - 20) / 2, 0))
    gl = c.m.group("lid", material("battery_lid", hexc("#1b2129"), 0.5), 30)
    c.m.add(gl, box(W + 2, 22, D + 2, 5, 2), (0, y0 + H - 20 - 4, 0))
    # Recessed carry handles in the end walls.
    gh = c.auth("black", "handles", smooth=30)
    for s in (-1, 1):
        c.m.add(gh, box(4, 30, 100, 3, 2), (s * (W / 2 + 1), y0 + H - 70, 0))
    # Front label panel with a state-of-charge LED bar.
    gp = c.auth("label", "label", smooth=0)
    c.m.add(gp, box(W - 80, H - 90, 1.5), (0, y0 + (H - 20) / 2 - 10, D / 2 + 0.6))
    gb = c.m.group("band", material("battery_band", hexc("#e0a93b"), 0.5), 0)
    c.m.add(gb, box(W - 80, 14, 1.8), (0, y0 + (H - 20) / 2 + (H - 90) / 2 - 22, D / 2 + 0.8))
    a = (0, y0 + 40, D / 2)
    gled = c.rigid("led", a)
    for k in range(4):
        c.m.add(gled, cylinder(3, 2, 12, "z"), (-22 + k * 14, y0 + 40, D / 2 + 1.5))
    # Terminals with bolts, red positive at -x, black negative at +x.
    top = y0 + H
    for s, col in ((-1, "red"), (1, "black")):
        x = s * (W / 2 - 55)
        a = (x, top, 0)
        gt = c.rigid("brass", a)
        c.m.add(gt, cylinder(9, 14, 20, "y"), (x, top - 4, 0))
        c.m.add(gt, cylinder(5, 12, 6, "y"), (x, top + 8, 0))
        gu = c.rigid(col, a)
        c.m.add(gu, lathe([(0, 0), (19, 0), (19, 4), (15, 7), (0, 7)], 28), (x, top - 13, 0))
    c.edges(x=70, y=(40, 40), z=20)


def inverter(c: Ctx):
    W, H, D = c.W, c.H, c.D
    cap = 14
    ga = c.auth("alu", "housing", smooth=0)
    c.m.add(ga, box(W, H - 16, D - 2 * cap, 3, 1), (0, -8, 0))
    # Cooling fins along the top.
    nf = int((W - 30) // 14)
    for k in range(nf):
        x = -(nf - 1) * 7 + k * 14
        c.m.add(ga, box(3, 16, D - 2 * cap - 10), (x, H / 2 - 8, 0))
    gk = c.auth("black", "endcaps", smooth=30)
    for s in (-1, 1):
        c.m.add(gk, box(W + 4, H + 2, cap, 6, 2), (0, 0, s * (D / 2 - cap / 2)))
    # Front: rocker switch, UK socket, status LED, ventilation slots. Rigid so they never stretch.
    zf = D / 2
    a = (0, 0, zf)
    gs = c.rigid("white", a)
    sx = W / 2 - 90
    c.m.add(gs, box(86, 86, 6, 4, 2), (sx, 0, zf + 3))
    gpin = c.rigid("black", a)
    c.m.add(gpin, box(5, 14, 3), (sx, 16, zf + 6))
    for s in (-1, 1):
        c.m.add(gpin, box(14, 5, 3), (sx + s * 22, -16, zf + 6))
    gsw = c.rigid("red", a)
    c.m.add(gsw, box(22, 34, 10, 3, 2), (-W / 2 + 46, 0, zf + 5), rotate=(0.18, 0, 0))
    gl = c.rigid("led", a)
    c.m.add(gl, cylinder(3.5, 3, 12, "z"), (-W / 2 + 46, 32, zf + 1.5))
    gv = c.auth("grey", "vents", smooth=0)
    for k in range(6):
        c.m.add(gv, box(60, 4, 2), (-W / 2 + 110 + 0, -24 + k * 10, zf + 1))
    # Back: DC terminals.
    for s, col in ((-1, "red"), (1, "black")):
        a = (s * 50, 0, -zf)
        g = c.rigid(col, a)
        c.m.add(g, cylinder(14, 18, 24, "z"), (s * 50, -10, -zf - 9))
        gb = c.rigid("brass", a)
        c.m.add(gb, cylinder(5, 12, 6, "z"), (s * 50, -10, -zf - 22))
    c.edges(x=40, y=10, z=cap + 8)


def fuse_box(c: Ctx):
    W, H, D = c.W, c.H, c.D
    gb = c.auth("black", "base", smooth=30)
    c.m.add(gb, box(W, H, D * 0.55, 5, 2), (0, 0, -D / 2 + D * 0.275))
    gl = c.auth("smoke", "lid", smooth=30)
    c.m.add(gl, box(W - 16, H - 16, D * 0.45, 8, 3), (0, 0, -D / 2 + D * 0.55 + D * 0.225 - 1))
    # Lid hinge pins and a latch tab, so it reads as a cover and not a floating block.
    for s in (-1, 1):
        c.m.add(gb, cylinder(4, 14, 12, "x"), (s * (W / 2 - 30), H / 2 - 8, -D / 2 + D * 0.55 + 2))
    c.m.add(gb, box(26, 10, 10, 2, 1), (0, -H / 2 + 3, -D / 2 + D * 0.55 + 4))
    # Two rows of blade fuses visible through the lid.
    colours = ["red", "blue", "yellow", "green", "red", "blue"]
    n = 6
    pitch = (W - 60) / n
    zf = -D / 2 + D * 0.55
    for row, yy in enumerate((H * 0.18, -H * 0.18)):
        for k in range(n):
            col = colours[(k + row * 2) % len(colours)]
            g = c.m.group(f"fuse_{col}", c.M[col], 0)
            x = -(W - 60) / 2 + pitch * (k + 0.5)
            c.m.add(g, box(pitch * 0.55, H * 0.22, 10, 1, 1), (x, yy, zf + 5))
    # Bus bar studs at the ends.
    for s in (-1, 1):
        a = (s * (W / 2 - 14), 0, 0)
        g = c.rigid("brass", a)
        c.m.add(g, cylinder(5, 14, 12, "z"), (s * (W / 2 - 14), 0, zf + 2))
        gn = c.rigid("chrome", a)
        c.m.add(gn, cylinder(8, 6, 6, "z"), (s * (W / 2 - 14), 0, zf + 6))
    c.edges(x=30, y=12, z=(0, 0))


def tank(colour, grey: bool):
    def build(c: Ctx):
        W, H, D = c.W, c.H, c.D
        g = c.tint(colour)
        c.m.add(g, box(W, H, D, 32, 4), (0, 0, 0))
        # Moulded stiffening bands round the sides.
        for yy in (-H * 0.18, H * 0.18):
            c.m.add(g, box(W + 6, 16, D + 6, 6, 2), (0, yy, 0))
        top = H / 2
        # Filler with cap (fresh) or inlet elbow (grey).
        a = (-W / 2 + 90, top, -D / 2 + 90)
        gf = c.rigid("white" if not grey else "black", a)
        c.m.add(gf, cylinder(32, 22, 32, "y"), (-W / 2 + 90, top + 9, -D / 2 + 90))
        gc = c.rigid("blue" if not grey else "black", a)
        c.m.add(gc, lathe([(0, 0), (36, 0), (36, 14), (32, 18), (0, 18)], 32), (-W / 2 + 90, top + 20, -D / 2 + 90))
        # Level sender plate with a cable gland.
        a2 = (0, top, 0)
        gs = c.rigid("grey", a2)
        c.m.add(gs, box(70, 6, 70, 4, 2), (0, top + 2, 0))
        gs2 = c.rigid("black", a2)
        c.m.add(gs2, cylinder(8, 18, 16, "y"), (0, top + 12, 0))
        # Breather elbow.
        a3 = (W / 2 - 70, top, -D / 2 + 70)
        gb = c.rigid("white", a3)
        c.m.add(gb, tube([(W / 2 - 70, top, -D / 2 + 70), (W / 2 - 70, top + 30, -D / 2 + 70), (W / 2 - 70, top + 38, -D / 2 + 62), (W / 2 - 70, top + 40, -D / 2 + 40)], 7, 14), (0, 0, 0))
        # Outlet low on the front face.
        a4 = (W / 2 - 80, -H / 2, D / 2)
        r = 22 if grey else 12
        go = c.rigid("black" if grey else "white", a4)
        c.m.add(go, cylinder(r + 8, 10, 28, "z"), (W / 2 - 80, -H / 2 + 40, D / 2 + 3))
        c.m.add(go, cylinder(r, 40, 28, "z"), (W / 2 - 80, -H / 2 + 40, D / 2 + 25))
        if grey:
            gv = c.rigid("red", a4)
            c.m.add(gv, box(14, 70, 10, 4, 2), (W / 2 - 80, -H / 2 + 40 + 35, D / 2 + 30))
        c.edges(x=110, y=50, z=110)

    return build


BUILDERS = {
    "base-cabinet": base_cabinet,
    "drawer-unit": drawer_unit,
    "bed-platform": bed,
    "bench-seat": bench,
    "fridge-slot": fridge,
    "fuse-box": fuse_box,
    "hob-top": hob_top,
    "hob-unit": hob_unit,
    "inverter": inverter,
    "leisure-battery": battery,
    "roof-vent": roof_vent,
    "shelf": shelf,
    "sink-unit": sink_unit,
    "tall-cabinet": tall_cabinet,
    "tap": tap,
    "wall-cabinet": wall_cabinet,
    "water-tank-fresh": tank("#3b8fc4", grey=False),
    "water-tank-grey": tank("#6b7280", grey=True),
    "window": window,
    "worktop": worktop,
}


def normalise_keep(keep, W, H, D):
    """Sort, clip to the part and merge overlapping intervals so the app gets a clean list."""
    out = {}
    for ax, size in (("x", W), ("y", H), ("z", D)):
        iv = sorted([max(-size / 2, a), min(size / 2, b)] for a, b in keep.get(ax, []) if b > a)
        merged = []
        for a, b in iv:
            if merged and a <= merged[-1][1]:
                merged[-1][1] = max(merged[-1][1], b)
            else:
                merged.append([a, b])
        out[ax] = [[round(a, 2), round(b, 2)] for a, b in merged]
    return out


def preview(path, W, H, D, part):
    """Three-quarter view from the front, right and above (from below for the roof vent)."""
    r = 0.5 * math.sqrt(W * W + H * H + D * D) / 1000
    if part["id"] == "roof-vent":
        dvec = (0.45, -0.75, 0.5)
    else:
        dvec = (0.55, 0.45, 0.72)
    n = math.sqrt(sum(v * v for v in dvec))
    dist = r / math.sin(math.radians(12.5))
    cam = tuple(v / n * dist for v in dvec)
    vlb.render_preview(path, cam, (0, 0, 0), lens=55, res=(480, 360), samples=24)


def build_part(pid, previews=None):
    vlb.reset_scene()
    vlb._MATS.clear()
    part = vlb.load_json(f"src/data/parts/{pid}.json")
    c = Ctx(part)
    BUILDERS[pid](c)
    objs = c.m.build_objects(scale=0.001)
    sc = bpy.context.scene
    sc["vl_size"] = json.dumps([c.W, c.H, c.D])
    sc["vl_keep"] = json.dumps(normalise_keep(c.keep, c.W, c.H, c.D))
    if c.keep_repeat:
        sc["vl_keep_repeat"] = json.dumps(normalise_keep(c.keep_repeat, c.W, c.H, c.D))
    path = os.path.join(OUT, f"{pid}.glb")
    vlb.export_glb(objs, path)
    if previews:
        preview(os.path.join(previews, f"{pid}.png"), c.W, c.H, c.D, part)
    return path


def main(argv):
    previews = None
    only = None
    if "--previews" in argv:
        previews = argv[argv.index("--previews") + 1]
        os.makedirs(previews, exist_ok=True)
    if "--only" in argv:
        only = argv[argv.index("--only") + 1].split(",")
    ids = sorted(os.path.splitext(os.path.basename(p))[0] for p in glob.glob(os.path.join(vlb.ROOT, "src/data/parts/*.json")))
    for pid in ids:
        if only and pid not in only:
            continue
        if pid not in BUILDERS:
            print(f"skip {pid}: no builder")
            continue
        path = build_part(pid, previews)
        print(f"{pid}: {os.path.getsize(path) / 1024:.1f} KB")
        for w in vlb.WARNINGS:
            print(f"  WARNING {pid} {w}")
        vlb.WARNINGS.clear()


if __name__ == "__main__":
    main(sys.argv[1:])
