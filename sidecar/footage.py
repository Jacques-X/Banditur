"""
Ordna (footage sorting) measurements for Banditur.

Invoked through the transcription sidecar (one-shot process, no Whisper model):
  transcribe --footage <job.json>

Two jobs, told apart by job["op"]. The decisions (which camera is the main one, which clips are secondary or b-roll,
the timelines, the DaVinci file) are made in JavaScript (views/ordna/ordna.js); this module only measures.

  {"op": "probe", "paths": ["/a/C0001.mp4", ...]}
      → {"type": "done", "op": "probe", "clips": [{"path", "duration", "start", "start_source", "width", "height",
         "fps", "codec", "audio", "model"}, ...]}
      `start` is when the clip began, in seconds since 1970: the container's creation_time, else the file's
      modification time minus its duration (`start_source` "metadata" / "file"). Files ffmpeg cannot read give
      {"path", "error"} instead.

  {"op": "sync", "main": [{"path", "offset"}, ...], "clips": [{"id", "path", "offset", "duration", "camera"}, ...], "window": 90}
      Offsets are seconds on the main timeline. Each clip's sound is lined up with the main camera's sound inside
      offset ± window (GCC-PHAT cross-correlation on 8 kHz mono, 150-3500 Hz). A camera's clock error found by one clear
      match is the starting guess for its other clips; when nothing is near the time stamp (a camera set to another
      time zone, or never set) the clip is searched over the whole main recording, and a weak match that agrees with
      the camera's other clips is accepted.
      → {"type": "done", "op": "sync", "results": [{"id", "offset", "shift", "confidence", "method"}, ...]}
      method "audio" (offset is the sound's), or "time" (nothing matched: offset is the one given, shift 0).

Stdout protocol (newline-delimited JSON): {"type": "status"|"progress"|"done"|"error"|"cancelled"}.
Writing "cancel" to stdin (or closing stdin) stops it.
"""

import datetime
import json
import os
import re
import subprocess
import sys
import threading

from subtitle_render import probe_text

RATE = 8000                      # Hz: speech and room tone are all the match needs
BAND = (150.0, 3500.0)           # Hz kept in the correlation
SEGMENT = 90.0                   # seconds of a clip tried against the main sound
MIN_Z = 7.0                      # a peak this many standard deviations above the rest counts as a match
WIDE_Z = 8.0                     # the same over the whole recording (more places for chance to produce a peak)
LOW_Z = 4.0                      # a weaker peak counts if it agrees with the camera's other clips
AGREE = 2.0                      # s: how close "agrees" is
WIDE_TRIES = 3                   # clips per camera searched over the whole recording before giving up on it
BLOCK = 300.0                    # s of main sound correlated at once
CACHE_SAMPLES = RATE * 3600 * 2  # decoded main sound kept in memory (two hours)

NO_FILE = "Il-fajl ma nstabx."


def _emit(obj):
    print(json.dumps(obj, ensure_ascii=False), flush=True)


class Cancel(Exception):
    pass


class Runner:
    """Runs ffmpeg for the job; 'cancel' on stdin (or a closed stdin) ends it."""

    def __init__(self):
        self.cancelled = threading.Event()
        self.proc = None

    def watch(self):
        def run():
            try:
                for line in sys.stdin:
                    if line.strip().lower() == "cancel":
                        break
            except Exception:
                pass
            self.cancelled.set()
            p = self.proc
            if p is not None and p.poll() is None:
                p.kill()
        threading.Thread(target=run, daemon=True).start()

    def check(self):
        if self.cancelled.is_set():
            raise Cancel()

    def run(self, cmd):
        self.check()
        self.proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        out, err = self.proc.communicate()
        code = self.proc.returncode
        self.proc = None
        self.check()
        return code, out, err


# ── probe ─────────────────────────────────────────────────────────────────────

def _iso_epoch(text):
    """'2026-12-07T10:23:45.000000Z' (also with an offset, or a space instead of the T) → seconds since 1970; None if it isn't one."""
    t = str(text).strip().replace(" ", "T", 1)
    if t.endswith("Z"):
        t = t[:-1] + "+00:00"
    try:
        d = datetime.datetime.fromisoformat(t)
    except ValueError:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=datetime.timezone.utc)
    secs = d.timestamp()
    return secs if secs > 86400 * 365 else None  # a camera that never had its clock set says 1970 / 1904


def parse_info(info, mtime=None):
    """What `ffmpeg -i` printed (stderr) → the clip's measurements. Pure, so it is tested without ffmpeg."""
    duration, width, height, fps = probe_text(info)
    head = info.split("Stream #", 1)[0]  # the container's own metadata, before the first stream
    created = None
    m = re.search(r"^\s*creation_time\s*:\s*(\S.*)$", head, re.M)
    if m:
        created = _iso_epoch(m.group(1))
    start, source = (created, "metadata") if created is not None else (None, "file")
    if start is None and mtime is not None:
        start = mtime - duration  # most cameras stamp the file when they close it
    vline = next((ln for ln in info.splitlines() if "Video:" in ln), "")
    cm = re.search(r"Video:\s*([A-Za-z0-9_]+)", vline)
    model = ""
    mm = re.search(r"^\s*(?:com\.apple\.quicktime\.model|model)\s*:\s*(\S.*)$", head, re.M | re.I)
    if mm:
        model = mm.group(1).strip()
    return {
        "duration": duration,
        "start": start,
        "start_source": source,
        "width": width,
        "height": height,
        "fps": fps,
        "codec": cm.group(1) if cm else "",
        "audio": bool(re.search(r"Stream #\S+.*Audio:", info)),
        "video": bool(vline),
        "model": model,
    }


