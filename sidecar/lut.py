"""
The Murtali LUT: ONE fixed LUT built into the engine (`murtali.cube` next to this file; bundled by
transcribe-bundle.spec) and applied automatically to every Murtali export and thumbnail. There is no
choice and no user file. To change the look, replace `sidecar/murtali.cube` (any 3D .cube).

The file is copied into the job's work folder as `lut.cube` and the filter graph names it by that
relative name, with ffmpeg run in the work folder (`cwd`), so no path ever needs escaping inside an
ffmpeg filter graph (Windows paths have `C:` and `\`) and it works the same on the Mac and Windows.
It is applied with lut3d (tetrahedral).
"""

import os
import re
import shutil
import sys

SAFE = re.compile(r"^[A-Za-z0-9_./-]+$")
MAX_BYTES = 64 * 1024 * 1024


def check_cube(path):
    """Size of a 3D .cube LUT; raises a Maltese error for anything else."""
    if not path or not os.path.isfile(path):
        raise RuntimeError("Il-LUT ma nstabx.")
    if not path.lower().endswith(".cube") or os.path.getsize(path) > MAX_BYTES:
        raise RuntimeError("Il-LUT irid ikun file .cube.")
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            s = line.strip()
            if not s or s.startswith("#"):
                continue
            key = s.split()[0].upper()
            if key == "LUT_1D_SIZE":
                raise RuntimeError("Dan huwa LUT 1D; għandu jkun LUT 3D (.cube).")
            if key == "LUT_3D_SIZE":
                try:
                    n = int(s.split()[1])
                except (IndexError, ValueError):
                    break
                if 2 <= n <= 256:
                    return n
                break
            if key[0].isdigit() or key[0] in "-.":
                break
    raise RuntimeError("Dan il-file mhux LUT 3D .cube validu.")


STAGED_NAME = "lut.cube"
BUILTIN_NAME = "murtali.cube"


def builtin_path():
    """The built-in LUT: next to this module in a checkout, in the bundle's data folder (PyInstaller) when frozen."""
    here = os.path.dirname(os.path.abspath(__file__))
    for base in (getattr(sys, "_MEIPASS", None), here):
        if base and os.path.isfile(os.path.join(base, BUILTIN_NAME)):
            return os.path.join(base, BUILTIN_NAME)
    raise RuntimeError("Il-LUT tal-Murtali ma nstabx fl-engine. Aġġorna l-engine.")


def stage(workdir, source=None):
    """Copy the built-in LUT (or `source`, for tests) into `workdir` as lut.cube; returns (relative name, 1.0).
    ffmpeg must run with cwd=workdir."""
    path = source or builtin_path()
    check_cube(path)
    if not workdir or not os.path.isdir(workdir):
        raise RuntimeError("Folder tax-xogħol tal-LUT ma nstabx.")
    shutil.copyfile(path, os.path.join(workdir, STAGED_NAME))
    return STAGED_NAME, 1.0


def chain(staged, tag=""):
    """Filter-chain prefix (no input/output labels) applying the staged LUT; '' when None."""
    if not staged:
        return ""
    path, s = staged
    if not SAFE.match(path):
        raise RuntimeError("Path tal-LUT mhux sigur.")
    lut3d = f"lut3d=file={path}:interp=tetrahedral"
    if s >= 0.995:
        return lut3d
    return (f"format=gbrp16le,split[lo{tag}][lg{tag}];[lg{tag}]{lut3d}[lt{tag}];"
            f"[lt{tag}][lo{tag}]blend=all_mode=normal:all_opacity={s:.3f}")
