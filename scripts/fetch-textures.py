#!/usr/bin/env python3
"""Download CC0 PBR texture sets and bundle them as small 1K JPEGs.

Each set is written to public/textures/<id>/{diff,nor,arm}.jpg where
arm = R: ambient occlusion, G: roughness, B: metalness (glTF-style packing).
Higher resolutions (2K/4K) are streamed from the Poly Haven CDN at runtime,
see src/scene/materials.ts. Sources and licences: docs/asset-credits.md.
"""
import io, json, sys, urllib.request, zipfile
from pathlib import Path
from PIL import Image

OUT = Path(__file__).resolve().parent.parent / "public" / "textures"
SIZE = 1024
UA = {"User-Agent": "Mozilla/5.0"}

POLYHAVEN = ["plywood", "white_maple_veneer", "oak_veneer_01", "walnut_veneer",
             "laminate_floor_02", "anti_skid_tiles", "fabric_pattern_05",
             "floor_tiles_06", "rubber_tiles", "metal_plate_02"]
AMBIENTCG = ["Cork001", "Foam001", "Metal032"]


def get(url: str) -> bytes:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def save(img: Image.Image, path: Path, q: int) -> None:
    img = img.convert("RGB").resize((SIZE, SIZE), Image.LANCZOS)
    img.save(path, "JPEG", quality=q, optimize=True, progressive=True)


def polyhaven(asset: str) -> None:
    files = json.loads(get(f"https://api.polyhaven.com/files/{asset}"))
    d = OUT / asset
    d.mkdir(parents=True, exist_ok=True)
    diffuse = "Diffuse" if "Diffuse" in files else "col_01"
    for key, name, q in ((diffuse, "diff", 82), ("nor_gl", "nor", 88), ("arm", "arm", 82)):
        url = files[key]["1k"]["jpg"]["url"]
        save(Image.open(io.BytesIO(get(url))), d / f"{name}.jpg", q)
    print("ok polyhaven", asset)


def ambientcg(asset: str) -> None:
    z = zipfile.ZipFile(io.BytesIO(get(f"https://ambientcg.com/get?file={asset}_1K-JPG.zip")))
    names = {n.split(f"{asset}_1K-JPG_")[-1]: n for n in z.namelist() if n.endswith(".jpg")}
    d = OUT / asset
    d.mkdir(parents=True, exist_ok=True)
    load = lambda k: Image.open(io.BytesIO(z.read(names[k]))).convert("RGB")
    save(load("Color.jpg"), d / "diff.jpg", 82)
    save(load("NormalGL.jpg"), d / "nor.jpg", 88)
    ao = load("AmbientOcclusion.jpg").convert("L") if "AmbientOcclusion.jpg" in names else Image.new("L", (SIZE, SIZE), 255)
    ro = load("Roughness.jpg").convert("L")
    me = load("Metalness.jpg").convert("L") if "Metalness.jpg" in names else Image.new("L", (SIZE, SIZE), 0)
    size = (SIZE, SIZE)
    arm = Image.merge("RGB", (ao.resize(size), ro.resize(size), me.resize(size)))
    arm.save(d / "arm.jpg", "JPEG", quality=82, optimize=True, progressive=True)
    print("ok ambientcg", asset)


if __name__ == "__main__":
    only = set(sys.argv[1:])
    for a in POLYHAVEN:
        if not only or a in only:
            polyhaven(a)
    for a in AMBIENTCG:
        if not only or a in only:
            ambientcg(a)
