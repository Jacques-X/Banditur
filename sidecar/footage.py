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
      modification time minus its duration (`start_source` "metadata" / "file"); a Sony sidecar (C0001M01.XML next to
      C0001.MP4) gives the model with serial number and the start with its own time zone, and wins. `detail` is the
      stream's profile, pixel format and sound format (tells two cameras of one make apart). `timecode` is the file's
      own start timecode ("10:23:45:12", "" when it has none), which DaVinci matches the media by. Files ffmpeg cannot read give
      {"path", "error"} instead.

  {"op": "sync", "main": [{"path", "offset"}, ...], "clips": [{"id", "path", "offset", "duration", "camera"}, ...], "window": 90}
      Offsets are seconds on the main timeline. Each clip's sound is lined up with the main camera's sound inside
      offset ± window, by the correlation of the sound's band envelopes (24 bands, 150-3500 Hz, 20 ms frames, slow level
      removed: it survives a moving camera, echo and another level), then sharpened with GCC-PHAT on 4 s of waveform. A camera's clock error found by one clear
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
SEGMENT = 60.0                  # seconds of a clip tried against the main sound
MIN_Z = 8.0                      # a peak this many robust standard deviations above the rest counts as a match
WIDE_Z = 10.0                    # the same over the whole recording (more places for chance to produce a peak)
LOW_Z = 5.5                      # a weaker peak counts if it agrees with another part of the clip or with the camera's other clips
SEG_AGREE = 0.6                  # s: two parts of one clip that find the same place within this agree
HOP = 160                        # samples (20 ms) between the frames of the sound's envelope
WIN = 400                        # samples in one frame
BANDS = 24                       # log-spaced bands of the envelope
LEVEL_SPAN = 100                 # frames (2 s) over which the slow level (distance, gain) is taken out
REFINE_Z = 8.0                   # z the waveform must reach to sharpen the match
REFINE = 4.0                     # s of sound used to sharpen the match to a few milliseconds
AGREE = 2.0                      # s: how close "agrees" is
WIDE_TRIES = 3                   # clips per camera searched over the whole recording before giving up on it
BLOCK = 300.0                    # s of main sound correlated at once
CACHE_SAMPLES = RATE * 3600 * 4  # decoded main sound kept in memory (four hours, as 16-bit: 230 MB)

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
    detail = []
    pm = re.search(r"Video:\s*[A-Za-z0-9_]+\s*\(([^)]*)\)", vline)
    if pm:
        detail.append(pm.group(1).strip())                 # profile: "High", "High 4:2:2 Intra"
    xm = re.search(r"\)\s*,\s*([a-z][a-z0-9]*)\b", vline) or re.search(r"Video:\s*[A-Za-z0-9_]+[^,]*,\s*([a-z][a-z0-9]*)\b", vline)
    if xm:
        detail.append(xm.group(1))                         # pixel format: "yuv420p", "yuv422p10le"
    aline = next((ln for ln in info.splitlines() if "Audio:" in ln), "")
    am = re.search(r"Audio:\s*([A-Za-z0-9_]+).*?,\s*(\d+) Hz,\s*([^,]+)", aline)
    if am:
        detail.append(f"{am.group(1)} {am.group(3).strip()}")  # "pcm_s24be 4 channels"
    tm = re.search(r"^\s*timecode\s*:\s*(\d\d):(\d\d):(\d\d)([:;]\d\d)\s*$", info, re.M | re.I)
    return {
        "timecode": f"{tm.group(1)}:{tm.group(2)}:{tm.group(3)}{tm.group(4)}" if tm else "",
        "detail": "|".join(detail),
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


def sony_sidecar(path):
    """Sony cameras (FX3, A7 series ...) write C0001M01.XML next to C0001.MP4 (NonRealTimeMeta): the camera's model and
    serial number, and the start of the clip with its own time zone (CreationDate). {} when there is none."""
    folder, name = os.path.split(path)
    stem = os.path.splitext(name)[0]
    try:
        names = os.listdir(folder or ".")
    except OSError:
        return {}
    xml = next((n for n in names if n.lower() in (stem.lower() + "m01.xml", stem.lower() + ".xml")), None)
    if not xml:
        return {}
    try:
        with open(os.path.join(folder, xml), encoding="utf-8", errors="replace") as f:
            text = f.read(200000)
    except OSError:
        return {}
    out = {}
    m = re.search(r"<CreationDate\s+value=\"([^\"]+)\"", text)
    if m:
        out["start"] = _iso_epoch(m.group(1))
    d = re.search(r"<Device\b[^>]*>", text)
    if d:
        model = re.search(r"modelName=\"([^\"]*)\"", d.group(0))
        serial = re.search(r"serialNo=\"([^\"]*)\"", d.group(0))
        if model and model.group(1):
            out["model"] = model.group(1) + (f" #{serial.group(1)}" if serial and serial.group(1) else "")
    return out


def probe_clip(ffmpeg, path, runner):
    if not os.path.isfile(path):
        return {"path": path, "error": NO_FILE}
    _, _, err = runner.run([ffmpeg, "-hide_banner", "-i", path])
    info = err.decode("utf-8", "replace")
    out = parse_info(info, os.path.getmtime(path))
    side = sony_sidecar(path)
    if side.get("start"):                      # the camera's own start, with its time zone, beats the file's
        out["start"], out["start_source"] = side["start"], "metadata"
    if side.get("model") and not out["model"]:
        out["model"] = side["model"]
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
        import numpy as np

        data = decode(self.ffmpeg, path, self.runner)
        data = np.zeros(0, dtype=np.int16) if data is None else (data * 32767).astype(np.int16)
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
                out[lo - i0: hi - i0] = data[lo - s: hi - s].astype(np.float32) / 32768.0
        return out


def _features(x):
    """Sound → how loud each of 24 bands is, frame by frame (log), with the slow level taken out. This is what two
    cameras at different distances, with different microphones and a moving camera, still share (not the waveform)."""
    import numpy as np

    n = (len(x) - WIN) // HOP + 1
    if n < 5:
        return None
    idx = np.arange(WIN)[None, :] + HOP * np.arange(n)[:, None]
    sp = np.abs(np.fft.rfft(x[idx] * np.hanning(WIN)[None, :], 512, axis=1)) ** 2
    fq = np.fft.rfftfreq(512, 1.0 / RATE)
    edges = np.geomspace(BAND[0], BAND[1], BANDS + 1)
    out = np.empty((n, BANDS), np.float32)
    for b in range(BANDS):
        m = (fq >= edges[b]) & (fq < edges[b + 1])
        out[:, b] = np.log(sp[:, m].sum(1) + 1e-7)
    c = np.cumsum(np.vstack([np.zeros((1, BANDS)), out]), 0)
    k = np.arange(n)
    lo, hi = np.clip(k - LEVEL_SPAN // 2, 0, n), np.clip(k + LEVEL_SPAN // 2, 0, n)
    return out - (c[hi] - c[lo]) / (hi - lo)[:, None]


def env_match(region, clip):
    """Where `clip` starts inside `region`, by the correlation of their band envelopes (normalised). Unlike the waveform
    it survives a camera that moves (the delay changes by milliseconds a second), echo and a different level.
    Returns (seconds ≥ 0, z) or None; z is the peak's height in robust standard deviations of the other lags."""
    import numpy as np

    fr, fc = _features(region), _features(clip)
    if fr is None or fc is None or len(fr) < len(fc):
        return None
    T, t = len(fr), len(fc)
    n = 1 << int(np.ceil(np.log2(T + t)))
    cc = np.fft.irfft((np.fft.rfft(fr, n, axis=0) * np.conj(np.fft.rfft(fc, n, axis=0))).sum(1), n)[: T - t + 1]
    e = np.cumsum(np.concatenate([[0.0], (fr ** 2).sum(1)]))
    cc = cc / (np.sqrt(np.maximum(e[t: t + len(cc)] - e[: len(cc)], 1e-9)) * np.sqrt((fc ** 2).sum()))
    k = int(np.argmax(cc))
    rest = np.delete(cc, np.arange(max(0, k - 50), min(len(cc), k + 51)))
    if len(rest) < 20:
        rest = cc
    mu = float(np.median(rest))
    sd = 1.4826 * float(np.median(np.abs(rest - mu)))
    if sd <= 0:
        return None
    d = 0.0
    if 0 < k < len(cc) - 1:
        den = cc[k - 1] - 2 * cc[k] + cc[k + 1]
        if den < 0:
            d = 0.5 * (cc[k - 1] - cc[k + 1]) / den
    return (k + d) * HOP / RATE, float((cc[k] - mu) / sd)


def best_match(sound, clip, a, b):
    """The best place for `clip` in the main sound between a and b (s on the timeline): (offset, z) or None.
    A long range is searched in blocks, so memory stays small however long the shoot is."""
    best = None
    t = a
    clip_s = len(clip) / RATE
    while t < b:
        region = sound.region(t, min(b, t + BLOCK + clip_s))
        if region.any():
            found = env_match(region, clip)
            if found is not None and (best is None or found[1] > best[1]):
                best = (t + found[0], found[1])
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
    cands = []   # (offset, z, clip, t0) of each part of the clip
    # the start of the clip, its middle and its end (the start may lie outside what the main camera recorded)
    for t0 in sorted({0.0, max(0.0, duration / 2 - SEGMENT / 2), max(0.0, duration - SEGMENT)}):
        seg = min(SEGMENT, duration - t0)
        clip = decode(ffmpeg, c["path"], runner, t0, seg)
        if clip is None or len(clip) < RATE * 5:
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
        cands.append((found[0] - t0, found[1], clip, t0))
        if found[1] >= need:
            break
    if not cands:
        return base
    top = max(cands, key=lambda x: x[1])
    base["cand"] = {"offset": round(top[0], 3), "z": round(top[1], 1)}
    base["confidence"] = round(top[1], 1)
    chosen = top if top[1] >= need else None
    if chosen is None:
        # two different parts of the clip that find the same place are not chance
        for i, p in enumerate(cands):
            if p[1] >= LOW_Z and any(q is not p and q[1] >= LOW_Z and abs(q[0] - p[0]) <= SEG_AGREE for q in cands):
                chosen = p
                break
    if chosen is not None:
        off = _refine(sound, chosen[2], chosen[3], chosen[0], runner)
        base.update(offset=round(off, 3), shift=round(off - expected, 3), method="audio")
    return base


def _refine(sound, clip, t0, offset, runner):
    """The envelope match is good to a frame or two; the waveform of 4 s from the middle of the part sharpens it to a
    few milliseconds when it still agrees (it does not when the camera is moving fast: the match then stays)."""
    n = int(REFINE * RATE)
    if len(clip) < n + RATE:
        return offset
    c0 = (len(clip) - n) // 2
    start = offset + t0 + c0 / RATE
    a = max(0.0, start - 0.4)
    region = sound.region(a, start + REFINE + 0.4)
    found = gcc_phat(region, clip[c0: c0 + n]) if region.any() else None
    if found is None or found[1] < REFINE_Z:
        return offset
    refined = a + found[0] / RATE - t0 - c0 / RATE
    return refined if abs(refined - offset) <= 0.4 else offset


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
    # a clip too short or too quiet to match (a few seconds) still gets its camera's clock error, once at least two clips
    # of that camera agree on it; without it the clip would sit where the wrong clock puts it
    for r, c in zip(results, clips):
        known = skew.get(c.get("camera") or "")
        if r["method"] == "audio" or not known or len(known) < 2:
            continue
        med = _median(known)
        if sum(1 for k in known if abs(k - med) <= AGREE) * 2 > len(known):
            exp = float(c.get("offset") or 0.0)
            r.update(offset=round(exp + med, 3), shift=round(med, 3), method="clock")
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
