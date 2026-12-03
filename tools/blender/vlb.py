"""Small modelling library shared by the Blender generator scripts.

Everything is built in APP coordinates (metres, x across the van with +x the vehicle's left, y up,
z toward the cab / toward the front of a part) and converted to Blender's Z-up frame only when a mesh
object is created. The glTF exporter then converts back to Y-up, so what lands in the GLB matches the
app's axes exactly and every node has an identity transform.

No randomness anywhere: running a script twice gives byte-identical files.
"""

from __future__ import annotations

import json
import math
import os
from dataclasses import dataclass, field

import bpy  # bpy must be imported before bmesh
import bmesh
from mathutils import Matrix, Vector

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# (x, y, z) app -> (x, -z, y) Blender. A proper rotation, so triangle winding is preserved.
APP_TO_BL = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def load_json(rel: str):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return json.load(f)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


# ---------------------------------------------------------------------------------------------
# Materials


_MATS: dict[str, bpy.types.Material] = {}


def material(name: str, color, roughness=0.6, metallic=0.0, alpha=1.0, emission=None):
    """A Principled material that exports as a plain glTF metallic-roughness material."""
    if name in _MATS and _MATS[name].name in bpy.data.materials:
        return _MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    r, g, b = color
    bsdf.inputs["Base Color"].default_value = (r, g, b, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        m.surface_render_method = "BLENDED"
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 1.0
    m.diffuse_color = (r, g, b, alpha)
    # Single-sided in glTF (doubleSided false). The shell's decoration relies on this for the cutaway.
    m.use_backface_culling = True
    _MATS[name] = m
    return m


def hexc(h: str):
    """sRGB hex to linear RGB tuple (Blender colours are linear)."""
    h = h.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i : i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


# ---------------------------------------------------------------------------------------------
# Primitive bmesh builders, all in app coordinates and centred on the origin.


def _clean(bm):
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    return bm


def box(sx, sy, sz, bevel=0.0, segs=2, edges="all", omit=()):
    """Box sx * sy * sz. `bevel` rounds edges (`edges` "all", or a string of axes like "y" for only the
    edges parallel to y). `omit` removes whole faces by outward axis, e.g. ("-z",)."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * sx, v.co.y * sy, v.co.z * sz))
    if bevel > 0:
        lim = min(sx, sy, sz) / 2 - 1e-5
        sel = []
        for e in bm.edges:
            d = e.verts[1].co - e.verts[0].co
            axis = "xyz"[max(range(3), key=lambda i: abs(d[i]))]
            if edges == "all" or axis in edges:
                sel.append(e)
        bmesh.ops.bevel(
            bm,
            geom=sel + list({v for e in sel for v in e.verts}),
            offset=min(bevel, lim),
            offset_type="OFFSET",
            segments=segs,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    bm.normal_update()
    if omit:
        kill = []
        for f in bm.faces:
            n = f.normal
            for o in omit:
                i = "xyz".index(o[1])
                s = 1 if o[0] == "+" else -1
                if n[i] * s > 0.999:
                    kill.append(f)
        bmesh.ops.delete(bm, geom=kill, context="FACES")
    return _clean(bm)


def cylinder(r, h, segs=24, axis="y", r2=None, caps=True):
    """Cylinder (or cone with r2) of height h along an app axis, centred."""
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=caps, cap_tris=False, segments=segs, radius1=r, radius2=r if r2 is None else r2, depth=h
    )
    rot = {"z": Matrix.Identity(4), "y": Matrix.Rotation(-math.pi / 2, 4, "X"), "x": Matrix.Rotation(math.pi / 2, 4, "Y")}[axis]
    bmesh.ops.transform(bm, matrix=rot, verts=bm.verts)
    if not caps:
        return _clean(bm)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _clean(bm)


def lathe(profile, segs=32, closed=False, cap_axis=True):
    """Revolve a list of (radius, y) points around the app y axis. `closed` joins the last point back to
    the first (for a closed cross-section such as a basin wall). Points with radius 0 collapse to a pole."""
    bm = bmesh.new()
    rings = []
    for r, y in profile:
        if r <= 1e-9:
            rings.append([bm.verts.new((0.0, y, 0.0))])
        else:
            rings.append(
                [bm.verts.new((r * math.cos(2 * math.pi * i / segs), y, -r * math.sin(2 * math.pi * i / segs))) for i in range(segs)]
            )
    pairs = list(zip(rings, rings[1:]))
    if closed:
        pairs.append((rings[-1], rings[0]))
    for a, b in pairs:
        for i in range(segs):
            j = (i + 1) % segs
            if len(a) == 1 and len(b) == 1:
                continue
            if len(a) == 1:
                bm.faces.new((a[0], b[i], b[j]))
            elif len(b) == 1:
                bm.faces.new((a[i], b[0], a[j]))
            else:
                bm.faces.new((a[i], b[i], b[j], a[j]))
    if cap_axis and not closed:
        for ring in (rings[0], rings[-1]):
            if len(ring) > 2:
                bm.faces.new(ring)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _clean(bm)


def torus(R, r, segs=32, rsegs=10):
    """Torus around the app y axis."""
    prof = [(R + r * math.cos(2 * math.pi * k / rsegs), r * math.sin(2 * math.pi * k / rsegs)) for k in range(rsegs)]
    return lathe(prof, segs=segs, closed=True)


def rrect(w, d, radius, n=6):
    """Rounded rectangle outline in the (x, z) plane, counter-clockwise seen from +y, 4 * n points."""
    radius = max(1e-5, min(radius, w / 2 - 1e-5, d / 2 - 1e-5))
    pts = []
    corners = [(w / 2 - radius, d / 2 - radius, 0), (-w / 2 + radius, d / 2 - radius, 90), (-w / 2 + radius, -d / 2 + radius, 180), (w / 2 - radius, -d / 2 + radius, 270)]
    for cx, cz, a0 in corners:
        for k in range(n):
            a = math.radians(a0 + 90 * k / (n - 1))
            pts.append((cx + radius * math.cos(a), cz + radius * math.sin(a)))
    return pts


def circle(r, n=32, cx=0.0, cz=0.0):
    return [(cx + r * math.cos(2 * math.pi * i / n), cz + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def hole_ring(w, d, r, cx=0.0, cz=0.0, n=40):
    """A circular hole of radius r centred at (cx, cz) in a w x d rectangle centred on the origin, as two
    outlines with matching point counts (outer rectangle, inner circle). Rectangle corners are included
    exactly, so bridging them with `ring_slab` gives a clean plate with a round hole."""
    angs = {round(2 * math.pi * i / n, 9) for i in range(n)}
    for sx, sz in ((1, 1), (-1, 1), (-1, -1), (1, -1)):
        angs.add(round(math.atan2(sz * d / 2 - cz, sx * w / 2 - cx) % (2 * math.pi), 9))
    angs = sorted(angs)
    inner = [(cx + r * math.cos(a), cz + r * math.sin(a)) for a in angs]
    return rect_matching(w, d, inner, cx, cz), inner


def rect_matching(w, d, ring, cx=0.0, cz=0.0):
    """Rectangle outline with one point per point of `ring`, found by casting a ray from (cx, cz) through
    each ring point. Bridging the two gives a clean rectangle-with-a-hole."""
    out = []
    for x, z in ring:
        dx, dz = x - cx, z - cz
        t = min((w / 2 - cx * math.copysign(1, dx)) / abs(dx) if abs(dx) > 1e-9 else 1e9, (d / 2 - cz * math.copysign(1, dz)) / abs(dz) if abs(dz) > 1e-9 else 1e9)
        out.append((cx + dx * t, cz + dz * t))
    return out


def slab(outline, y0, y1, holes=()):
    """Prism between heights y0 and y1 from a 2D (x, z) outline, optional holes. Each hole must have the
    same number of points as `outline` only if given as a single bridged ring via `ring_slab`."""
    bm = bmesh.new()
    bot = [bm.verts.new((x, y0, z)) for x, z in outline]
    top = [bm.verts.new((x, y1, z)) for x, z in outline]
    bm.faces.new(top)
    bm.faces.new(list(reversed(bot)))
    n = len(outline)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _clean(bm)


def ring_slab(outer, inner, y0, y1, inner_wall=True, bottom=True):
    """Prism with one hole: `outer` and `inner` outlines must have equal point counts and the same winding."""
    assert len(outer) == len(inner)
    bm = bmesh.new()
    ob = [bm.verts.new((x, y0, z)) for x, z in outer]
    ot = [bm.verts.new((x, y1, z)) for x, z in outer]
    ib = [bm.verts.new((x, y0, z)) for x, z in inner]
    it = [bm.verts.new((x, y1, z)) for x, z in inner]
    n = len(outer)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((ot[i], ot[j], it[j], it[i]))
        if bottom:
            bm.faces.new((ob[j], ob[i], ib[i], ib[j]))
        bm.faces.new((ob[i], ob[j], ot[j], ot[i]))
        if inner_wall:
            bm.faces.new((ib[j], ib[i], it[i], it[j]))
    # Orientation by construction is not guaranteed for clockwise input; fix per face against the centroid
    # of the solid, which works for these thin rings.
    bm.normal_update()
    for f in bm.faces:
        c = f.calc_center_median()
        y_mid = (y0 + y1) / 2
        if abs(f.normal.y) > 0.5:
            want = 1 if c.y > y_mid else -1
            if f.normal.y * want < 0:
                f.normal_flip()
    _fix_ring_walls(bm, outer, inner, y0, y1)
    return _clean(bm)


def _fix_ring_walls(bm, outer, inner, y0, y1):
    ox = sum(p[0] for p in outer) / len(outer)
    oz = sum(p[1] for p in outer) / len(outer)
    ix = sum(p[0] for p in inner) / len(inner)
    iz = sum(p[1] for p in inner) / len(inner)
    oset = {(round(x, 2), round(z, 2)) for x, z in outer}
    for f in bm.faces:
        if abs(f.normal.y) > 0.5:
            continue
        c = f.calc_center_median()
        is_outer = all((round(v.co.x, 2), round(v.co.z, 2)) in oset for v in f.verts)
        radial = Vector((c.x - ox, 0, c.z - oz)) if is_outer else Vector((c.x - ix, 0, c.z - iz))
        want = 1 if is_outer else -1
        if f.normal.dot(radial) * want < 0:
            f.normal_flip()


def tube(path, r, segs=12, caps=True):
    """Sweep a circle of radius r along a polyline of app-space points (parallel transport frames)."""
    bm = bmesh.new()
    pts = [Vector(p) for p in path]
    rings = []
    prev_n = None
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        if prev_n is None:
            ref = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
            n = t.cross(ref).normalized()
        else:
            n = (prev_n - t * prev_n.dot(t)).normalized()
        b = t.cross(n)
        prev_n = n
        rings.append([bm.verts.new(p + r * (math.cos(2 * math.pi * k / segs) * n + math.sin(2 * math.pi * k / segs) * b)) for k in range(segs)])
    for a, c in zip(rings, rings[1:]):
        for k in range(segs):
            j = (k + 1) % segs
            bm.faces.new((a[k], a[j], c[j], c[k]))
    if caps:
        bm.faces.new(rings[0])
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _clean(bm)


def quad_strip(points_a, points_b, uvs_a=None, uvs_b=None):
    """Open surface between two equal-length polylines (each a list of app points)."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap") if uvs_a is not None else None
    va = [bm.verts.new(p) for p in points_a]
    vb = [bm.verts.new(p) for p in points_b]
    for i in range(len(va) - 1):
        f = bm.faces.new((va[i], va[i + 1], vb[i + 1], vb[i]))
        if uv is not None:
            for loop, u in zip(f.loops, (uvs_a[i], uvs_a[i + 1], uvs_b[i + 1], uvs_b[i])):
                loop[uv].uv = u
    return _clean(bm)


