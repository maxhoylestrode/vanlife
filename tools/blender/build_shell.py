"""Generate the modelled van shell GLB from a van JSON, following docs/van-shell-spec.md.

Run headless:  python tools/blender/build_shell.py [--van src/data/vans/sprinter-l3h2.json]
                                                  [--out public/models/vans/large-panel-van-lwb-high.glb]
                                                  [--previews DIR]

The interior is driven by the JSON numbers (length, cross-section profile, wheel arches, ribs, doors),
so the drawn shell and the numbers the app snaps and collides against agree. The cross-section is a
smooth curve through the JSON profile points instead of straight segments. Everything that is not a
named surface is decoration (ribs, seals, door panels, trims, lights) and is modelled as open sheets
facing into the load area, so the orbit view's back-face cutaway hides it together with the wall it
sits on.

Build units are millimetres; the export scales to metres.
"""

from __future__ import annotations

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402, I001  (bpy must come before bmesh)
import bmesh  # noqa: E402
from mathutils import Vector  # noqa: E402

import vlb  # noqa: E402
from vlb import Model, box, cylinder, hexc, material, orient, orient_fn, rrect, slab, torus  # noqa: E402


# -------------------------------------------------------------------------------------------------
# Cross-section curve


def catmull_rom(p0, p1, p2, p3, n, alpha=0.5):
    """Centripetal Catmull-Rom from p1 to p2 (n samples, p1 included, p2 excluded)."""

    def tj(ti, a, b):
        return ti + max(1e-9, math.dist(a, b)) ** alpha

    t0 = 0.0
    t1 = tj(t0, p0, p1)
    t2 = tj(t1, p1, p2)
    t3 = tj(t2, p2, p3)
    out = []
    for k in range(n):
        t = t1 + (t2 - t1) * k / n

        def lerp(a, b, ta, tb):
            return tuple((tb - t) / (tb - ta) * a[i] + (t - ta) / (tb - ta) * b[i] for i in range(2))

        a1 = lerp(p0, p1, t0, t1)
        a2 = lerp(p1, p2, t1, t2)
        a3 = lerp(p2, p3, t2, t3)
        b1 = lerp(a1, a2, t0, t2)
        b2 = lerp(a2, a3, t1, t3)
        out.append(lerp(b1, b2, t1, t2))
    return out


def smooth_profile(profile, max_half, max_h, per_seg=10):
    """Smooth half cross-section through every JSON point, floor edge to roof centre."""
    pts = [tuple(map(float, p)) for p in profile]
    ghost0 = (2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1])
    ghostn = (-pts[-2][0], pts[-2][1])
    P = [ghost0] + pts + [ghostn]
    out = []
    marks = []
    for i in range(1, len(P) - 2):
        marks.append(len(out))
        out += catmull_rom(P[i - 1], P[i], P[i + 1], P[i + 2], per_seg)
    marks.append(len(out))
    out.append(pts[-1])
    # Never wider or taller than the JSON says the van is.
    out = [(min(x, max_half), min(y, max_h)) for x, y in out]
    return out, marks


class Section:
    """Dense half cross-section with lookups by height."""

    def __init__(self, pts):
        self.pts = pts

    def x_at(self, y):
        p = self.pts
        if y <= p[0][1]:
            return p[0][0]
        for a, b in zip(p, p[1:]):
            if a[1] <= y <= b[1] and b[1] > a[1]:
                t = (y - a[1]) / (b[1] - a[1])
                return a[0] + (b[0] - a[0]) * t
        return p[-1][0]

    def samples(self, y0, y1, step=40.0):
        """Points of the curve between heights y0 and y1 (both included), with outward 2D normals."""
        ys = [y0] + [p[1] for p in self.pts if y0 < p[1] < y1] + [y1]
        dense = []
        for a, b in zip(ys, ys[1:]):
            n = max(1, int(math.ceil((b - a) / step)))
            dense += [a + (b - a) * k / n for k in range(n)]
        dense.append(y1)
        out = []
        for y in dense:
            x = self.x_at(y)
            e = 4.0
            xa, xb = self.x_at(max(0.0, y - e)), self.x_at(y + e)
            ya, yb = max(0.0, y - e), y + e
            dx, dy = xb - xa, yb - ya
            ln = math.hypot(dx, dy)
            out.append(((x, y), (dy / ln, -dx / ln)))
        return out


# -------------------------------------------------------------------------------------------------
# Builders


