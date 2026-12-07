"""
Murtali (fireworks) sound analysis for Banditur.

Invoked through the transcription sidecar (one-shot processes, no Whisper model):
  transcribe --fireworks <job.json>         job: {"path": "/in.mp4"}
  transcribe --fireworks-thumbs <job.json>  job: {"path": "/in.mp4", "times": [12.5, ...], "dir": "/cache/x"}

The AUDIO track is decoded (one ffmpeg pass, 16 kHz mono) and measured per 0.1 s:
  rms        loudness, 0-255 (-60..0 dBFS)
  transient  onset strength (half-wave-rectified spectral flux), 0-255, relative to the
             clip's own 99th percentile: bangs and crackle are impulsive, music/crowd are not
  low        share of the energy below 150 Hz, 0-255: shell bursts and launch thumps
The VIDEO is also watched, very coarsely (a second ffmpeg pass, 10 frames/s at 32x18 grey), for one more curve:
  light      how much the picture BRIGHTENED since the previous frame (mean positive change), 0-255,
             relative to the clip's 99th percentile: a burst lights the sky, wind and crowd noise do not.
             Sound alone is fooled by wind on the microphone; sound AND a light peak is not. If the
             video cannot be read the curve is empty and the decision falls back to sound only.
The decisions (segments, padding, sensitivity) are made in JavaScript, so a setting
changes instantly without another analysis.

Stdout protocol (newline-delimited JSON):
  {"type": "status",   "message": "..."}
  {"type": "progress", "value": 0-100}
  {"type": "done", "duration", "fps", "width", "height", "rate": 10,
   "rms": [...], "transient": [...], "low": [...], "light": [...], "peaks": [...], "peaks_rate": 50}
  {"type": "done", "files": [...]}                (thumbs)
  {"type": "error",    "message": "..."}
  {"type": "cancelled"}

Writing "cancel" to stdin (or closing stdin) stops ffmpeg.
"""

import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading

from subtitle_render import probe, probe_text, _watch_stdin

RATE = 16000
CURVE_RATE = 10                 # values per second
BIN = RATE // CURVE_RATE        # samples per curve value
WIN = 1024
HOP = BIN // 4
LOW_HZ = 150
BLOCK_FRAMES = 4000             # STFT frames per block (bounds memory)

NO_AUDIO = "Dan il-video m'għandux ħoss."

LIGHT_W, LIGHT_H = 32, 18
LIGHT_FLOOR = 0.6               # grey levels of mean brightening that count as 'full scale' at the least
LIGHT_FRAME = LIGHT_W * LIGHT_H


def light_flux(frames, prev_row):
    """Mean positive brightness change per frame for an (n, LIGHT_FRAME) uint8 array; `prev_row` is the
    frame before the first one (None at the start of the clip: the first frame has no change)."""
    import numpy as np

    f = frames.astype(np.float32)
    first = f[:1] if prev_row is None else prev_row.astype(np.float32)[None, :]
    prev = np.vstack([first, f[:-1]])
    return np.maximum(f - prev, 0).mean(axis=1)


def light_scale(flux, nbins):
    """Light curve (list of ints 0-255, one per 0.1 s) from the per-frame flux, scaled to the clip's p99."""
    import numpy as np

    if len(flux) < 2 or nbins <= 0:
        return []
    # the floor keeps a clip with almost no flashes from stretching its own noise to full scale
    p99 = max(float(np.percentile(flux, 99)), LIGHT_FLOOR)
    out = np.clip(flux / p99 * 255.0, 0, 255)
    out = np.rint(out).astype(int)
    if len(out) < nbins:
        out = np.concatenate([out, np.zeros(nbins - len(out), dtype=int)])
    return out[:nbins].tolist()


def light_features(frames, nbins):
    """Light curve from an (n, LIGHT_H*LIGHT_W) uint8 array of grey frames sampled at CURVE_RATE
    (the all-at-once form; `LightStream` gives the same numbers from a stream)."""
    if len(frames) < 2 or nbins <= 0:
        return []
    return light_scale(light_flux(frames, None), nbins)


