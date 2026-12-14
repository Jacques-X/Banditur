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

  {"op": "sync", "main": [{"path", "offset"}], "clips": [{"id", "path", "duration"}]}
      Index Main once per job and search all of it by sound for every clip.
      Only audio matches have an offset. Unmatched clips stay out of the timeline.

Stdout protocol (newline-delimited JSON): {"type": "status"|"progress"|"done"|"error"|"cancelled"}.
Writing "cancel" to stdin (or closing stdin) stops it.
"""

import datetime
import json
import math
import os
import re
import subprocess
import sys
import threading

import numpy as np

from subtitle_render import probe_text

RATE = 8000                      # Hz: speech and room tone are all the match needs
BAND = (150.0, 3500.0)           # Hz kept in the correlation
SEGMENT = 30.0                  # seconds of a clip tried against the main sound
MIN_Z = 8.0                      # a peak this many robust standard deviations above the rest counts as a match
LOW_Z = 5.5                      # a weaker peak counts if it agrees with another part of the clip
SEG_AGREE = 0.6                  # s: two parts of one clip that find the same place within this agree
HOP = 160                        # samples (20 ms) between the frames of the sound's envelope
WIN = 400                        # samples in one frame
BANDS = 24                       # log-spaced bands of the envelope
LEVEL_SPAN = 100                 # frames (2 s) over which the slow level (distance, gain) is taken out
REFINE_Z = 8.0                   # z the waveform must reach to sharpen the match
REFINE = 4.0                     # s of sound used to sharpen the match to a few milliseconds
BLOCK = 120.0                    # s of main sound correlated at once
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

    if len(clip) < rate or len(region) < len(clip) or not np.all(np.isfinite(region)) or not np.all(np.isfinite(clip)) or np.std(clip) < 1e-5:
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
    if not np.isfinite(sd) or sd < 1e-12:
        return None
    return k, float((cc[k] - cc.mean()) / sd)


class MainSound:
    """The main camera's sound laid out on the main timeline, decoded clip by clip and kept while it fits in memory."""

    def __init__(self, ffmpeg, main, runner):
        self.ffmpeg, self.runner = ffmpeg, runner
        self.main = [(m["path"], float(m["offset"])) for m in main if isinstance(m.get("path"), str)]
        self.cache = {}   # path → samples, oldest first
        self.size = 0
        self._span = None
        self.lengths = {}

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
        if self._span is None:
            self.lengths = {p: len(self.clip(p)) for p, _ in self.main}
            ends = [off + self.lengths[p] / RATE for p, off in self.main]
            self._span = (min([o for _, o in self.main] or [0.0]), max(ends or [0.0]))
        return self._span

    def region(self, t0, t1):
        """Main sound from t0 to t1 seconds on the timeline (silence where no main clip is)."""
        import numpy as np

        i0 = int(round(t0 * RATE))
        out = np.zeros(max(0, int(round(t1 * RATE)) - i0), dtype=np.float32)
        for path, off in self.main:
            s = int(round(off * RATE))
            if s >= i0 + len(out) or (path in self.lengths and s + self.lengths[path] <= i0):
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