def orient(bm, direction):
    """Flip faces so every normal has a non-negative component along `direction` (open decor meshes)."""
    d = Vector(direction)
    for f in bm.faces:
        f.normal_update()
        if f.normal.dot(d) < 0:
            f.normal_flip()
    return bm


def orient_fn(bm, fn):
    """Flip faces so normal . fn(face centre) >= 0."""
    for f in bm.faces:
        f.normal_update()
        if f.normal.dot(Vector(fn(f.calc_center_median()))) < 0:
            f.normal_flip()
    return bm


def transform(bm, translate=(0, 0, 0), rotate=None, scale=None):
    """Scale, then rotate (Euler XYZ in radians, app axes), then translate. Returns the same bmesh."""
    m = Matrix.Translation(Vector(translate))
    if rotate is not None:
        m = m @ (Matrix.Rotation(rotate[2], 4, "Z") @ Matrix.Rotation(rotate[1], 4, "Y") @ Matrix.Rotation(rotate[0], 4, "X"))
    if scale is not None:
        m = m @ Matrix.Diagonal(Vector((*scale, 1.0)))
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    if scale is not None and scale[0] * scale[1] * scale[2] < 0:
        for f in bm.faces:
            f.normal_flip()
    return bm


# ---------------------------------------------------------------------------------------------
# Model: named groups of geometry, one exported mesh object (one material) per group.


