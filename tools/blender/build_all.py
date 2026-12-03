"""Regenerate every bundled model: the van shell, the van exterior and all part GLBs.

    pip install bpy                      # Blender as a Python module, no GUI needed
    python tools/blender/build_all.py    # writes public/models/vans/*.glb and public/models/parts/*.glb
    python tools/blender/build_all.py --previews /tmp/previews   # also renders PNG previews (Cycles, CPU)

Deterministic: the same inputs give byte-identical files.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import build_exterior  # noqa: E402
import build_parts  # noqa: E402
import build_shell  # noqa: E402

if __name__ == "__main__":
    argv = sys.argv[1:]
    shell_args = list(argv)
    exterior_args = list(argv)
    if "--previews" in argv:
        d = argv[argv.index("--previews") + 1]
        shell_args = ["--previews", os.path.join(d, "shell")]
        exterior_args = ["--previews", os.path.join(d, "exterior")]
        argv = ["--previews", os.path.join(d, "parts")]
    build_shell.main(shell_args)
    build_exterior.main(exterior_args)
    build_parts.main(argv)
