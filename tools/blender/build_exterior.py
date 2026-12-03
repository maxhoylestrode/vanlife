"""Generate the decorative van exterior GLB: cab, wheels, bumpers, lights, mirrors and trim.

Run headless:  python tools/blender/build_exterior.py [--van src/data/vans/sprinter-l3h2.json]
                                                     [--out public/models/vans/large-panel-van-lwb-high-exterior.glb]
                                                     [--previews DIR]

Same axes as the shell (docs/van-shell-spec.md): metres in the file, y up, x across with +x the
vehicle's left, y = 0 on the finished floor, z = 0 on the inside face of the rear doors, z toward the
cab. The ground is at y = -0.62 (as in the app).

What is drawn, and why only this: the app looks into the load area through the near wall (the shell
is drawn with back-face culling). So the exterior must never wrap the load area. It holds only

- the cab, ahead of the bulkhead (z > length). Its cross-section at the bulkhead is the shell's own
  cross-section, so the two meet without a step or a gap;
- everything below the floor line: body skirts, wheels, arch liners and lips, bumpers, the underbody;
- the rear bumper and number plate;
- `cargo_*` meshes: shut lines, handles, rear lights and the third brake light on the outside of the
  load-area walls and rear doors. The app hides these while the cutaway is on, because the wall they sit on is
  then hidden too and they would float.

Names: glass meshes contain "glass" (transparent), everything else is opaque. Materials are single
sided. Build units are millimetres; the export scales to metres.

Every exterior dimension here is an estimate (no drawings were used): the cab proportions follow a
generic high-roof, long-wheelbase panel van of the Sprinter class, at the shell's width (the real body
is about 200 mm wider than the load-area numbers the shell is drawn at).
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
from vlb import Model, box, cylinder, hexc, lathe, material, orient, orient_fn, slab, torus, tube  # noqa: E402
from build_shell import Section, smooth_profile  # noqa: E402

GROUND = -620.0
YBOT = -280.0  # bottom edge of the body sides
YFIX = 250.0  # below this the cab side uses absolute heights (shared with the skirt and arches)
BELT = 800.0  # bottom of the cab side windows
YJ = 700.0  # top of the front wing, where the door's front edge steps forward
TYRE_R = 357.0  # 235/65 R16 class
TYRE_W = 235.0
RIM_R = 200.0


# -------------------------------------------------------------------------------------------------
# Small helpers


def hermite(t, p0, p1, m0, m1):
    t2, t3 = t * t, t * t * t
    return (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * m1


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def prism_z(outline_xy, z0, z1):
    """Closed prism from an (x, y) outline, extruded along z from z0 to z1."""
    bm = slab([(x, -y) for x, y in outline_xy], z0, z1)
    vlb.transform(bm, rotate=(math.pi / 2, 0, 0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def prism_x(outline_zy, x0, x1):
    """Closed prism from a (z, y) outline, extruded along x from x0 to x1."""
    bm = slab([(-y, z) for z, y in outline_zy], x0, x1)
    vlb.transform(bm, rotate=(0, 0, -math.pi / 2))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def rounded_d(hw, z_back, z_front, r, n=8):
    """Plan outline (x, z) of a bumper: straight sides from z_back, rounded front corners."""
    pts = [(hw, z_back)]
    for k in range(n + 1):
        a = math.pi / 2 * k / n
        pts.append((hw - r + r * math.cos(a), z_front - r + r * math.sin(a)))
    for k in range(n + 1):
        a = math.pi / 2 + math.pi / 2 * k / n
        pts.append((-hw + r + r * math.cos(a), z_front - r + r * math.sin(a)))
    pts.append((-hw, z_back))
    return pts


class Grid:
    """Shared-vertex quad mesh: one per material group, so smooth shading works across quads."""

    def __init__(self):
        self.bm = bmesh.new()
        self.v = {}

    def vert(self, key, co):
        if key not in self.v:
            self.v[key] = self.bm.verts.new(co)
        return self.v[key]

    def quad(self, keys, cos):
        vs = [self.vert(k, c) for k, c in zip(keys, cos)]
        if len(set(vs)) < 3:
            return
        try:
            self.bm.faces.new(vs)
        except ValueError:
            pass


def clean(bm, dist=0.05):
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=dist)
    bmesh.ops.dissolve_degenerate(bm, dist=dist, edges=bm.edges[:])
    kill = [f for f in bm.faces if f.calc_area() < 1e-3]
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context="VERTS")
    return bm


def cut_circle(bm, zc, yc, r, n=40):
    """Cut a round hole (polygon of n sides, in the z-y plane, through every x) out of an open surface."""
    pts = [(zc + r * math.cos(2 * math.pi * i / n), yc + r * math.sin(2 * math.pi * i / n)) for i in range(n)]
    planes = []
    for i in range(n):
        (az, ay), (bz, by) = pts[i], pts[(i + 1) % n]
        nz, ny = by - ay, -(bz - az)
        if ((az + bz) / 2 - zc) * nz + ((ay + by) / 2 - yc) * ny < 0:
            nz, ny = -nz, -ny
        planes.append(((az, ay), (nz, ny)))
        lo_z, hi_z = min(az, bz) - 2, max(az, bz) + 2
        lo_y, hi_y = min(ay, by) - 2, max(ay, by) + 2
        faces = []
        for f in bm.faces:
            zs = [v.co.z for v in f.verts]
            ys = [v.co.y for v in f.verts]
            if max(zs) >= lo_z and min(zs) <= hi_z and max(ys) >= lo_y and min(ys) <= hi_y:
                faces.append(f)
        if not faces:
            continue
        edges = list({e for f in faces for e in f.edges})
        verts = list({v for f in faces for v in f.verts})
        bmesh.ops.bisect_plane(bm, geom=faces + edges + verts, dist=0.01, plane_co=Vector((0, ay, az)), plane_no=Vector((0, ny, nz)))
    kill = []
    for f in bm.faces:
        c = f.calc_center_median()
        if all((c.z - p[0]) * q[0] + (c.y - p[1]) * q[1] < 0 for p, q in planes):
            kill.append(f)
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    return bm


def arc_band(zc, yc, r0, r1, a0, a1, x0, x1, n=24):
    """Closed solid: the ring sector between radii r0 and r1, angles a0..a1 (z-y plane), from x0 to x1."""
    bm = bmesh.new()
    rings = []
    for k in range(n + 1):
        a = a0 + (a1 - a0) * k / n
        c, s = math.cos(a), math.sin(a)
        rings.append(
            [
                bm.verts.new((x0, yc + r0 * s, zc + r0 * c)),
                bm.verts.new((x1, yc + r0 * s, zc + r0 * c)),
                bm.verts.new((x1, yc + r1 * s, zc + r1 * c)),
                bm.verts.new((x0, yc + r1 * s, zc + r1 * c)),
            ]
        )
    for a, b in zip(rings, rings[1:]):
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(rings[0])
    bm.faces.new(list(reversed(rings[-1])))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def arch_tunnel(zc, yc, r, a0, a1, x0, x1, side, n=24):
    """Inside of a wheel arch: part cylinder (axis along x) facing the wheel, closed at the inboard end."""
    bm = bmesh.new()
    rows = []
    for k in range(n + 1):
        a = a0 + (a1 - a0) * k / n
        rows.append([bm.verts.new((x, yc + r * math.sin(a), zc + r * math.cos(a))) for x in (x0, x1)])
    for a, b in zip(rows, rows[1:]):
        bm.faces.new((a[0], a[1], b[1], b[0]))
    orient_fn(bm, lambda c: (0, yc - c.y, zc - c.z))
    # Inboard end wall (faces outward, toward whoever looks into the arch).
    xin = x0 if abs(x0) < abs(x1) else x1
    cap = bmesh.new()
    vs = [cap.verts.new((xin, yc + r * math.sin(a0 + (a1 - a0) * k / n), zc + r * math.cos(a0 + (a1 - a0) * k / n))) for k in range(n + 1)]
    cap.faces.new(vs)
    bmesh.ops.triangulate(cap, faces=cap.faces[:], quad_method="BEAUTY", ngon_method="BEAUTY")
    orient(cap, (side, 0, 0))
    return bm, cap


def ribbon(path, width, place, normal, step=80.0):
    """Thin strip along a 2D polyline. `place(u, v)` maps 2D points to app space."""
    bm = bmesh.new()
    for (ua, va), (ub, vb) in zip(path, path[1:]):
        ln = math.hypot(ub - ua, vb - va)
        if ln < 1e-6:
            continue
        tu, tv = (ub - ua) / ln, (vb - va) / ln
        nu, nv = -tv * width / 2, tu * width / 2
        n = max(1, int(math.ceil(ln / step)))
        rows = []
        for k in range(n + 1):
            pu, pv = ua + (ub - ua) * k / n, va + (vb - va) * k / n
            rows.append([bm.verts.new(place(pu - nu, pv - nv)), bm.verts.new(place(pu + nu, pv + nv))])
        for a, b in zip(rows, rows[1:]):
            bm.faces.new((a[0], a[1], b[1], b[0]))
    return orient(bm, normal)


# -------------------------------------------------------------------------------------------------
# The cab shape


class Cab:
    """Cab surface as a function of the station z and a cross-section row. At the bulkhead the
    cross-section is exactly the shell's; forward of it the roof drops into the windscreen and bonnet
    and the plan narrows into rounded front corners."""

    def __init__(self, van, sec, shoulder):
        d = van["dimensions"]
        self.L = d["lengthMm"]
        self.H = d["heightMm"]
        self.wall_top = d["wallTopMm"]
        self.sec = sec
        self.shoulder = shoulder  # [(x, y_shell)] from the wall top to the crown
        rear = van["wheelArches"][0]
        self.z_axle_r = rear["zStart"] + rear["length"] / 2
        self.z_axle_f = self.z_axle_r + d["wheelbaseMm"]
        zf = self.z_axle_f
        # Estimated proportions, all relative to the front axle (see docs/van-data-sources.md).
        self.z_n = zf + 875  # front face of the body (bumper adds 75)
        self.z_cowl = zf - 75  # windscreen base
        self.z_head = self.z_cowl - 850  # windscreen top
        self.z_roof = self.z_head - 450  # high roof starts curving down
        self.y_head = 1420.0
        self.y_cowl = 760.0
        self.y_bon = 560.0
        self.r_nose = 130.0
        self.r_plan = 170.0
        self.z_door_r = self.L + 73  # B-pillar shut line
        self.z_door_f = zf - 505  # front shut line below the wing
        self.z_win0 = self.z_door_r + 60
        # Nose: side-view circle that meets the bonnet slope.
        phi = math.atan(0.35)
        self.nose_zc = self.z_n - self.r_nose
        self.nose_z0 = self.nose_zc + self.r_nose * math.sin(phi)
        self.nose_yc = self.y_bon - self.r_nose * math.cos(phi)
        self.z_plan = self.z_n - self.r_plan
        self.k_end = 0.97
        self.z_tip = self._solve(lambda z: self.tw(z) - BELT, self.z_head, self.z_cowl)
        self.z_jog = self._solve(lambda z: self.td(z) - YJ, self.z_head, self.z_cowl)

    @staticmethod
    def _solve(fn, a, b):
        for _ in range(60):
            m = (a + b) / 2
            if fn(a) * fn(m) <= 0:
                b = m
            else:
                a = m
        return (a + b) / 2

    def ytop(self, z):
        if z <= self.z_roof:
            return self.H
        if z <= self.z_head:
            h = self.z_head - self.z_roof
            return hermite((z - self.z_roof) / h, self.H, self.y_head, 0.0, -1.9 * h)
        if z <= self.z_cowl:
            t = (z - self.z_head) / (self.z_cowl - self.z_head)
            return self.y_head + (self.y_cowl - self.y_head) * t
        if z <= self.nose_z0:
            h = self.nose_z0 - self.z_cowl
            return hermite((z - self.z_cowl) / h, self.y_cowl, self.y_bon, -0.15 * h, -0.35 * h)
        dz = min(z, self.z_n) - self.nose_zc
        return self.nose_yc + math.sqrt(max(0.0, self.r_nose**2 - dz * dz))

    def sigma(self, z):
        """Height of the rounded shoulder between the side and the roof / windscreen / bonnet."""
        full = self.H - self.wall_top
        if z <= self.z_roof:
            return full
        return full + (100.0 - full) * smoothstep((z - self.z_roof) / (self.z_head - self.z_roof))

    def ysh(self, z):
        return self.ytop(z) - self.sigma(z)

    def k(self, z):
        """Plan scale of the cross-section (1 at the bulkhead)."""
        z0 = self.z_axle_f - 650
        if z <= self.z_plan:
            return 1 - (1 - self.k_end) * smoothstep((z - z0) / (self.z_plan - z0))
        hw0 = 870.0 * self.k_end
        dz = min(z, self.z_n) - self.z_plan
        hw = hw0 - self.r_plan + math.sqrt(max(0.0, self.r_plan**2 - dz * dz))
        return hw / 870.0

    def tw(self, z):
        return min(1380.0, self.ysh(z) - 45)

    def tf(self, z):
        return min(1405.0, self.ysh(z) - 20)

    def td(self, z):
        return min(1432.0, self.ysh(z) - 8)

    LOW = [-280.0, -233.0, -227.0, -120.0, 0.0, 90.0, 185.0, 250.0]

    def rows(self, z):
        """Half cross-section at station z: list of (x, y, tag) from the bottom to the crown (x >= 0)."""
        k = self.k(z)
        ysh = self.ysh(z)
        sg = self.sigma(z)
        out = [(self.sec.x_at(y) * k, y, "low") for y in self.LOW]
        tw, tf, td = self.tw(z), self.tf(z), self.td(z)
        m1 = BELT + max(0.0, tw - BELT) / 3
        m2 = BELT + 2 * max(0.0, tw - BELT) / 3
        wall = [400.0, 560.0, YJ - 3, YJ + 3, BELT - 25, BELT, m1, m2, tw, tf, td - 3, td + 3, ysh]
        for j in range(len(wall) - 2, -1, -1):
            wall[j] = min(wall[j], wall[j + 1])
        wall = [max(y, YFIX) for y in wall]
        for y in wall:
            ys = YFIX + (y - YFIX) * (self.wall_top - YFIX) / max(1e-6, ysh - YFIX)
            out.append((self.sec.x_at(ys) * k, y, "wall"))
        for xs, ys in self.shoulder[1:]:
            out.append((xs * k, ysh + (ys - self.wall_top) * sg / (self.H - self.wall_top), "sh"))
        return out

    def side_x(self, z, y):
        """x of the cab side at (z, y), for the lower band and the wall (not the shoulder)."""
        k = self.k(z)
        if y <= YFIX:
            return self.sec.x_at(y) * k
        ysh = self.ysh(z)
        ys = YFIX + (min(y, ysh) - YFIX) * (self.wall_top - YFIX) / (ysh - YFIX)
        return self.sec.x_at(ys) * k


def resample_shoulder(curve, wall_top, extra_x=(770.0, 720.0), n=14):
    """Shell cross-section from the wall top to the crown, resampled by arc length, with exact points
    at the windscreen frame and glass edges."""
    pts = [p for p in curve if p[1] >= wall_top - 1e-6]
    seg = [math.dist(a, b) for a, b in zip(pts, pts[1:])]
    total = sum(seg)
    out = []
    targets = [total * i / n for i in range(n + 1)]
    acc = 0.0
    k = 0
    for t in targets:
        while k < len(seg) - 1 and acc + seg[k] < t:
            acc += seg[k]
            k += 1
        f = 0.0 if seg[k] == 0 else (t - acc) / seg[k]
        f = max(0.0, min(1.0, f))
        a, b = pts[k], pts[k + 1]
        out.append((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f))
    for xv in extra_x:
        for a, b in zip(pts, pts[1:]):
            if (a[0] - xv) * (b[0] - xv) <= 0 and a[0] != b[0]:
                f = (xv - a[0]) / (b[0] - a[0])
                out.append((xv, a[1] + (b[1] - a[1]) * f))
                break
    out = sorted(out, key=lambda p: p[1])
    ded = [out[0]]
    for p in out[1:]:
        if math.dist(p, ded[-1]) > 8:
            ded.append(p)
        elif p[0] in extra_x:
            ded[-1] = p
    ded[0] = (pts[0][0], wall_top)
    ded[-1] = (0.0, pts[-1][1])
    return ded


def stations(cab: Cab):
    L = cab.L
    zs = {L, L + 30, cab.z_door_r - 4, cab.z_door_r + 4, cab.z_win0 - 25, cab.z_win0, L + 190}
    for k in range(9):
        zs.add(cab.z_roof + (cab.z_head - cab.z_roof) * k / 8)
    zs |= {cab.z_head + 30, cab.z_cowl - 30, cab.z_cowl, cab.z_door_f - 4, cab.z_door_f + 4}
    n = 13
    for k in range(1, n):
        zs.add(cab.z_head + (cab.z_cowl - cab.z_head) * k / n)
    zs |= {cab.z_tip, cab.z_tip + 30, cab.z_jog}
    for k in range(1, 7):
        zs.add(cab.z_cowl + (cab.nose_z0 - cab.z_cowl) * k / 7)
    phi = math.atan(0.35)
    for k in range(1, 9):
        a = phi + (math.pi / 2 - phi) * k / 8
        zs.add(cab.nose_zc + cab.r_nose * math.sin(a))
    for k in range(1, 9):
        a = math.pi / 2 * k / 8
        zs.add(cab.z_plan + cab.r_plan * math.sin(a))
    zs = sorted(zs)
    out = [zs[0]]
    for z in zs[1:]:
        if z - out[-1] > 2.0:
            out.append(z)
        else:
            out[-1] = max(out[-1], z)
    out[-1] = cab.z_n
    return out


# -------------------------------------------------------------------------------------------------


def build(van, out_path, previews=None):
    vlb.reset_scene()
    vlb._MATS.clear()
    d = van["dimensions"]
    L, H = d["lengthMm"], d["heightMm"]
    curve, _ = smooth_profile(van["profile"], d["widthMaxMm"] / 2, H)
    sec = Section(curve)
    cab = Cab(van, sec, resample_shoulder(curve, d["wallTopMm"]))
    print(f"cab: header z {cab.z_head:.0f}, cowl z {cab.z_cowl:.0f}, nose z {cab.z_n:.0f}, window tip z {cab.z_tip:.0f}, front axle z {cab.z_axle_f:.0f}")

    M = {
        "paint": material("body_paint", hexc("#e9ebed"), 0.32),
        "black": material("trim_black", hexc("#1d1f22"), 0.62),
        "shut": material("shut_line", hexc("#3a3d41"), 0.8),
        "glass": material("glass", hexc("#1e2a33"), 0.04, 0.0, alpha=0.5),
        "tyre": material("tyre_rubber", hexc("#19191b"), 0.88),
        "alloy": material("alloy", hexc("#c9cdd1"), 0.28, 1.0),
        "brake": material("brake_disc", hexc("#3b3e42"), 0.5, 0.7),
        "chrome": material("chrome", hexc("#dfe3e6"), 0.12, 1.0),
        "lamp": material("headlight", hexc("#d5dde3"), 0.08, 0.6),
        "lamp_lens": material("headlight_housing", hexc("#2c3236"), 0.1, 0.5),
        "amber": material("indicator_amber", hexc("#e2891c"), 0.3),
        "red": material("tail_red", hexc("#9e1717"), 0.22),
        "white_lamp": material("tail_white", hexc("#e6e6e3"), 0.2),
        "plate_w": material("plate_white", hexc("#f1f1ec"), 0.45),
        "plate_y": material("plate_yellow", hexc("#efc61f"), 0.45),
        "interior": material("cab_interior", hexc("#2b2d30"), 0.9),
        "seat": material("seat_fabric", hexc("#383b40"), 0.95),
        "under": material("underbody", hexc("#1a1b1d"), 0.95),
        "mirror": material("mirror_glass", hexc("#b9c3ca"), 0.05, 1.0),
    }
    m = Model()

    # ---- cab body: a quad grid over stations x cross-section rows, classified face by face
    zs = stations(cab)
    rings = [cab.rows(z) for z in zs]
    nh = len(rings[0])
    full = [[(x, y) for x, y, _ in r] + [(-x, y) for x, y, _ in reversed(r[:-1])] for r in rings]
    nr = len(full[0])
    grids = {k: Grid() for k in ("paint", "glass_ws", "glass_side", "trim", "shut")}
    ws_glass_x = 720.0
    ws_frame_x = 770.0

    def classify(zc, yc, xc, in_shoulder):
        k = cab.k(zc)
        xn = abs(xc) / k
        if in_shoulder and cab.z_head < zc < cab.z_cowl:
            if xn <= ws_glass_x + 0.5 and cab.z_head + 30 < zc < cab.z_cowl - 30:
                return "glass_ws"
            if xn <= ws_frame_x + 0.5:
                return "trim"
        if in_shoulder:
            return "paint"
        # Side window and its rubber surround.
        if cab.z_win0 < zc < cab.z_tip and BELT < yc < cab.tw(zc):
            return "glass_side"
        if cab.z_win0 - 25 < zc < cab.z_tip + 30 and BELT - 25 < yc < cab.tf(zc):
            return "trim"
        # Door shut lines: B-pillar edge, roof/A-pillar edge, jog above the wing, front edge, bottom.
        if cab.z_door_r - 4 < zc < cab.z_door_r + 4 and -230 < yc < cab.td(zc):
            return "shut"
        if cab.z_door_r < zc < cab.z_jog and abs(yc - cab.td(zc)) < 3:
            return "shut"
        if cab.z_door_f < zc < cab.z_jog and abs(yc - YJ) < 3:
            return "shut"
        if cab.z_door_f - 4 < zc < cab.z_door_f + 4 and -230 < yc < YJ:
            return "shut"
        if cab.z_door_r < zc < cab.z_door_f and abs(yc + 230) < 3:
            return "shut"
        return "paint"

    for i in range(len(zs) - 1):
        for j in range(nr - 1):
            a, b = full[i][j], full[i][j + 1]
            c, e = full[i + 1][j + 1], full[i + 1][j]
            zc = (zs[i] + zs[i + 1]) / 2
            yc = (a[1] + b[1] + c[1] + e[1]) / 4
            xc = (a[0] + b[0] + c[0] + e[0]) / 4
            jj = j if j < nh - 1 else nr - 2 - j
            tag = rings[i][jj][2], rings[i][jj + 1][2]
            in_sh = "sh" in tag
            g = classify(zc, yc, xc, in_sh)
            keys = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]
            cos = [(a[0], a[1], zs[i]), (b[0], b[1], zs[i]), (c[0], c[1], zs[i + 1]), (e[0], e[1], zs[i + 1])]
            grids[g].quad(keys, cos)

    def outward(c):
        return (c.x, c.y - 400, max(0.0, c.z - (cab.z_n - 400)))

    names = {
        "paint": ("cab_body", M["paint"], 35),
        "glass_ws": ("glass_windscreen", M["glass"], 35),
        "glass_side": ("glass_side_windows", M["glass"], 35),
        "trim": ("cab_window_rubber", M["black"], 35),
        "shut": ("cab_shut_lines", M["shut"], 35),
    }
    for key, gr in grids.items():
        bm = clean(gr.bm)
        if key == "paint":
            cut_circle(bm, cab.z_axle_f, GROUND + TYRE_R - 6 + 20, TYRE_R + 60)
        orient_fn(bm, outward)
        name, mat, sm = names[key]
        m.group(name, mat, sm)
        m.add(name, bm)

    # Front face of the body (the grille, lamps and bumper sit on it).
    last = rings[-1]
    cols = [-1.0, -0.8, -0.55, -0.3, 0.0, 0.3, 0.55, 0.8, 1.0]
    gr = Grid()
    for j in range(len(last) - 1):
        (x0, y0, _), (x1, y1, _) = last[j], last[j + 1]
        for ci in range(len(cols) - 1):
            fa, fb = cols[ci], cols[ci + 1]
            gr.quad(
                [(j, ci), (j, ci + 1), (j + 1, ci + 1), (j + 1, ci)],
                [(x0 * fa, y0, cab.z_n), (x0 * fb, y0, cab.z_n), (x1 * fb, y1, cab.z_n), (x1 * fa, y1, cab.z_n)],
            )
    m.group("cab_front", M["paint"], 0)
    m.add("cab_front", orient(clean(gr.bm), (0, 0, 1)))

    # ---- cab inside: dark lining 20 mm in from the skin, a back wall, floor, dash, seats, wheel
    lz = [L + 15] + [z for z in zs if L + 300 < z < cab.z_cowl][::3] + [cab.z_head, cab.z_head + 30, cab.z_cowl - 30, cab.z_cowl + 20]
    lz = sorted(set(round(z, 3) for z in lz))
    lining = Grid()

    def inset(x, y, amt=20.0):
        dx, dy = x, y - 700
        ln = math.hypot(dx, dy) or 1
        return x - dx / ln * amt, y - dy / ln * amt

    lrings = []
    for z in lz:
        r = [(x, y) for x, y, t in cab.rows(z) if y >= 185 or t == "sh"]
        lrings.append([inset(x, y) for x, y in r] + [inset(-x, y) for x, y in reversed(r[:-1])])
    nl = len(lrings[0])
    for i in range(len(lz) - 1):
        for j in range(nl - 1):
            a, b, c, e = lrings[i][j], lrings[i][j + 1], lrings[i + 1][j + 1], lrings[i + 1][j]
            zc = (lz[i] + lz[i + 1]) / 2
            xc = (a[0] + b[0] + c[0] + e[0]) / 4
            yc = (a[1] + b[1] + c[1] + e[1]) / 4
            if cab.z_head + 30 < zc < cab.z_cowl - 30 and abs(xc) / cab.k(zc) < ws_glass_x and yc > cab.ysh(zc):
                continue
            lining.quad(
                [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)],
                [(a[0], a[1], lz[i]), (b[0], b[1], lz[i]), (c[0], c[1], lz[i + 1]), (e[0], e[1], lz[i + 1])],
            )
    lbm = clean(lining.bm)
    orient_fn(lbm, lambda c: (-c.x, 700 - c.y, 0))
    m.group("cab_interior", M["interior"], 30)
    m.add("cab_interior", lbm)
    back = lrings[0]
    bw = bmesh.new()
    bw.faces.new([bw.verts.new((x, y, L + 15)) for x, y in back])
    bmesh.ops.triangulate(bw, faces=bw.faces[:], quad_method="BEAUTY", ngon_method="BEAUTY")
    m.add("cab_interior", orient(bw, (0, 0, 1)))
    m.add("cab_interior", orient(box(1700, 4, cab.z_cowl - L - 300, omit=("-y",)), (0, 1, 0)), (0, 60, (L + cab.z_cowl - 300) / 2 + 15))
    m.group("cab_dash", M["interior"], 30)
    dz0, dz1 = cab.z_cowl - 520, cab.z_cowl - 20
    m.add("cab_dash", box(1660, 330, dz1 - dz0, 40, 3), (0, 545, (dz0 + dz1) / 2))
    m.add("cab_dash", box(1500, 60, 220, 25, 2), (0, 730, dz0 + 120))
    m.group("cab_seats", M["seat"], 30)
    for sx, w in ((-440.0, 500.0), (430.0, 760.0)):
        m.add("cab_seats", box(w, 140, 500, 40, 1), (sx, 420, L + 560))
        m.add("cab_seats", box(w, 300, 240, 30, 1), (sx, 230, L + 560))
        m.add("cab_seats", box(w, 640, 120, 45, 1), (sx, 820, L + 290), rotate=(-0.2, 0, 0))
        for hx in ((sx,) if w < 600 else (sx - 190, sx + 190)):
            m.add("cab_seats", box(260, 170, 90, 35, 1), (hx, 1230, L + 210), rotate=(-0.2, 0, 0))
    m.group("cab_steering", M["black"], 40)
    swc = (-440.0, 880.0, L + 1000)
    m.add("cab_steering", torus(185, 15, 28, 6), swc, rotate=(-math.radians(62), 0, 0))
    m.add("cab_steering", cylinder(30, 380, 10, "z"), (swc[0], swc[1] - 90, swc[2] + 170), rotate=(math.radians(28), 0, 0))
    m.add("cab_steering", box(380, 26, 40, 10, 2), swc, rotate=(-math.radians(62), 0, 0))

    # ---- below the floor: skirts along the load area, underbody lining, arch liners and lips
    zr, zf = cab.z_axle_r, cab.z_axle_f
    wy = GROUND + TYRE_R - 6  # wheel centre height
    arch_c = wy + 20
    arch_r = TYRE_R + 60
    sk = Grid()
    skz = [-40.0] + [float(z) for z in range(200, int(L), 200)] + [L]
    sky = [YBOT, -233.0, -227.0, -150.0, -80.0, 0.0]
    for s in (1, -1):
        for i in range(len(skz) - 1):
            for j in range(len(sky) - 1):
                pts = [(skz[i], sky[j]), (skz[i], sky[j + 1]), (skz[i + 1], sky[j + 1]), (skz[i + 1], sky[j])]
                sk.quad([(s, i + di, j + dj) for di, dj in ((0, 0), (0, 1), (1, 1), (1, 0))], [(s * sec.x_at(0), y, z) for z, y in pts])
    sbm = clean(sk.bm)
    cut_circle(sbm, zr, arch_c, arch_r)
    orient_fn(sbm, lambda c: (c.x, 0, 0))
    m.group("skirt", M["paint"], 0)
    m.add("skirt", sbm)

    m.group("underbody", M["under"], 0)
    ub = Grid()
    uz = sorted({-40.0, float(L), cab.z_n - 150} | {float(z) for z in range(200, int(cab.z_n - 150), 200)})
    for s in (1, -1):
        for i in range(len(uz) - 1):
            for j, (y0, y1) in enumerate(((YBOT, -140.0), (-140.0, 0.0), (0.0, YFIX))):
                if y0 >= 0 and uz[i + 1] <= L:
                    continue
                cos = [(s * (cab.side_x(z, y) - 15), y, z) for z, y in ((uz[i], y0), (uz[i], y1), (uz[i + 1], y1), (uz[i + 1], y0))]
                ub.quad([(s, i + di, j + dj) for di, dj in ((0, 0), (0, 1), (1, 1), (1, 0))], cos)
    ubm = clean(ub.bm)
    for zc_ in (cab.z_axle_r, cab.z_axle_f):
        cut_circle(ubm, zc_, arch_c, arch_r + 8, 32)
    m.add("underbody", orient_fn(ubm, lambda c: (-c.x, 0, 0)))

    a_lo = math.asin((YBOT - arch_c) / arch_r)
    a0, a1 = a_lo, math.pi - a_lo
    m.group("wheel_arch_liners", M["under"], 30)
    m.group("wheel_arch_lips", M["black"], 30)
    m.group("arch_covers", M["paint"], 0)
    arch = van["wheelArches"][0]
    arch_outer = max(sec.x_at(y) for y in range(0, int(arch["height"]) + 1, 20)) + 6
    for s in (1, -1):
        # rear: inside the shell's arch box above the floor, so only the part below shows
        t, cap = arch_tunnel(zr, arch_c, arch_r + 8, a0, a1, s * 655, s * (sec.x_at(0) - 2), s)
        m.add("wheel_arch_liners", t)
        m.add("wheel_arch_liners", cap)
        # dark arch opening painted on the outside of the shell's arch box, above the floor
        top = [(zr + arch_r * math.cos(a), arch_c + arch_r * math.sin(a)) for a in [math.asin(-arch_c / arch_r) + (math.pi - 2 * math.asin(-arch_c / arch_r)) * k / 24 for k in range(25)]]
        bm = bmesh.new()
        bm.faces.new([bm.verts.new((s * (arch_outer + 0.8), y, z)) for z, y in top])
        bmesh.ops.triangulate(bm, faces=bm.faces[:], quad_method="BEAUTY", ngon_method="BEAUTY")
        m.add("wheel_arch_liners", orient(bm, (s, 0, 0)))
        # the shell's arch box sticks out of the wall a little: dress its outer face in body paint
        cv = Grid()
        cz = [arch["zStart"] + arch["length"] * q / 8 for q in range(9)]
        cy = [0.0, arch["height"] / 2, float(arch["height"])]
        for i in range(8):
            for j in range(2):
                cv.quad([(i + di, j + dj) for di, dj in ((0, 0), (0, 1), (1, 1), (1, 0))], [(s * (arch_outer + 0.6), cy[j + dj], cz[i + di]) for di, dj in ((0, 0), (0, 1), (1, 1), (1, 0))])
        cbm = clean(cv.bm)
        cut_circle(cbm, zr, arch_c, arch_r, 32)
        m.add("arch_covers", orient(cbm, (s, 0, 0)))
        lip = arc_band(zr, arch_c, arch_r - 25, arch_r + 45, a0, a1, s * (sec.x_at(0) - 6), s * (arch_outer + 24))
        m.add("wheel_arch_lips", lip)
        # front: cut into the cab side
        xb = cab.side_x(zf, 0)
        t, cap = arch_tunnel(zf, arch_c, arch_r + 8, a0, a1, s * 600, s * (xb - 2), s)
        m.add("wheel_arch_liners", t)
        m.add("wheel_arch_liners", cap)
        lip = arc_band(zf, arch_c, arch_r - 25, arch_r + 45, a0, a1, s * (xb - 8), s * (xb + 34))
        m.add("wheel_arch_lips", lip)

    # ---- wheels
    m.group("wheel_tyres", M["tyre"], 40)
    m.group("wheel_rims", M["alloy"], 35)
    m.group("wheel_hubs", M["chrome"], 40)
    m.group("wheel_brakes", M["brake"], 30)
    hw_t = TYRE_W / 2
    tyre_prof = [
        (RIM_R, -hw_t + 18), (225, -hw_t + 3), (280, -hw_t), (330, -hw_t + 9), (350, -hw_t + 26), (357, -hw_t + 50),
        (357, hw_t - 50), (350, hw_t - 26), (330, hw_t - 9), (280, hw_t), (225, hw_t - 3), (RIM_R, hw_t - 18),
    ]
    wx = 770.0
    for z in (zr, zf):
        for s in (1, -1):
            centre = (s * wx, wy, z)

            def place(bm, mirror=s):
                # built around +y with the outer face at +y; turn to +x, mirror for the right side
                vlb.transform(bm, rotate=(0, 0, -math.pi / 2))
                if mirror < 0:
                    vlb.transform(bm, scale=(-1, 1, 1))
                vlb.transform(bm, translate=centre)
                return bm

            m.add("wheel_tyres", place(lathe(tyre_prof, 32, closed=True)))
            barrel = lathe(
                [(RIM_R + 5, hw_t - 16), (RIM_R + 2, hw_t - 10), (RIM_R - 6, hw_t - 12), (RIM_R - 14, hw_t - 26), (RIM_R - 16, hw_t - 50), (RIM_R - 18, -hw_t + 30)],
                28,
                cap_axis=False,
            )
            orient_fn(barrel, lambda c: (0, 1, 0) if c.y > hw_t - 14 else (-c.x, 0, -c.z))
            m.add("wheel_rims", place(barrel))
            disc = slab(vlb.circle(96, 24), hw_t - 52, hw_t - 44)
            m.add("wheel_rims", place(disc))
            for q in range(5):
                ang = 2 * math.pi * q / 5
                sp = slab([(-34, 70), (34, 70), (24, RIM_R - 14), (-24, RIM_R - 14)], hw_t - 50, hw_t - 34)
                vlb.transform(sp, rotate=(0, ang, 0))
                m.add("wheel_rims", place(sp))
            cap_ = lathe([(0, hw_t - 26), (34, hw_t - 28), (46, hw_t - 36), (48, hw_t - 46), (0, hw_t - 46)], 20)
            m.add("wheel_hubs", place(cap_))
            for q in range(6):
                ang = 2 * math.pi * q / 6 + math.pi / 6
                nut = cylinder(9, 10, 6, "y")
                vlb.transform(nut, translate=(math.cos(ang) * 68, hw_t - 39, math.sin(ang) * 68))
                m.add("wheel_hubs", place(nut))
            brake = cylinder(178, 18, 24, "y")
            vlb.transform(brake, translate=(0, hw_t - 82, 0))
            m.add("wheel_brakes", place(brake))

    # ---- front: bumper, grille, lamps, plate, wipers
    zn = cab.z_n
    m.group("bumper_front", M["black"], 30)
    bhw = cab.side_x(zf + 520, -100) + 14
    m.add("bumper_front", slab(rounded_d(bhw, zf + arch_r + 50, zn + 75, 230), -300, -30))
    m.add("bumper_front", slab(rounded_d(bhw - 10, zf + arch_r + 50, zn + 62, 220), -30, 40))
    m.group("bumper_front_grille", M["under"], 0)
    m.add("bumper_front_grille", prism_z([(-420, -260), (420, -260), (440, -200), (-440, -200)], zn + 60, zn + 76))
    m.group("number_plates", M["plate_w"], 0)
    m.add("number_plates", box(520, 111, 4, 0, 1), (0, -115, zn + 78))
    m.group("plate_recess", M["under"], 0)
    m.add("plate_recess", box(548, 135, 3, 0, 1), (0, -115, zn + 76))
    m.group("fog_lights", M["lamp"], 30)
    for s in (1, -1):
        m.add("fog_lights", cylinder(42, 8, 24, "z"), (s * 600, -150, zn + 73))
    m.group("grille", M["black"], 30)
    m.add("grille", prism_z([(-380, 70), (380, 70), (415, 380), (-415, 380)], zn - 10, zn + 22))
    m.group("grille_bars", M["chrome"], 30)
    for gy in (150.0, 235.0, 320.0):
        w = 380 + 35 * (gy - 70) / 310
        m.add("grille_bars", box(2 * w - 40, 16, 8, 3, 1), (0, gy, zn + 26))
    m.group("headlights", M["lamp_lens"], 30)
    m.group("headlight_reflectors", M["chrome"], 30)
    m.group("headlight_drl", M["white_lamp"], 30)
    m.group("indicators", M["amber"], 30)
    for s in (1, -1):
        hl = [(430, 240), (652, 262), (658, 372), (610, 410), (430, 398)]
        m.add("headlights", prism_z([(s * x, y) for x, y in hl], zn - 30, zn + 16))
        for cx_, r_ in ((500.0, 52.0), (590.0, 44.0)):
            m.add("headlight_reflectors", cylinder(r_, 6, 18, "z"), (s * cx_, 322, zn + 17))
            m.add("headlight_reflectors", cylinder(r_ * 0.45, 10, 12, "z"), (s * cx_, 322, zn + 20))
        m.add("headlight_drl", prism_z([(s * x, y) for x, y in [(440, 384), (605, 396), (640, 372), (440, 372)]], zn + 10, zn + 19))
        m.add("indicators", prism_z([(s * x, y) for x, y in [(440, 250), (645, 270), (648, 286), (440, 266)]], zn + 10, zn + 19))
    m.group("wipers", M["black"], 30)
    wz = cab.z_cowl - 70
    slope = math.atan((cab.y_head - cab.y_cowl) / (cab.z_cowl - cab.z_head))
    for x0 in (-640.0, 40.0):
        m.add("wipers", box(600, 9, 16, 3, 1), (x0 + 300, cab.ytop(wz) + 9, wz), rotate=(slope, 0, 0))

    # ---- sides of the cab: mirrors, door handles
    m.group("mirrors", M["black"], 35)
    m.group("mirror_glass", M["mirror"], 30)
    m.group("door_handles", M["black"], 30)
    for s in (1, -1):
        zb = cab.z_tip - 40
        xb = cab.side_x(zb, 820)
        head = (s * (xb + 215), 1010.0, zb - 60)
        m.add("mirrors", box(185, 340, 115, 34, 3), head)
        m.add("mirror_glass", box(160, 300, 4, 0, 1), (head[0], head[1], head[2] - 59))
        m.add("mirrors", box(70, 90, 150, 18, 2), (s * (xb + 10), 830, zb))
        m.add("mirrors", tube([(s * (xb + 20), 840, zb), (s * (xb + 90), 880, zb - 30), (head[0] - s * 60, 930, head[2])], 15, 12))
        m.add("mirrors", tube([(s * (xb + 20), 800, zb + 20), (s * (xb + 80), 800, zb - 20), (head[0] - s * 60, 880, head[2] + 10)], 11, 12))
        hz = cab.z_door_r + 120
        m.add("door_handles", box(140, 32, 22, 9, 2), (s * (cab.side_x(hz, 760) + 9), 760, hz))

    # ---- rear: bumper, lights, plate (always drawn, they sit behind the rear doors and below the floor)
    m.group("bumper_rear", M["black"], 30)
    m.add("bumper_rear", slab([(x, -z) for x, z in rounded_d(sec.x_at(0) + 16, -60, 110, 70)], -270, -10))
    m.group("plate_rear", M["plate_y"], 0)
    m.add("plate_rear", box(520, 111, 4, 0, 1), (0, -140, -112))
    # Rear lights sit in the corner pillars beside the rear doors. Drawn with the doors only: in cutaway
    # mode the rear wall is often the hidden near wall, and lone lamp clusters would stand like posts.
    m.group("cargo_rear_lights", M["red"], 30)
    m.group("cargo_rear_lights_white", M["white_lamp"], 30)
    m.group("cargo_rear_indicators", M["amber"], 30)
    for s in (1, -1):
        x0, x1 = 800.0, 888.0
        for g, y0, y1 in (("cargo_rear_lights", 0, 125), ("cargo_rear_lights_white", 125, 230), ("cargo_rear_indicators", 230, 380), ("cargo_rear_lights", 380, 700)):
            m.add(g, box(x1 - x0, y1 - y0 - 4, 30, 6, 2), (s * (x0 + x1) / 2, (y0 + y1) / 2, -15))

    # ---- cargo_*: outside of the load-area walls and rear doors (hidden by the app in cutaway mode)
    m.group("cargo_shut_lines", M["shut"], 0)
    sd = van["doors"]["side"]
    ss = 1 if sd["side"] == "left" else -1
    dz0, dz1 = sd["zStart"] - 40, sd["zStart"] + sd["widthMm"] + 40
    dtop = sd["heightMm"] + 40

    def on_side(z, y):
        return (ss * (sec.x_at(y) + 1.5), y, z)

    door = [(dz0, -230.0), (dz0, dtop), (dz1, dtop), (dz1, -230.0), (dz0, -230.0)]
    m.add("cargo_shut_lines", ribbon(door, 6, on_side, (ss, 0, 0)))
    m.group("cargo_slide_rail", M["black"], 0)
    m.add("cargo_slide_rail", ribbon([(dz0 - 1000, 1180.0), (dz0 - 20, 1180.0)], 34, lambda z, y: (ss * (sec.x_at(y) + 2), y, z), (ss, 0, 0)))
    m.group("cargo_handles", M["black"], 30)
    m.add("cargo_handles", box(24, 44, 170, 10, 1), (ss * (sec.x_at(1000) + 12), 1000, dz1 - 140))
    rd = van["doors"]["rear"]
    rx = rd["widthMm"] / 2 + 15
    rtop = 1910.0

    def on_rear(x, y):
        return (x, y, -1.5)

    def xo(y):
        return min(rx, sec.x_at(y) - 45)

    ys = [-10.0] + [float(v) for v in range(100, int(rtop), 100)] + [rtop]
    for s in (1, -1):
        m.add("cargo_shut_lines", ribbon([(s * xo(y), y) for y in ys] + [(0, rtop)], 6, on_rear, (0, 0, -1)))
    m.add("cargo_shut_lines", ribbon([(0, -10.0), (0, rtop)], 6, on_rear, (0, 0, -1)))
    m.add("cargo_handles", box(60, 180, 26, 8, 1), (160, 1000, -14))
    for s in (1, -1):
        for hy in (900.0, 1650.0):
            m.add("cargo_handles", box(40, 110, 22, 6, 1), (s * (xo(hy) + 14), hy, -11))
    m.group("cargo_brake_light", M["red"], 30)
    m.add("cargo_brake_light", box(260, 32, 14, 6, 2), (0, 1940, -7))

    objs = m.build_objects(scale=0.001)
    tris = 0
    for o in objs:
        t = sum(len(p.vertices) - 2 for p in o.data.polygons)
        tris += t
    print(f"  {len(objs)} meshes, {tris} tris")
    for w in vlb.WARNINGS:
        print(f"  WARNING {w}")
    vlb.WARNINGS.clear()
    vlb.export_glb(objs, out_path, texcoords=False)
    print(f"{out_path}: {os.path.getsize(out_path) / 1024:.1f} KB")
    if previews:
        exterior_previews(previews, van, cab)


def exterior_previews(dirpath, van, cab):
    """Previews with the shell GLB loaded next to the exterior, on a ground plane."""
    os.makedirs(dirpath, exist_ok=True)
    shell = os.path.join(vlb.ROOT, "public", van["shellGltf"].lstrip("/")) if van.get("shellGltf") else None
    if shell and os.path.exists(shell):
        bpy.ops.import_scene.gltf(filepath=shell)
    me = bpy.data.meshes.new("ground")
    bm = bmesh.new()
    s = 30.0
    vs = [bm.verts.new(vlb.APP_TO_BL @ Vector(p)) for p in ((-s, GROUND / 1000, -s), (s, GROUND / 1000, -s), (s, GROUND / 1000, s), (-s, GROUND / 1000, s))]
    bm.faces.new(vs)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(material("ground", hexc("#cfcac0"), 0.95))
    bpy.context.scene.collection.objects.link(bpy.data.objects.new("ground", me))
    L = cab.L / 1000
    zf = cab.z_axle_f / 1000
    zr = cab.z_axle_r / 1000
    views = {
        "ext_front_left": ((4.6, 1.9, L + 6.0), (0, 0.4, L - 0.6), 30),
        "ext_rear_right": ((-4.0, 1.6, -4.4), (0, 0.4, 2.6), 30),
        "ext_side_left": ((9.5, 0.6, 3.2), (0, 0.4, 3.2), 26),
        "ext_cab_close": ((2.6, 1.2, zf + 2.4), (0.3, 0.5, zf - 0.6), 32),
        "ext_front": ((0.0, 0.7, L + 9.0), (0, 0.5, L), 40),
        "ext_wheel_rear": ((2.2, -0.2, zr + 0.6), (0.77, -0.27, zr), 45),
        "ext_wheel_front": ((2.0, 0.0, zf + 1.2), (0.77, -0.2, zf), 40),
    }
    for name, (cam, tgt, lens) in views.items():
        vlb.render_preview(os.path.join(dirpath, f"{name}.png"), cam, tgt, lens=lens, res=(960, 600), samples=24, world=0.7)


def main(argv):
    van = "src/data/vans/sprinter-l3h2.json"
    out = "public/models/vans/large-panel-van-lwb-high-exterior.glb"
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