class LightStream:
    """The light curve from raw grey frames arriving in arbitrary pieces: only one piece, the previous
    frame and one float per frame are held, never the decoded picture of the whole clip."""

    def __init__(self):
        self.tail = b""
        self.prev = None
        self.flux = []
        self.frames = 0

    def add(self, data):
        import numpy as np

        data = self.tail + data
        end = len(data) // LIGHT_FRAME * LIGHT_FRAME
        self.tail = data[end:]
        if not end:
            return
        frames = np.frombuffer(data[:end], dtype=np.uint8).reshape(-1, LIGHT_FRAME)
        self.flux.extend(light_flux(frames, self.prev).tolist())
        self.prev = frames[-1].copy()
        self.frames += len(frames)

    def finish(self, nbins):
        import numpy as np

        return light_scale(np.asarray(self.flux, dtype=np.float32), nbins)


class _Current:
    """Stands in for 'the ffmpeg now running' so one stdin watcher can stop either pass."""
    proc = None

    def poll(self):
        return self.proc.poll() if self.proc is not None else None

    def terminate(self):
        if self.proc is not None:
            self.proc.terminate()

    def wait(self, timeout=None):
        if self.proc is not None:
            self.proc.wait(timeout=timeout)

    def kill(self):
        if self.proc is not None:
            self.proc.kill()


def light_curve(ffmpeg, path, nbins, dur, current, cancelled, emit, lo=30, hi=95):
    """Decode the picture at 10 fps, 32x18 grey, and return the light curve ([] if it can't be read)."""
    proc = subprocess.Popen(
        [ffmpeg, "-v", "error", "-i", path, "-an", "-vf",
         f"fps={CURVE_RATE},scale={LIGHT_W}:{LIGHT_H}:flags=area,format=gray", "-f", "rawvideo", "-"],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
    )
    current.proc = proc
    stream = LightStream()
    total = 0
    last = -1
    want = max(1, int(dur * CURVE_RATE) * LIGHT_FRAME)
    try:
        while not cancelled.is_set():
            buf = proc.stdout.read(LIGHT_FRAME * 512)
            if not buf:
                break
            stream.add(buf)
            total += len(buf)
            pct = lo + max(0, min(hi - lo, int(total / want * (hi - lo))))
            if pct != last:
                last = pct
                emit({"type": "progress", "value": pct})
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.stdout.close()
        proc.wait()
    if cancelled.is_set():
        return None
    return stream.finish(nbins)


def _emit(obj):
    print(json.dumps(obj, ensure_ascii=False), flush=True)