WARNINGS: list[str] = []


def check_closed_normals(piece, label):
    """For a closed piece, every face normal must point out of the solid: compare with Blender's own
    recalculation and record a warning for any face that disagrees (an inside-out face would vanish
    under back-face culling in the app)."""
    if not piece.faces or any(len(e.link_faces) != 2 for e in piece.edges):
        return
    piece.normal_update()
    before = [f.normal.copy() for f in piece.faces]
    test = piece.copy()
    bmesh.ops.recalc_face_normals(test, faces=test.faces[:])
    test.normal_update()
    bad = sum(1 for n, f in zip(before, test.faces) if n.dot(f.normal) < 0)
    test.free()
    if bad:
        WARNINGS.append(f"{label}: {bad} of {len(before)} faces point into the solid")


@dataclass
class Group:
    name: str
    mat: bpy.types.Material
    extras: dict
    smooth_deg: float
    bm: bmesh.types.BMesh = field(default_factory=bmesh.new)


class Model:
    def __init__(self):
        self.groups: dict[str, Group] = {}

    def group(self, name, mat, smooth_deg=35.0, **extras) -> str:
        if name not in self.groups:
            self.groups[name] = Group(name, mat, {k: v for k, v in extras.items() if v is not None}, smooth_deg)
        return name

    def add(self, name, piece, translate=(0, 0, 0), rotate=None, scale=None):
        if translate != (0, 0, 0) or rotate is not None or scale is not None:
            transform(piece, translate, rotate, scale)
        g = self.groups[name]
        check_closed_normals(piece, name)
        dst = g.bm
        src_uv = piece.loops.layers.uv.active
        dst_uv = dst.loops.layers.uv.active
        if src_uv is not None and dst_uv is None:
            dst_uv = dst.loops.layers.uv.new("UVMap")
        vmap = {}
        for v in piece.verts:
            vmap[v] = dst.verts.new(v.co)
        for f in piece.faces:
            nf = dst.faces.new([vmap[v] for v in f.verts])
            if src_uv is not None:
                for a, b in zip(f.loops, nf.loops):
                    b[dst_uv].uv = a[src_uv].uv
        piece.free()
        return name

    def build_objects(self, collection=None, scale=1.0):
        """Create one mesh object per group. `scale` converts the build units (e.g. 0.001 for mm) to metres."""
        objs = []
        coll = collection or bpy.context.scene.collection
        for g in self.groups.values():
            bm = g.bm
            if not bm.faces:
                bm.free()
                continue
            bm.normal_update()
            for f in bm.faces:
                f.smooth = g.smooth_deg > 0
            if g.smooth_deg > 0:
                lim = math.radians(g.smooth_deg)
                for e in bm.edges:
                    if len(e.link_faces) == 2 and e.calc_face_angle(0) > lim:
                        e.smooth = False
            bmesh.ops.transform(bm, matrix=APP_TO_BL @ Matrix.Scale(scale, 4), verts=bm.verts)
            me = bpy.data.meshes.new(g.name)
            bm.to_mesh(me)
            bm.free()
            me.materials.append(g.mat)
            ob = bpy.data.objects.new(g.name, me)
            for k, v in g.extras.items():
                ob[k] = v
            coll.objects.link(ob)
            objs.append(ob)
        self.groups = {}
        return objs


