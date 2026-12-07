"""yt-dlp inside the engine (Windows blocks the standalone yt-dlp.exe, which unpacks itself into %TEMP%).

`transcribe-bundle --ytdlp <path to yt-dlp's plain-Python file> <yt-dlp arguments…>` puts that file
(a zipapp the app downloads into its tools folder and re-downloads daily) on sys.path, imports yt_dlp
from it and runs it like the command line would, so the app reads the same stdout / stderr lines as
before. Needs no install: the engine already is Python.
"""

import os
import shutil
import sys
import tempfile
import zipfile


def unpacked_source(zip_path):
    """Folder with yt-dlp's files unpacked from the zip, or the zip itself when that fails.

    Python cannot keep compiled bytecode for modules imported from a zip, so yt-dlp (a very large package) was
    recompiled on every run. From a folder the bytecode is cached in `__pycache__` after the first run.
    The folder is `<file>.unpacked`; a marker holds the file's size and time, so a re-downloaded file is unpacked again.
    """
    try:
        st = os.stat(zip_path)
        stamp = f"{st.st_size}-{int(st.st_mtime)}"
        dest = zip_path + ".unpacked"
        marker = os.path.join(dest, ".source")
        try:
            with open(marker, encoding="utf-8") as f:
                if f.read() == stamp and os.path.isdir(os.path.join(dest, "yt_dlp")):
                    return dest
        except OSError:
            pass
        tmp = tempfile.mkdtemp(prefix=".unpack-", dir=os.path.dirname(zip_path) or ".")
        try:
            root = os.path.realpath(tmp)
            with zipfile.ZipFile(zip_path) as z:
                for name in z.namelist():
                    target = os.path.realpath(os.path.join(root, name))
                    if target != root and not target.startswith(root + os.sep):
                        raise ValueError("unsafe path in the zip")
                z.extractall(tmp)
            with open(os.path.join(tmp, ".source"), "w", encoding="utf-8") as f:
                f.write(stamp)
            old = dest + ".old"
            shutil.rmtree(old, ignore_errors=True)
            if os.path.isdir(dest):
                os.replace(dest, old)
            os.replace(tmp, dest)
            shutil.rmtree(old, ignore_errors=True)
            return dest
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
    except Exception:
        return zip_path


def run_ytdlp(zip_path, args):
    if not zip_path or not os.path.isfile(zip_path):
        sys.stderr.write("yt-dlp ma nstabx.\n")
        return 1
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")  # titles are read back as UTF-8
        except Exception:
            pass
    sys.path.insert(0, unpacked_source(zip_path))
    try:
        import yt_dlp
        yt_dlp.main(list(args))
        return 0
    except SystemExit as e:
        code = e.code
        if code is None:
            return 0
        return code if isinstance(code, int) else (sys.stderr.write(f"{code}\n") or 1)
    except Exception as e:  # a broken download of the file, an import problem
        sys.stderr.write(f"yt-dlp falla: {type(e).__name__}: {e}\n")
        return 1