def probe_clip(ffmpeg, path, runner):
    if not os.path.isfile(path):
        return {"path": path, "error": NO_FILE}
    _, _, err = runner.run([ffmpeg, "-hide_banner", "-i", path])
    info = err.decode("utf-8", "replace")
    out = parse_info(info, os.path.getmtime(path))
    if not out["video"] or out["duration"] <= 0:
        return {"path": path, "error": "Dan mhux video li nista naqra."}
    out["path"] = path
    del out["video"]
    return out


def run_probe(job, ffmpeg, runner):
    paths = [p for p in (job.get("paths") or []) if isinstance(p, str)]
    clips = []
    for i, p in enumerate(paths):
        clips.append(probe_clip(ffmpeg, p, runner))
        _emit({"type": "progress", "value": int((i + 1) / max(1, len(paths)) * 100)})
    return {"type": "done", "op": "probe", "clips": clips}


# ── sync ──────────────────────────────────────────────────────────────────────

def decode(ffmpeg, path, runner, start=0.0, seconds=None):
    """Mono 8 kHz float32 sound (None when the file has no sound)."""
    import numpy as np

    cmd = [ffmpeg, "-v", "error", "-ss", f"{max(0.0, start):.3f}"]
    if seconds:
        cmd += ["-t", f"{seconds:.3f}"]
    cmd += ["-i", path, "-vn", "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"]
    code, out, _ = runner.run(cmd)
    if code != 0 or len(out) < 2:
        return None
    return np.frombuffer(out[: len(out) // 2 * 2], dtype=np.int16).astype(np.float32) / 32768.0


def gcc_phat(region, clip, rate=RATE):
    """Where `clip` starts inside `region`, by phase-transform cross-correlation (a band of the spectrum only).
    Returns (lag in samples ≥ 0, z) or None. z is how far the peak stands above the rest of the correlation."""
    import numpy as np

    if len(clip) < rate or len(region) < len(clip):
        return None
    n = 1 << int(np.ceil(np.log2(len(region) + len(clip))))
    a = np.fft.rfft(region, n)
    b = np.fft.rfft(clip, n)
    r = a * np.conj(b)
    r /= np.abs(r) + 1e-9
    freqs = np.fft.rfftfreq(n, 1.0 / rate)
    r[(freqs < BAND[0]) | (freqs > BAND[1])] = 0
    cc = np.fft.irfft(r, n)[: len(region) - len(clip) + 1]
    k = int(np.argmax(cc))
    sd = float(cc.std())
    if sd <= 0:
        return None
    return k, float((cc[k] - cc.mean()) / sd)


class MainSound:
    """The main camera's sound laid out on the main timeline, decoded clip by clip and kept while it fits in memory."""

    def __init__(self, ffmpeg, main, runner):
        self.ffmpeg, self.runner = ffmpeg, runner
        self.main = [(m["path"], float(m["offset"])) for m in main if isinstance(m.get("path"), str)]
        self.cache = {}   # path → samples, oldest first
        self.size = 0

    def clip(self, path):
        if path in self.cache:
            return self.cache[path]
        data = decode(self.ffmpeg, path, self.runner)
        if data is None:
            import numpy as np
            data = np.zeros(0, dtype=np.float32)
        while self.cache and self.size + len(data) > CACHE_SAMPLES:
            old = next(iter(self.cache))
            self.size -= len(self.cache.pop(old))
        self.cache[path] = data
        self.size += len(data)
        return data

    def span(self):
        """(first, last) second of the main sound on the timeline."""
        ends = [off + len(self.clip(p)) / RATE for p, off in self.main]
        return (min([o for _, o in self.main] or [0.0]), max(ends or [0.0]))

    def region(self, t0, t1):
        """Main sound from t0 to t1 seconds on the timeline (silence where no main clip is)."""
        import numpy as np

        i0 = int(round(t0 * RATE))
        out = np.zeros(max(0, int(round(t1 * RATE)) - i0), dtype=np.float32)
        for path, off in self.main:
            s = int(round(off * RATE))
            if s >= i0 + len(out) or s + int(RATE * 36000) < i0:
                continue
            data = self.clip(path)
            lo, hi = max(s, i0), min(s + len(data), i0 + len(out))
            if hi > lo:
                out[lo - i0: hi - i0] = data[lo - s: hi - s]
        return out


def best_match(sound, clip, a, b):
    """The best place for `clip` in the main sound between a and b (s on the timeline): (offset, z) or None.
    A long range is searched in blocks, so memory stays small however long the shoot is."""
    best = None
    t = a
    clip_s = len(clip) / RATE
    while t < b:
        region = sound.region(t, min(b, t + BLOCK + clip_s))
        if region.any():
            found = gcc_phat(region, clip)
            if found is not None and (best is None or found[1] > best[1]):
                best = (t + found[0] / RATE, found[1])
        t += BLOCK
    return best


def sync_clip(ffmpeg, sound, c, window, runner, prior=0.0, wide=False):
    """One clip → {"id", "offset", "shift", "confidence", "method"} (+ "cand": the best candidate seen, even if too weak).
    The clip is looked for around its time stamp (+ `prior`, the clock error already found for its camera) ± window; with
    `wide` over the whole main recording, for a camera whose clock is minutes or hours off (time zone, never set)."""
    expected = float(c.get("offset") or 0.0)
    duration = float(c.get("duration") or 0.0)
    base = {"id": c.get("id"), "offset": expected, "shift": 0.0, "confidence": 0.0, "method": "time"}
    if not os.path.isfile(c.get("path", "")) or duration < 1.0:
        return base
    need = WIDE_Z if wide else MIN_Z
    best = None
    # the start of the clip, its middle and its end (the start may lie outside what the main camera recorded)
    for t0 in sorted({0.0, max(0.0, duration / 2 - SEGMENT / 2), max(0.0, duration - SEGMENT)}):
        seg = min(SEGMENT, duration - t0)
        clip = decode(ffmpeg, c["path"], runner, t0, seg)
        if clip is None or len(clip) < RATE * 3:
            continue
        if wide:
            a, b = sound.span()
            a -= t0
        else:
            a = max(0.0, expected + prior + t0 - window)
            b = expected + prior + t0 + seg + window
        found = best_match(sound, clip, a, b)
        if found is None:
            continue
        offset, z = found[0] - t0, found[1]
        if best is None or z > best[1]:
            best = (offset, z)
        if z >= need:
            break
    if best:
        base["cand"] = {"offset": round(best[0], 3), "z": round(best[1], 1)}
        base["confidence"] = round(best[1], 1)
    if best and best[1] >= need:
        base.update(offset=round(best[0], 3), shift=round(best[0] - expected, 3), method="audio")
    return base


def _median(xs):
    xs = sorted(xs)
    return xs[len(xs) // 2] if xs else 0.0


def run_sync(job, ffmpeg, runner):
    clips = [c for c in (job.get("clips") or []) if isinstance(c, dict)]
    window = float(job.get("window") or 90)
    sound = MainSound(ffmpeg, job.get("main") or [], runner)
    results = []
    skew = {}      # camera → clock errors (s) found by clear matches
    wide_tries = {}
    for i, c in enumerate(clips):
        _emit({"type": "status", "message": os.path.basename(c.get("path", ""))})
        cam = c.get("camera") or ""
        known = skew.get(cam)
        r = sync_clip(ffmpeg, sound, c, window, runner, _median(known) if known else 0.0)
        # not near its time stamp: look through the whole main recording, a few tries per camera
        if r["method"] != "audio" and not known and wide_tries.get(cam, 0) < WIDE_TRIES:
            wide_tries[cam] = wide_tries.get(cam, 0) + 1
            w = sync_clip(ffmpeg, sound, c, window, runner, wide=True)
            if w["method"] == "audio" or w.get("cand", {}).get("z", 0) > r.get("cand", {}).get("z", 0):
                r = w
        if r["method"] == "audio":
            skew.setdefault(cam, []).append(r["shift"])
        results.append(r)
        _emit({"type": "progress", "value": int((i + 1) / max(1, len(clips)) * 100)})
    # a weak match that agrees with what the rest of its camera found is accepted (the clock error is the same all day)
    for r, c in zip(results, clips):
        known = skew.get(c.get("camera") or "")
        cand = r.get("cand")
        if r["method"] != "audio" and known and cand and cand["z"] >= LOW_Z:
            exp = float(c.get("offset") or 0.0)
            if abs((cand["offset"] - exp) - _median(known)) <= AGREE:
                r.update(offset=cand["offset"], shift=round(cand["offset"] - exp, 3), method="audio")
    for r in results:
        r.pop("cand", None)
    return {"type": "done", "op": "sync", "results": results}


# ── entry ─────────────────────────────────────────────────────────────────────

def run_footage(job_path, find_ffmpeg):
    try:
        with open(job_path, encoding="utf-8") as f:
            job = json.load(f)
        runner = Runner()
        runner.watch()
        ffmpeg = find_ffmpeg()
        op = job.get("op")
        if op == "probe":
            result = run_probe(job, ffmpeg, runner)
        elif op == "sync":
            result = run_sync(job, ffmpeg, runner)
        else:
            raise RuntimeError("Job invalidu.")
        _emit({"type": "progress", "value": 100})
        _emit(result)
        return 0
    except Cancel:
        _emit({"type": "cancelled"})
        return 0
    except Exception as exc:
        _emit({"type": "error", "message": str(exc).splitlines()[0] if str(exc) else type(exc).__name__})
        return 0
    finally:
        try:
            os.remove(job_path)
        except OSError:
            pass