class StreamingFeatures:
    """Compute the existing audio curves from PCM blocks with only a short sample overlap."""

    def __init__(self, rate=RATE):
        import numpy as np
        from peaks import PeakAccumulator

        self.rate = rate
        self.bin_len = rate // CURVE_RATE
        self.hop = self.bin_len // 4
        self.window = np.hanning(WIN)
        self.low_bins = max(1, int(LOW_HZ * WIN / rate))
        self.peaks = PeakAccumulator(rate)
        self.byte_tail = b""
        self.fft_tail = np.empty(0, dtype=np.int16)
        self.rms_tail = np.empty(0, dtype=np.int16)
        self.rms = []
        self.flux = []
        self.low = []
        self.total = []
        self.prev = None
        self.frames_done = 0
        self.samples = 0

    def add(self, data):
        import numpy as np

        self.peaks.add(data)
        data = self.byte_tail + data
        end = len(data) // 2 * 2
        self.byte_tail = data[end:]
        x = np.frombuffer(data[:end], dtype="<i2")
        self.samples += len(x)
        rms_data = np.concatenate((self.rms_tail, x))
        n = len(rms_data) // self.bin_len
        if n:
            self._rms(rms_data[:n * self.bin_len])
        self.rms_tail = rms_data[n * self.bin_len:].copy()
        fft_data = np.concatenate((self.fft_tail, x))
        nframes = max(0, (len(fft_data) - WIN) // self.hop + 1)
        for k0 in range(0, nframes, BLOCK_FRAMES):
            k1 = min(nframes, k0 + BLOCK_FRAMES)
            idx = (np.arange(k0, k1) * self.hop)[:, None] + np.arange(WIN)[None, :]
            frames = (fft_data[idx].astype(np.float64) / 32768.0) * self.window
            mag = np.abs(np.fft.rfft(frames, axis=1))
            ref = np.vstack([self.prev[None, :], mag[:-1]]) if self.prev is not None else np.vstack([mag[:1], mag[:-1]])
            flux = np.maximum(mag - ref, 0).sum(axis=1)
            power = mag ** 2
            low = power[:, :self.low_bins].sum(axis=1)
            total = power.sum(axis=1)
            bins = ((np.arange(self.frames_done + k0, self.frames_done + k1) * self.hop + WIN - 1) // self.bin_len)
            for b, f, lo, tot in zip(bins, flux, low, total):
                b = int(b)
                while len(self.flux) <= b:
                    self.flux.append(0.0)
                    self.low.append(0.0)
                    self.total.append(0.0)
                self.flux[b] = max(self.flux[b], f)
                self.low[b] += lo
                self.total[b] += tot
            self.prev = mag[-1]
        self.frames_done += nframes
        self.fft_tail = fft_data[nframes * self.hop:].copy()

    def _rms(self, samples):
        import numpy as np
        xf = samples.astype(np.float64) / 32768.0
        rms = np.sqrt(np.mean(xf.reshape(-1, self.bin_len) ** 2, axis=1))
        db = 20 * np.log10(np.maximum(rms, 1e-6))
        self.rms.extend(np.rint(np.clip((db + 60.0) / 60.0 * 255.0, 0, 255)).astype(int).tolist())

    def finish(self):
        import numpy as np

        if len(self.rms_tail):
            self._rms(np.pad(self.rms_tail, (0, self.bin_len - len(self.rms_tail))))
            self.rms_tail = np.empty(0, dtype=np.int16)
        nbins = len(self.rms)
        if not nbins:
            return {"rms": [], "transient": [], "low": []}
        flux = np.zeros(nbins)
        low_e = np.zeros(nbins)
        tot_e = np.zeros(nbins)
        flux[:len(self.flux)] = self.flux
        low_e[:len(self.low)] = self.low
        tot_e[:len(self.total)] = self.total
        p99 = float(np.percentile(flux, 99))
        trans = np.clip(flux / p99 * 255.0, 0, 255) if p99 > 0 else np.zeros(nbins)
        low = np.where(tot_e > 0, low_e / np.maximum(tot_e, 1e-12), 0) * 255.0
        return {"rms": self.rms, "transient": np.rint(trans).astype(int).tolist(),
                "low": np.rint(np.clip(low, 0, 255)).astype(int).tolist()}


def analyse(path, find_ffmpeg, emit=_emit, cancelled=None):
    """Decode the audio and measure it. Returns the `done` event dict, or None if cancelled."""
    from peaks import PEAKS_PER_SEC

    cancelled = cancelled or threading.Event()
    ffmpeg = find_ffmpeg()
    emit({"type": "status", "message": "Qed naqra l-ħoss…"})
    info = subprocess.run([ffmpeg, "-hide_banner", "-i", path], capture_output=True, text=True, errors="replace").stderr
    dur, w, h, fps = probe_text(info)
    if not re.search(r"Stream #.*Audio:", info):
        raise RuntimeError(NO_AUDIO)
    proc = subprocess.Popen(
        [ffmpeg, "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
    )
    current = _Current()
    current.proc = proc
    threading.Thread(target=_watch_stdin, args=(current, cancelled), daemon=True).start()
    stream = StreamingFeatures(RATE)
    total = 0
    last = -1
    try:
        while not cancelled.is_set():
            buf = proc.stdout.read(1 << 20)
            if not buf or cancelled.is_set():
                break
            stream.add(buf)
            total += len(buf)
            if dur > 0:
                pct = max(0, min(30, int(total / 2 / RATE / dur * 30)))
                if pct != last:
                    last = pct
                    emit({"type": "progress", "value": pct})
    finally:
        if proc.poll() is None and (cancelled.is_set() or sys.exc_info()[0] is not None):
            proc.kill()
        proc.stdout.close()
        proc.wait()
    if cancelled.is_set():
        return None
    if not stream.samples:
        raise RuntimeError(NO_AUDIO)
    emit({"type": "status", "message": "Qed nikkalkola…"})
    curves = stream.finish()
    emit({"type": "status", "message": "Qed inħares lejn id-dawl…"})
    try:
        light = light_curve(ffmpeg, path, len(curves["rms"]), dur or stream.samples / RATE, current, cancelled, emit)
    except Exception:
        light = []
    if light is None:
        return None
    curves["light"] = light
    peaks = stream.peaks.values
    if not dur:
        dur = stream.samples / RATE
    out = {"type": "done", "duration": round(dur, 3), "fps": fps, "width": w, "height": h,
           "rate": CURVE_RATE, "peaks_rate": PEAKS_PER_SEC, "peaks": peaks}
    out.update(curves)
    return out


def run_fireworks(job_path, find_ffmpeg):
    try:
        with open(job_path, encoding="utf-8") as f:
            job = json.load(f)
        path = job.get("path")
        if not path or not os.path.isfile(path):
            raise RuntimeError(f"Fajl ma nstabx: {path}")
        cancelled = threading.Event()
        result = analyse(path, find_ffmpeg, _emit, cancelled)
        if result is None:
            _emit({"type": "cancelled"})
        else:
            _emit({"type": "progress", "value": 100})
            _emit(result)
        return 0
    except Exception as exc:
        _emit({"type": "error", "message": str(exc).splitlines()[0] if str(exc) else type(exc).__name__})
        return 0
    finally:
        try:
            os.remove(job_path)
        except OSError:
            pass


def run_thumbs(job_path, find_ffmpeg):
    """One JPEG (480 px wide) per requested time, fast-seeked, written to job['dir']/<i>.jpg."""
    try:
        with open(job_path, encoding="utf-8") as f:
            job = json.load(f)
        path, times, out_dir = job.get("path"), job.get("times") or [], job.get("dir")
        if not path or not os.path.isfile(path) or not out_dir:
            raise RuntimeError("Job invalidu.")
        os.makedirs(out_dir, exist_ok=True)
        ffmpeg = find_ffmpeg()
        import lut as lutmod
        work = tempfile.mkdtemp(prefix="banditur-thumbs-")
        staged = lutmod.stage(work)
        pre = lutmod.chain(staged, "t")
        vf = (pre + "," if pre else "") + "scale=480:-2"
        files = []
        for i, t in enumerate(times):
            dest = os.path.join(out_dir, f"{i}.jpg")
            subprocess.run(
                [ffmpeg, "-y", "-v", "error", "-ss", f"{max(0.0, float(t)):.3f}", "-i", path, "-frames:v", "1",
                 "-vf", vf, "-q:v", "4", dest],
                stdin=subprocess.DEVNULL, capture_output=True, cwd=work,  # the LUT is named relative to work
            )
            files.append(dest if os.path.isfile(dest) else None)
            _emit({"type": "progress", "value": int((i + 1) / max(1, len(times)) * 100)})
        shutil.rmtree(work, ignore_errors=True)
        _emit({"type": "done", "files": files})
        return 0
    except Exception as exc:
        _emit({"type": "error", "message": str(exc).splitlines()[0] if str(exc) else type(exc).__name__})
        return 0
    finally:
        try:
            os.remove(job_path)
        except OSError:
            pass