def wall_patch(sec, side, z0, z1, y0, y1, inset, step=40.0):
    """Sheet following the side wall between two heights and two z positions, `inset` mm inside the wall,
    normals toward the load area."""
    bm = bmesh.new()
    rows = []
    for (x, y), (nx, ny) in sec.samples(y0, y1, step):
        px, py = x - nx * inset, y - ny * inset
        rows.append([bm.verts.new((side * px, py, z)) for z in (z0, z1)])
    for a, b in zip(rows, rows[1:]):
        bm.faces.new((a[0], a[1], b[1], b[0]))
    return orient_fn(bm, lambda c: (-c.x, 900 - c.y, 0))


def hoop_strip(sec, da, za, db, zb, facing, step=40.0):
    """Strip running round the whole section (left floor, over the roof, right floor) between the line
    at inset da / position za and the line at inset db / position zb. `facing` is a z bias: 0 faces the
    load area, -1 / +1 faces along -z / +z (rib side walls), in between for chamfers."""
    bm = bmesh.new()
    pts = []
    for side in (1, -1):
        s = sec.samples(0.0, sec.pts[-1][1], step)
        if side == -1:
            s = list(reversed(s))[1:]
        for (x, y), (nx, ny) in s:
            pts.append((side * x, y, side * nx, ny))
    rows = [
        [bm.verts.new((x - nx * da, y - ny * da, za)), bm.verts.new((x - nx * db, y - ny * db, zb))] for x, y, nx, ny in pts
    ]
    for a, b in zip(rows, rows[1:]):
        bm.faces.new((a[0], a[1], b[1], b[0]))
    if facing in (-1, 1) and abs(da - db) > 1e-9 and abs(za - zb) < 1e-9:
        return orient(bm, (0, 0, facing))
    return orient_fn(bm, lambda c: (-c.x, 900 - c.y, facing * 900))


def open_toward(bm, skin_dir):
    """Delete faces that face the body skin (they could only ever be seen from outside the van)."""
    d = Vector(skin_dir)
    bm.normal_update()
    kill = [f for f in bm.faces if f.normal.dot(d) > 0.5]
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    return bm


def polygon_face(pts3, direction):
    bm = bmesh.new()
    vs = [bm.verts.new(p) for p in pts3]
    bm.faces.new(vs)
    bmesh.ops.triangulate(bm, faces=bm.faces[:], quad_method="BEAUTY", ngon_method="BEAUTY")
    return orient(bm, direction)


def strip_between(a_pts, b_pts, direction):
    bm = bmesh.new()
    va = [bm.verts.new(p) for p in a_pts]
    vb = [bm.verts.new(p) for p in b_pts]
    for i in range(len(va) - 1):
        bm.faces.new((va[i], va[i + 1], vb[i + 1], vb[i]))
    return orient(bm, direction)


def with_uv(bm, fn):
    uv = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for loop in f.loops:
            loop[uv].uv = fn(loop.vert.co)
    return bm


# -------------------------------------------------------------------------------------------------