def export_glb(objs, path, texcoords=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_extras=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=texcoords,
        export_tangents=False,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_morph=False,
        export_skins=False,
        export_vertex_color="NONE",
        export_attributes=False,
    )


# ---------------------------------------------------------------------------------------------
# Preview rendering (Cycles on the CPU, no GPU needed).


def bounds(objs):
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        for v in o.data.vertices:
            c = o.matrix_world @ v.co
            lo = Vector(map(min, lo, c))
            hi = Vector(map(max, hi, c))
    return lo, hi


def render_preview(path, cam_from_app, target_app, lens=40.0, res=(640, 480), samples=24, ortho_scale=None, world=0.6, sun=True, extra_lights=()):
    """Render the current scene from an app-space camera position toward an app-space target."""
    sc = bpy.context.scene
    for o in [o for o in sc.objects if o.type in ("CAMERA", "LIGHT")]:
        bpy.data.objects.remove(o)
    cam = bpy.data.cameras.new("PreviewCam")
    cam.lens = lens
    cam.clip_start = 0.01
    if ortho_scale:
        cam.type = "ORTHO"
        cam.ortho_scale = ortho_scale
    co = bpy.data.objects.new("PreviewCam", cam)
    sc.collection.objects.link(co)
    p = APP_TO_BL @ Vector(cam_from_app)
    t = APP_TO_BL @ Vector(target_app)
    co.location = p
    co.rotation_euler = (t - p).to_track_quat("-Z", "Y").to_euler()
    sc.camera = co
    if sun:
        ld = bpy.data.lights.new("Sun", "SUN")
        ld.energy = 3.0
        ld.angle = math.radians(20)
        lo = bpy.data.objects.new("Sun", ld)
        lo.rotation_euler = (math.radians(50), math.radians(10), math.radians(35))
        sc.collection.objects.link(lo)
    for i, (pos, energy) in enumerate(extra_lights):
        ld = bpy.data.lights.new(f"Pt{i}", "POINT")
        ld.energy = energy
        ld.shadow_soft_size = 0.3
        lo = bpy.data.objects.new(f"Pt{i}", ld)
        lo.location = APP_TO_BL @ Vector(pos)
        sc.collection.objects.link(lo)
    if sc.world is None:
        sc.world = bpy.data.worlds.new("World")
    sc.world.use_nodes = True
    bg = sc.world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.8, 0.82, 0.86, 1)
    bg.inputs["Strength"].default_value = world
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.view_settings.view_transform = "AgX"
    sc.render.filepath = path
    sc.render.image_settings.file_format = "PNG"
    bpy.ops.render.render(write_still=True)
