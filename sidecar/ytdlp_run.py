"""yt-dlp inside the engine (Windows blocks the standalone yt-dlp.exe, which unpacks itself into %TEMP%).

`transcribe-bundle --ytdlp <path to yt-dlp's plain-Python file> <yt-dlp arguments…>` puts that file
(a zipapp the app downloads into its tools folder and re-downloads daily) on sys.path, imports yt_dlp
from it and runs it like the command line would, so the app reads the same stdout / stderr lines as
before. Needs no install: the engine already is Python.
"""

import os
import sys


def run_ytdlp(zip_path, args):
    if not zip_path or not os.path.isfile(zip_path):
        sys.stderr.write("yt-dlp ma nstabx.\n")
        return 1
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")  # titles are read back as UTF-8
        except Exception:
            pass
    sys.path.insert(0, zip_path)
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