def build(van, out_path, previews=None):
    vlb.reset_scene()
    vlb._MATS.clear()
    d = van["dimensions"]
    L = d["lengthMm"]
    half_max = d["widthMaxMm"] / 2
    H = d["heightMm"]
    wall_top = d["wallTopMm"]
    curve, marks = smooth_profile(van["profile"], half_max, H)
    sec = Section(curve)
    for (jx, jy), k in zip(van["profile"], marks):
        assert abs(curve[k][0] - jx) < 1e-6 and abs(curve[k][1] - jy) < 1e-6, "curve must pass through the JSON points"
    ys = [p[1] for p in curve]
    assert all(b > a for a, b in zip(ys, ys[1:])), "profile heights must increase"
    print(f"section: max half width {max(p[0] for p in curve):.1f} (JSON {half_max}), max height {max(ys):.1f} (JSON {H})")
    wt = next(i for i, p in enumerate(curve) if abs(p[1] - wall_top) < 1e-6)
    wall = curve[: wt + 1]
    roof = curve[wt:]

    m = Model()
    grey = material("surface", hexc("#c4c7ca"), 0.75)
    paint = material("body_paint", hexc("#dcdfe2"), 0.45)
    paint_dark = material("body_paint_shadow", hexc("#b9bdc2"), 0.5)
    rubber = material("seal_rubber", hexc("#1e2023"), 0.8)
    alu = material("aluminium_trim", hexc("#b4b9bf"), 0.32, 1.0)
    chrome = material("chrome", hexc("#dde1e4"), 0.15, 1.0)
    plastic = material("trim_plastic", hexc("#3b3f44"), 0.6)
    hole = material("rib_hole", hexc("#2a2d31"), 0.7)
    glass = material("bulkhead_glass", hexc("#1b2329"), 0.06, 0.3)
    lens = material("dome_lens", hexc("#f4f1e8"), 0.35, emission=hexc("#5a564c"))
    arch_mat = material("arch", hexc("#8a8f95"), 0.7)

    # ---- named surfaces (outward normals, UVs: 1 unit = 1 m)
    xf = curve[0][0]
    m.group("floor", material("surface_floor", hexc("#6c7075"), 0.8), 0)
    m.add("floor", with_uv(polygon_face([(-xf, 0, 0), (xf, 0, 0), (xf, 0, L), (-xf, 0, L)], (0, -1, 0)), lambda c: (c.x / 1000, c.z / 1000)))

    def side_strips(pts, side):
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new("UVMap")
        run = 0.0
        rows = []
        for i, (x, y) in enumerate(pts):
            if i:
                run += math.dist(pts[i - 1], pts[i])
            rows.append(([bm.verts.new((side * x, y, z)) for z in (0.0, L)], run))
        for (a, ra), (b, rb) in zip(rows, rows[1:]):
            f = bm.faces.new((a[0], a[1], b[1], b[0]))
            for loop, u in zip(f.loops, ((0, ra), (L, ra), (L, rb), (0, rb))):
                loop[uv].uv = (u[0] / 1000, u[1] / 1000)
        return orient_fn(bm, lambda c: (c.x, c.y - 900, 0))

    m.group("wall_left", grey, 25)
    m.add("wall_left", side_strips(wall, 1))
    m.group("wall_right", grey, 25)
    m.add("wall_right", side_strips(wall, -1))
    m.group("roof", grey, 25)
    m.add("roof", side_strips(roof, 1))
    m.add("roof", side_strips(roof, -1))

    ring = [(x, y) for x, y in curve] + [(-x, y) for x, y in reversed(curve[:-1])]
    for name, z, dz in (("bulkhead", L, 1), ("rear_doors", 0.0, -1)):
        m.group(name, grey, 0)
        m.add(name, with_uv(polygon_face([(x, y, z) for x, y in ring], (0, 0, dz)), lambda c: (c.x / 1000, c.y / 1000)))

    # ---- wheel arches: closed solids, rounded on the inboard top edges, flat on top where parts sit.
    for a in van["wheelArches"]:
        sign = 1 if a["side"] == "left" else -1
        # archBoxes uses the narrowest JSON width over the arch height; match it.
        hw = min(sec.x_at(0), min(x for x, y in van["profile"] if y <= a["height"]))
        inner = hw - a["intrusionMm"]
        outer = max(sec.x_at(y) for y in range(0, int(a["height"]) + 1, 20)) + 6
        w = outer - inner
        bm = box(w, a["height"], a["length"])
        sel = []
        for e in bm.edges:
            v0, v1 = e.verts[0].co, e.verts[1].co
            top = v0.y > a["height"] / 2 - 1e-6 and v1.y > a["height"] / 2 - 1e-6
            on_outer = v0.x > w / 2 - 1e-6 and v1.x > w / 2 - 1e-6
            vertical_inner = abs(v0.x - v1.x) < 1e-6 and v0.x < -w / 2 + 1e-6 and abs(v0.z - v1.z) < 1e-6
            if (top and not on_outer) or vertical_inner:
                sel.append(e)
        bmesh.ops.bevel(bm, geom=sel + list({v for e in sel for v in e.verts}), offset=60, offset_type="OFFSET", segments=6, profile=0.5, affect="EDGES", clamp_overlap=True)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        cx = (inner + outer) / 2
        vlb.transform(bm, (sign * cx, a["height"] / 2, a["zStart"] + a["length"] / 2), scale=(sign, 1, 1))
        name = f"arch_{a['side']}"
        m.group(name, arch_mat, 30)
        m.add(name, bm)

    # ---- decoration (open sheets facing the load area)
    # Ribs: hat-section hoops at each JSON rib, with lightening holes on the wall part.
    m.group("ribs", paint, 30)
    m.group("rib_holes", hole, 0)
    for r in van["ribs"]:
        z, dep, wid = r["z"], r["depthMm"], r["widthMm"]
        c = 8.0
        m.add("ribs", hoop_strip(sec, 0.5, z - wid / 2, dep - c, z - wid / 2, -1))
        m.add("ribs", hoop_strip(sec, dep - c, z - wid / 2, dep, z - wid / 2 + c, -1))
        m.add("ribs", hoop_strip(sec, dep, z - wid / 2 + c, dep, z + wid / 2 - c, 0))
        m.add("ribs", hoop_strip(sec, dep, z + wid / 2 - c, dep - c, z + wid / 2, 1))
        m.add("ribs", hoop_strip(sec, dep - c, z + wid / 2, 0.5, z + wid / 2, 1))
        for side in (1, -1):
            for yc in (420, 820, 1220):
                (x, y), (nx, ny) = sec.samples(yc, yc + 1, 10)[0]
                pts = rrect(wid - 34, 190, 12, 5)
                cx, cy = side * (x - nx * (dep + 0.6)), y - ny * (dep + 0.6)
                bm = bmesh.new()
                tx, ty = -ny, nx
                vs = [bm.verts.new((cx + side * tx * pz, cy + ty * pz, z + px)) for px, pz in pts]
                bm.faces.new(vs)
                m.add("rib_holes", orient(bm, (-side, 0, 0)))

    # Sliding door: seal frame, door inner skin, lower door card, handle, step plate.
    sd = van["doors"]["side"]
    ss = 1 if sd["side"] == "left" else -1
    z0, z1, dh = sd["zStart"], sd["zStart"] + sd["widthMm"], sd["heightMm"]
    m.group("side_door_seal", rubber, 30)
    m.add("side_door_seal", wall_patch(sec, ss, z0 - 30, z1 + 30, dh, dh + 30, 9))
    m.add("side_door_seal", wall_patch(sec, ss, z0 - 30, z0, 0, dh, 9))
    m.add("side_door_seal", wall_patch(sec, ss, z1, z1 + 30, 0, dh, 9))
    m.group("side_door", paint, 25)
    m.add("side_door", wall_patch(sec, ss, z0 + 4, z1 - 4, 4, dh - 4, 13))
    m.group("side_door_card", plastic, 25)
    m.add("side_door_card", wall_patch(sec, ss, z0 + 80, z1 - 80, 90, 1000, 19))
    m.group("side_door_handle", plastic, 30)
    hx = sec.x_at(1050) - 22
    hb = open_toward(box(26, 150, 40, 6, 2), (ss, 0, 0))
    m.add("side_door_handle", hb, (ss * (hx - 13), 1080, z1 - 120))
    hb = open_toward(box(40, 26, 110, 6, 2), (ss, 0, 0))
    m.add("side_door_handle", hb, (ss * (hx - 15), 1180, z1 - 160))
    m.group("side_door_step", alu, 0)
    m.add("side_door_step", box(110, 4, sd["widthMm"]), (ss * (xf - 55), 2, (z0 + z1) / 2))
    for k in range(18):
        m.add("side_door_step", box(90, 1.5, 6), (ss * (xf - 55), 4.6, z0 + 40 + k * (sd["widthMm"] - 80) / 17))

    # Rear doors: opening outline follows the body curve near the top corners.
    rd = van["doors"]["rear"]
    rw2, rh = rd["widthMm"] / 2, min(rd["heightMm"], H - 60)

    def x_in(y):
        return min(rw2, sec.x_at(y) - 45)

    def x_out(y):
        return min(rw2 + 25, sec.x_at(y) - 18)

    yk = [0.0] + [float(v) for v in range(60, int(rh), 60)] + [rh]
    m.group("rear_door_seal", rubber, 0)
    for s in (1, -1):
        a = [(s * x_in(y), y, 8) for y in yk]
        b = [(s * x_out(y), y, 8) for y in yk]
        m.add("rear_door_seal", strip_between(a, b, (0, 0, 1)))
    top_y = rh
    m.add("rear_door_seal", polygon_face([(-x_out(top_y), top_y, 8), (x_out(top_y), top_y, 8), (x_out(top_y + 25), top_y + 25, 8), (-x_out(top_y + 25), top_y + 25, 8)], (0, 0, 1)))
    m.add("rear_door_seal", open_toward(box(16, rh, 4), (0, 0, -1)), (0, rh / 2, 16))
    m.group("rear_doors_panel", paint, 0)
    m.group("rear_doors_skin", paint_dark, 0)
    zi, zo = 14.0, 6.0
    for s in (1, -1):
        xi = 8.0
        holes = [(220.0, 860.0), (1060.0, min(1660.0, rh - 180))]
        hx0, hx1 = 130.0, x_in(holes[1][1]) - 130
        # bands around the two openings
        bands = [(0.0, holes[0][0]), (holes[0][1], holes[1][0]), (holes[1][1], rh)]
        for y0_, y1_ in bands:
            m.add("rear_doors_panel", polygon_face([(s * xi, y0_, zi), (s * hx0, y0_, zi), (s * hx0, y1_, zi), (s * xi, y1_, zi)], (0, 0, 1)))
        m.add("rear_doors_panel", polygon_face([(s * hx0, 0, zi), (s * hx1, 0, zi), (s * hx1, holes[0][0], zi), (s * hx0, holes[0][0], zi)], (0, 0, 1)))
        m.add("rear_doors_panel", polygon_face([(s * hx0, holes[0][1], zi), (s * hx1, holes[0][1], zi), (s * hx1, holes[1][0], zi), (s * hx0, holes[1][0], zi)], (0, 0, 1)))
        m.add("rear_doors_panel", polygon_face([(s * hx0, holes[1][1], zi), (s * hx1, holes[1][1], zi), (s * hx1, rh, zi), (s * hx0, rh, zi)], (0, 0, 1)))
        ysd = [y for y in yk]
        m.add("rear_doors_panel", strip_between([(s * hx1, y, zi) for y in ysd], [(s * x_in(y), y, zi) for y in ysd], (0, 0, 1)))
        for y0_, y1_ in holes:
            m.add("rear_doors_skin", polygon_face([(s * hx0, y0_, zo), (s * hx1, y0_, zo), (s * hx1, y1_, zo), (s * hx0, y1_, zo)], (0, 0, 1)))
            # flanged edges of the openings
            for p, q, dvec in (
                ((hx0, y0_), (hx1, y0_), (0, 1, 0)),
                ((hx0, y1_), (hx1, y1_), (0, -1, 0)),
                ((hx0, y0_), (hx0, y1_), (s, 0, 0)),
                ((hx1, y0_), (hx1, y1_), (-s, 0, 0)),
            ):
                a = [(s * p[0], p[1], zo), (s * q[0], q[1], zo)]
                b = [(s * p[0], p[1], zi), (s * q[0], q[1], zi)]
                m.add("rear_doors_skin", strip_between(a, b, dvec))
    m.group("rear_door_handle", plastic, 30)
    m.add("rear_door_handle", open_toward(box(70, 190, 30, 8, 2), (0, 0, -1)), (190, 1000, zi + 15))
    m.group("rear_door_lever", chrome, 30)
    m.add("rear_door_lever", open_toward(box(26, 130, 22, 8, 3), (0, 0, -1)), (190, 1010, zi + 38))
    m.group("rear_sill", alu, 0)
    m.add("rear_sill", box(rw2 * 2, 4, 90), (0, 2, 45))
    for k in range(30):
        m.add("rear_sill", box(6, 1.5, 70), (-rw2 + 30 + k * (rw2 * 2 - 60) / 29, 4.6, 45))

    # Bulkhead: pressed stiffening bands and a window into the cab.
    m.group("bulkhead_bands", paint, 30)
    for yb in (420.0, 1000.0):
        hwb = sec.x_at(yb + 40) - 40
        bm = open_toward(box(hwb * 2, 70, 16, 7, 3), (0, 0, 1))
        m.add("bulkhead_bands", bm, (0, yb + 35, L - 8))
    wy0, wy1, ww = 1260.0, 1640.0, 880.0
    m.group("bulkhead_window_seal", rubber, 30)
    seal = vlb.ring_slab(rrect(ww + 50, wy1 - wy0 + 50, 70, 8), rrect(ww, wy1 - wy0, 50, 8), -4, 4)
    vlb.transform(seal, rotate=(math.pi / 2, 0, 0))
    open_toward(seal, (0, 0, 1))
    m.add("bulkhead_window_seal", seal, (0, (wy0 + wy1) / 2, L - 6))
    m.group("bulkhead_window", glass, 0)
    gw = slab(rrect(ww, wy1 - wy0, 50, 8), -1, 1)
    vlb.transform(gw, rotate=(math.pi / 2, 0, 0))
    open_toward(gw, (0, 0, 1))
    m.add("bulkhead_window", gw, (0, (wy0 + wy1) / 2, L - 4))

    # Floor: aluminium edge trims (gaps for arches and the side door), lashing eyes.
    m.group("floor_trim", alu, 0)
    arch_z = [(a["zStart"], a["zStart"] + a["length"], a["side"]) for a in van["wheelArches"]]
    for side_name, s in (("left", 1), ("right", -1)):
        cuts = [(za, zb) for za, zb, sn in arch_z if sn == side_name]
        if sd["side"] == side_name:
            cuts.append((z0, z1))
        cuts.sort()
        runs, cur = [], 30.0
        for za, zb in cuts:
            if za > cur:
                runs.append((cur, za))
            cur = max(cur, zb)
        if cur < L - 30:
            runs.append((cur, L - 30))
        for za, zb in runs:
            m.add("floor_trim", open_toward(box(18, 3, zb - za), (0, -1, 0)), (s * (xf - 9), 1.5, (za + zb) / 2))
            m.add("floor_trim", open_toward(box(3, 30, zb - za), (s, 0, 0)), (s * (xf - 3), 15, (za + zb) / 2))
    m.group("lashing_eyes", chrome, 40)
    m.group("lashing_plates", plastic, 0)
    eye_z = [420.0, 1050.0, 2600.0, 3800.0]
    for side_name, s in (("left", 1), ("right", -1)):
        for ez in eye_z:
            if any(za - 60 < ez < zb + 60 and sn == side_name for za, zb, sn in arch_z):
                continue
            if sd["side"] == side_name and z0 - 60 < ez < z1 + 60:
                continue
            ex = s * (xf - 90)
            m.add("lashing_plates", open_toward(slab(rrect(70, 70, 10, 4), 0, 2), (0, -1, 0)), (ex, 0, ez))
            m.add("lashing_eyes", torus(19, 3.5, 16, 6), (ex, 3, ez), scale=(1, 0.45, 1))

    # Roof: two dome lights.
    m.group("dome_light_bezel", plastic, 30)
    m.group("dome_light_lens", lens, 30)
    for lz in (700.0, L - 900.0):
        y = H
        bz = open_toward(slab(rrect(260, 110, 30, 6), -14, 0), (0, 1, 0))
        m.add("dome_light_bezel", bz, (0, y - 2, lz))
        ln = open_toward(slab(rrect(220, 78, 22, 6), -6, 0), (0, 1, 0))
        m.add("dome_light_lens", ln, (0, y - 15, lz))

    objs = m.build_objects(scale=0.001)
    for o in objs:
        tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
        print(f"  {o.name}: {tris} tris")
    for w in vlb.WARNINGS:
        print(f"  WARNING {w}")
    vlb.WARNINGS.clear()
    vlb.export_glb(objs, out_path, texcoords=True)
    print(f"{out_path}: {os.path.getsize(out_path) / 1024:.1f} KB")
    if previews:
        shell_previews(previews, L, H)