class SoundIndex:
    """Reusable frequency-domain fingerprints. Each possible start belongs to
    exactly one block. The extra tail lets an excerpt cross a block boundary."""
    def __init__(self, sound):
        self.blocks = []
        self.runner = sound.runner
        sound.span()
        # Enumerate recorded intervals only, even when Main has long gaps.
        starts = set()
        for path, off in sound.main:
            end = off + sound.lengths[path] / RATE
            starts.update(range(math.floor(off / BLOCK), math.ceil(end / BLOCK)))
        for i in sorted(starts):
            self.runner.check()
            start = i * BLOCK
            self.add(start, sound.region(start, min(sound.span()[1], start + BLOCK + SEGMENT + 1)))

    def add(self, start, region):
        import numpy as np
        if not region.any() or not np.isfinite(region).all():
            return
        fr = _features(region)
        if fr is None:
            return
        energy = np.concatenate(([0.0], np.cumsum((fr * fr).sum(1))))
        squared = np.concatenate(([0.0], np.cumsum(region.astype(np.float64) ** 2)))
        starts = np.arange(len(fr)) * HOP
        silent = (squared[starts + WIN] - squared[starts]) < WIN * 1e-10
        missing = np.concatenate(([0], np.cumsum(silent)))
        # Only nonnegative, fully contained lags are used, so circular
        # correlation needs no extra padding beyond the reference length.
        n = 1 << (len(fr) - 1).bit_length()
        fft = np.fft.rfft(fr, n, axis=0).astype(np.complex64)
        self.blocks.append((start, len(region), energy, missing, n, fft))

    def search(self, clip):
        import numpy as np
        if not np.isfinite(clip).all() or np.std(clip) < 1e-5:
            return None
        fc = _features(clip)
        if fc is None:
            return None
        t, power = len(fc), float((fc * fc).sum())
        if power < 1e-6 or not math.isfinite(power):
            return None
        queries, scores = {}, []
        for start, samples, energy, missing, n, fft in self.blocks:
            self.runner.check()
            count = min(int(BLOCK * RATE / HOP), (samples - len(clip)) // HOP + 1)
            if count <= 0:
                continue
            local = energy[t:t + count] - energy[:count]
            valid = (missing[t:t + count] - missing[:count] <= max(2, int(t * .05))) & (local > 1e-6)
            if not valid.any():
                continue
            if n not in queries:
                queries[n] = np.fft.rfft(fc, n, axis=0).conj().astype(np.complex64)
            cc = np.fft.irfft((fft * queries[n]).sum(1), n)[:count]
            cc = cc / np.sqrt(np.maximum(local, 1e-12) * power)
            cc[~valid] = -np.inf
            scores.append((start, cc))
        if not scores:
            return None
        # Compare competing peaks across the entire recording, including
        # repetitions in different blocks. Exclude only the local peak.
        start, best = max(scores, key=lambda pair: pair[1].max())
        k = int(best.argmax())
        peak = float(best[k])
        if not math.isfinite(peak) or peak < .12:
            return None
        at = start + k * HOP / RATE
        rest = []
        for origin, cc in scores:
            center = round((at - origin) * RATE / HOP)
            valid = np.isfinite(cc)
            if -15 <= center < len(cc) + 15:
                valid[max(0, center - 15):center + 16] = False
            rest.append(cc[valid])
        rest = np.concatenate(rest)
        if len(rest) < 20 or rest.max() >= peak * .90:
            return None
        mu = np.median(rest)
        sd = 1.4826 * np.median(np.abs(rest - mu))
        if not np.isfinite(sd) or sd < 1e-6:
            return None
        if 0 < k < len(best) - 1 and np.isfinite(best[k-1:k+2]).all():
            den = best[k-1] - 2 * peak + best[k+1]
            if den < 0:
                at += .5 * (best[k-1] - best[k+1]) / den * HOP / RATE
        return float(at), float((peak - mu) / sd)


def sync_clip(ffmpeg, sound, c, index, runner):
    """Match by sound only. Subtract excerpt position to preserve negative starts."""
    duration = float(c.get("duration") or 0)
    result = {"id": c.get("id"), "method": "unmatched", "confidence": 0.0}
    if not os.path.isfile(c.get("path", "")) or duration < 2 or not index.blocks:
        return result
    # Short clips need as much audio as possible. Longer clips also provide
    # independent checks and coverage when one end lies outside Main.
    size = min(SEGMENT, max(2.0, duration / 2))
    parts = [(0.0, duration)] if duration <= 6 else []
    parts += [(t, size) for t in sorted({0.0, (duration - size) / 2, duration - size})]
    if duration > 10:
        parts += [(0.0, 4.0), (duration - 4.0, 4.0)]
    candidates = []
    whole = decode(ffmpeg, c["path"], runner, 0, duration) if duration <= 90 else None
    for t0, seconds in dict.fromkeys(parts):
        runner.check()
        if seconds == 4 and duration > 10 and any(p[1] >= MIN_Z for p in candidates):
            continue
        clip = (whole[round(t0 * RATE):round((t0 + seconds) * RATE)] if whole is not None
                else decode(ffmpeg, c["path"], runner, t0, seconds))
        if clip is None or len(clip) < RATE * 2:
            continue
        found = index.search(clip)
        if found is not None:
            candidates.append((found[0] - t0, found[1], clip, t0))
    if not candidates:
        return result
    top = max(candidates, key=lambda p: p[1])
    result["confidence"] = round(top[1], 1)
    if any(p[1] >= MIN_Z and abs(p[0] - top[0]) > SEG_AGREE for p in candidates):
        return result
    independent = any(
        abs(p[0] - q[0]) <= SEG_AGREE and p[3] + len(p[2]) / RATE <= q[3] + .001
        and min(p[1], q[1]) >= LOW_Z for p in candidates for q in candidates)
    # A weak consensus must support the actual chosen peak.
    if top[1] < MIN_Z and (not independent or any(
            p[1] >= LOW_Z and abs(p[0] - top[0]) > SEG_AGREE for p in candidates)):
        return result
    offset = _refine(sound, top[2], top[3], top[0], runner)
    result.update(method="audio", offset=round(offset, 4))
    return result


def _refine(sound, clip, t0, offset, runner):
    """The envelope match is good to a frame or two; the waveform of 4 s from the middle of the part sharpens it to a
    few milliseconds when it still agrees (it does not when the camera is moving fast: the match then stays)."""
    n = min(int(REFINE * RATE), len(clip) - RATE // 2)
    c0 = (len(clip) - n) // 2
    start = offset + t0 + c0 / RATE
    a = max(0.0, start - 0.4)
    region = sound.region(a, start + n / RATE + 0.4)
    found = gcc_phat(region, clip[c0: c0 + n]) if region.any() else None
    if found is None or found[1] < REFINE_Z:
        return offset
    refined = a + found[0] / RATE - t0 - c0 / RATE
    return refined if abs(refined - offset) <= 0.4 else offset


def run_sync(job, ffmpeg, runner):
    clips = [c for c in (job.get("clips") or []) if isinstance(c, dict)]
    sound = MainSound(ffmpeg, job.get("main") or [], runner)
    _emit({"type": "status", "message": "Qed nindiċizza l-ħoss tal-Main…"})
    index = SoundIndex(sound)
    results = []
    for i, c in enumerate(clips):
        runner.check()
        _emit({"type": "status", "message": os.path.basename(c.get("path", ""))})
        results.append(sync_clip(ffmpeg, sound, c, index, runner))
        _emit({"type": "progress", "value": int((i + 1) / len(clips) * 100)})
    return {"type": "done", "op": "sync", "pipeline": "audio-index-1", "results": results}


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
