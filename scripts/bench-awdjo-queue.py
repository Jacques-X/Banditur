#!/usr/bin/env python3
"""Benchmark: reload the Awdjo model for every file (today) against keeping it loaded for a queue.

  venv/bin/python scripts/bench-awdjo-queue.py --model-dir <models>/nemotron-reuse [--files a.mov b.mov ...]
                                               [--synthetic 4 --seconds 20] [--idle 60]

Run it on the machine whose answer matters (a Mac for MLX, Windows for ONNX + CUDA): the real weights are
not in the repository. Without --files it makes short synthetic clips with ffmpeg. For each file it
writes a "(nadif)" copy in a temporary folder, never next to the input. It prints, as JSON, the
model load time, each file's time cold and warm, the saving, and the process's peak memory.
The decision it feeds is in DECISIONS.md (2026-12-07, Awdjo model kept loaded).
"""
import argparse
import contextlib
import io
import json
import os
import resource
import shutil
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "sidecar"))
import awdjo  # noqa: E402


def peak_mb():
    r = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return round(r / (1024 * 1024 if sys.platform == "darwin" else 1024), 1)


def synthetic(ffmpeg, work, count, seconds):
    paths = []
    for i in range(count):
        p = os.path.join(work, f"clip{i}.mov")
        subprocess.run([ffmpeg, "-y", "-v", "error", "-f", "lavfi", "-i", f"testsrc=size=160x90:rate=24:duration={seconds}",
                        "-f", "lavfi", "-i", f"sine=frequency={300 + 70 * i}:sample_rate=48000:duration={seconds}",
                        "-c:v", "mjpeg", "-c:a", "pcm_s16le", p], check=True)
        paths.append(p)
    return paths


def run_one(src, out_dir, find_ffmpeg, model):
    out = os.path.join(out_dir, os.path.basename(src))
    job = awdjo.Job()
    t = time.perf_counter()
    with contextlib.redirect_stdout(io.StringIO()):
        awdjo.process({"path": src, "output": out, "strength": 1.0}, find_ffmpeg, job, model=model)
    os.remove(out)
    return time.perf_counter() - t


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model-dir", required=True)
    ap.add_argument("--files", nargs="*")
    ap.add_argument("--synthetic", type=int, default=4)
    ap.add_argument("--seconds", type=int, default=20)
    ap.add_argument("--idle", type=float, default=60.0)
    a = ap.parse_args()
    if not awdjo.model_installed(a.model_dir):
        sys.exit("Model not found in " + a.model_dir)
    work = tempfile.mkdtemp(prefix="bench-awdjo-")
    try:
        find = lambda: shutil.which("ffmpeg") or "ffmpeg"  # noqa: E731
        files = a.files or synthetic(find(), work, a.synthetic, a.seconds)
        outs = os.path.join(work, "out")
        os.makedirs(outs)
        cold = []
        for f in files:                                    # today: a new process loads the model for each file
            t = time.perf_counter()
            with contextlib.redirect_stdout(io.StringIO()):
                m = awdjo.load_enhancer(a.model_dir)
            load = time.perf_counter() - t
            cold.append({"file": os.path.basename(f), "load_s": round(load, 2), "total_s": round(load + run_one(f, outs, find, m), 2)})
            del m
        cache = awdjo.ModelCache(idle=a.idle)
        warm = []
        for f in files:                                    # kept loaded: the first file pays the load, the rest do not
            t = time.perf_counter()
            with contextlib.redirect_stdout(io.StringIO()):
                m = cache.get(a.model_dir)
            load = time.perf_counter() - t
            warm.append({"file": os.path.basename(f), "load_s": round(load, 2), "total_s": round(load + run_one(f, outs, find, m), 2)})
        c, w = sum(x["total_s"] for x in cold), sum(x["total_s"] for x in warm)
        print(json.dumps({"backend": awdjo.awdjo_backend(), "files": len(files), "cold": cold, "warm": warm,
                          "queue_total_cold_s": round(c, 2), "queue_total_warm_s": round(w, 2),
                          "saved_s": round(c - w, 2), "saved_pct": round(100 * (c - w) / c, 1) if c else 0,
                          "loads_warm": cache.loads, "idle_timeout_s": a.idle, "peak_rss_mb": peak_mb()}, indent=2))
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