def shell_previews(dirpath, L, H):
    os.makedirs(dirpath, exist_ok=True)
    lights = [((0, H - 150, L * 0.25), 12.0), ((0, H - 150, L * 0.6), 12.0), ((0, H - 150, L * 0.9), 8.0)]
    views = {
        "shell_from_rear": ((0.0, 1300.0, 150.0), (0.0, 1000.0, L)),
        "shell_to_rear_doors": ((0.0, 1400.0, L - 200), (0.0, 900.0, 0.0)),
        "shell_side_door": ((-600.0, 1300.0, 2200.0), (900.0, 900.0, 2800.0)),
        "shell_right_wall": ((500.0, 1300.0, 900.0), (-900.0, 700.0, 1800.0)),
    }
    for name, (cam, tgt) in views.items():
        cam = tuple(v / 1000 for v in cam)
        tgt = tuple(v / 1000 for v in tgt)
        vlb.render_preview(os.path.join(dirpath, f"{name}.png"), cam, tgt, lens=16, res=(800, 560), samples=32, world=0.1, sun=False, extra_lights=[(tuple(v / 1000 for v in p), e) for p, e in lights])


def main(argv):
    van = "src/data/vans/sprinter-l3h2.json"
    out = "public/models/vans/large-panel-van-lwb-high.glb"
    previews = None
    if "--van" in argv:
        van = argv[argv.index("--van") + 1]
    if "--out" in argv:
        out = argv[argv.index("--out") + 1]
    if "--previews" in argv:
        previews = argv[argv.index("--previews") + 1]
    build(vlb.load_json(van), os.path.join(vlb.ROOT, out), previews)


if __name__ == "__main__":
    main(sys.argv[1:])
