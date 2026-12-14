"""
Studio → Isfond: cut a photo out of its backdrop and keep the dust.

Invoked through the transcription sidecar (one-shot process, no Whisper model):
  transcribe --cutout <job.json>
  job: {"path": "/in.jpg", "output": "/out.png",     a NEW file (never the original); written through <output>.part
        "dust": 0-1,                                 how much dust to keep (0 = the subject only)
        "maxSide": 0,                                longest side of the output in px, 0 = the photo's own size (previews are small)
        "cacheDir": ".../cutout", "modelDir": ".../models"}

An ordinary background remover keeps only what the network calls "the subject" and throws loose specks away.
Two things are laid over each other here:
  1. the subject: ISNet general use (ONNX, 1024x1024, Apache-2.0) gives a soft alpha for the main object;
  2. the dust: the backdrop is a plain colour that may fade or carry a shadow, so its colour is measured all
     over the picture (the median of what the network calls background, per cell, so specks cannot move it),
     and every pixel is given an alpha by how far it lies from the backdrop *there*. A faint speck becomes
     a semi-transparent one instead of disappearing.
alpha = max(subject, dust). Wherever alpha is below 1 the pixel's colour is un-mixed from the backdrop
(F = (P - (1 - alpha) * B) / alpha) so the result sits on any colour without a red halo.
The network's answer is kept per photo (<cacheDir>/<key>.mask), so moving the dust slider only redoes the colour pass.

Stdout protocol (newline-delimited JSON): status, progress 0-100, then
  {"type": "done", "path", "width", "height", "dust": bool}  (dust false = no backdrop found, or dust 0: subject only)
  {"type": "error", "message"} or {"type": "cancelled"}
Writing "cancel" to stdin (or closing stdin) stops the job.
"""

import hashlib
import json
import math
import os
import re
import subprocess
import threading

from matte import _emit, _sha256, execution_providers, fetch_model, prune_cache
from subtitle_render import _watch_stdin

MODEL_FILE = "isnet-general-use.onnx"
MODEL_URL = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx"
MODEL_SHA256 = "60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a"
MODEL_BYTES = 178648008
SIZE = 1024            # the network's input and output size
ANALYSIS = 512         # the backdrop is measured on a copy no longer than this
CELL = 8               # backdrop cell, in analysis pixels
BAND = 256             # rows handled at a time (bounds memory on large photos)
MAX_SIDE = 12000
CACHE_DAYS = 30
EXTENSIONS = ("jpg", "jpeg", "png", "webp", "tif", "tiff", "bmp")

CANCELLED = "cancelled"


# ── small helpers ────────────────────────────────────────────────────────────

def jpeg_orientation(path):
    """The EXIF orientation (1-8) of a JPEG; 1 for anything else or when there is none."""
    try:
        with open(path, "rb") as f:
            data = f.read(131072)
        if data[:2] != b"\xff\xd8":
            return 1
        pos = 2
        while pos + 4 <= len(data) and data[pos] == 0xFF:
            marker = data[pos + 1]
            n = int.from_bytes(data[pos + 2:pos + 4], "big")
            if marker == 0xE1 and data[pos + 4:pos + 10] == b"Exif\0\0":
                tiff = data[pos + 10:pos + 2 + n]
                big = tiff[:2] == b"MM"
                rd = lambda o, k: int.from_bytes(tiff[o:o + k], "big" if big else "little")
                ifd = rd(4, 4)
                for i in range(rd(ifd, 2)):
                    e = ifd + 2 + i * 12
                    if rd(e, 2) == 0x0112:
                        v = rd(e + 8, 2)
                        return v if 1 <= v <= 8 else 1
                return 1
            if marker == 0xDA:
                break
            pos += 2 + n
    except Exception:
        pass
    return 1


def orient(a, o):
    """Turn an array decoded as stored (rows, columns, …) upright for EXIF orientation `o`."""
    import numpy as np

    if o == 2:
        return a[:, ::-1]
    if o == 3:
        return a[::-1, ::-1]
    if o == 4:
        return a[::-1]
    if o == 5:
        return np.swapaxes(a, 0, 1)
    if o == 6:
        return np.swapaxes(a, 0, 1)[:, ::-1]
    if o == 7:
        return np.swapaxes(a, 0, 1)[::-1, ::-1]
    if o == 8:
        return np.swapaxes(a, 0, 1)[::-1]
    return a


def stored_size(ffmpeg, path):
    """Width and height of the picture as it is stored (the first video stream's size in ffmpeg's report)."""
    r = subprocess.run([ffmpeg, "-hide_banner", "-noautorotate", "-i", path], capture_output=True, text=True, errors="replace")
    for line in r.stderr.splitlines():
        if "Video:" in line:
            m = re.search(r"\b(\d{2,6})x(\d{2,6})\b", line.split("Video:", 1)[1])
            if m:
                return int(m.group(1)), int(m.group(2))
    raise RuntimeError("Ma stajtx naqra l-ritratt.")


def target_size(w, h, max_side):
    """The output size for an upright photo of w x h: the photo's own, or scaled down so the long side is `max_side`."""
    if not max_side or max(w, h) <= max_side:
        return w, h
    s = max_side / max(w, h)
    return max(1, round(w * s)), max(1, round(h * s))


def cache_key(path):
    st = os.stat(path)
    return hashlib.sha1(f"{os.path.abspath(path)}|{st.st_size}|{int(st.st_mtime)}|isnet1".encode("utf-8")).hexdigest()[:16]


# ── resampling (numpy only) ──────────────────────────────────────────────────

def sample_rows(a, H, W, r0, r1):
    """Rows r0..r1-1 of `a` ((h, w) or (h, w, c), float) stretched bilinearly to H x W."""
    import numpy as np

    h, w = a.shape[:2]
    ys = np.clip((np.arange(r0, r1) + 0.5) * h / H - 0.5, 0, h - 1)
    xs = np.clip((np.arange(W) + 0.5) * w / W - 0.5, 0, w - 1)
    y0 = np.floor(ys).astype(np.int64)
    x0 = np.floor(xs).astype(np.int64)
    y1 = np.minimum(y0 + 1, h - 1)
    x1 = np.minimum(x0 + 1, w - 1)
    fy = (ys - y0).astype(np.float32)
    fx = (xs - x0).astype(np.float32)
    if a.ndim == 3:
        fy, fx = fy[:, None, None], fx[None, :, None]
    else:
        fy, fx = fy[:, None], fx[None, :]
    top = a[y0][:, x0] * (1 - fx) + a[y0][:, x1] * fx
    bot = a[y1][:, x0] * (1 - fx) + a[y1][:, x1] * fx
    return (top * (1 - fy) + bot * fy).astype(np.float32)


def block_mean(a, f):
    """Average f x f blocks (the edges that do not fill a block are dropped)."""
    if f <= 1:
        return a.astype("float32")
    h, w = a.shape[0] // f * f, a.shape[1] // f * f
    a = a[:h, :w].astype("float32")
    shape = (h // f, f, w // f, f) + a.shape[2:]
    return a.reshape(shape).mean(axis=(1, 3))


# ── the backdrop ─────────────────────────────────────────────────────────────

def dilate(a, r):
    """Grey-scale dilation of a 2-D array by a (2r+1) square."""
    import numpy as np

    out = a
    for axis in (0, 1):
        p = np.pad(out, [(r, r) if i == axis else (0, 0) for i in range(2)], mode="edge")
        n = out.shape[axis]
        out = np.max([np.take(p, range(k, k + n), axis=axis) for k in range(2 * r + 1)], axis=0)
    return out


def backdrop_field(rgb, mask, cell=CELL, bg_below=0.03):
    """The backdrop colour all over the picture, as a small grid (gh, gw, 3) float, or None when no backdrop shows.
    `rgb` (h, w, 3) uint8 and `mask` (h, w) float 0-1 (the subject) are the analysis copy. Each cell holds the colour of the dark
    end (15-45 %) of the pixels the network calls background, so dust, which only lightens, cannot move it; a cell with
    too little background (under the subject) is filled in from its neighbours."""
    import numpy as np

    h, w = mask.shape
    gh, gw = h // cell, w // cell
    if gh < 2 or gw < 2:
        return None
    mask = dilate(mask, 6)      # the network's edge is not exact: keep well away from the subject
    px = rgb[: gh * cell, : gw * cell].astype(np.float32).reshape(gh, cell, gw, cell, 3).transpose(0, 2, 1, 3, 4).reshape(gh, gw, cell * cell, 3)
    ok = (mask[: gh * cell, : gw * cell] < bg_below).reshape(gh, cell, gw, cell).transpose(0, 2, 1, 3).reshape(gh, gw, cell * cell)
    known = ok.sum(axis=2) >= (cell * cell) // 2
    if int(known.sum()) < 4:
        return None
    grid = np.zeros((gh, gw, 3), dtype=np.float32)
    for y, x in zip(*np.nonzero(known)):
        # Dust only ever lightens the backdrop, so the backdrop is the dark end of the cell, not its median: where
        # sugar covers half the floor the median is pink and the true backdrop would then look like a dark speck.
        c = px[y, x][ok[y, x]]
        c = c[np.argsort(c.sum(axis=1))]
        n = len(c)
        grid[y, x] = c[int(n * 0.15):max(int(n * 0.45), int(n * 0.15) + 1)].mean(axis=0)
    mean = grid[known].mean(axis=0)
    grid[~known] = mean
    hole = ~known
    for _ in range(gh + gw):
        if not hole.any():
            break
        p = np.pad(grid, ((1, 1), (1, 1), (0, 0)), mode="edge")
        avg = (p[:-2, 1:-1] + p[2:, 1:-1] + p[1:-1, :-2] + p[1:-1, 2:]) / 4
        grid[hole] = avg[hole]
    return grid


def weighted_quantile(centers, counts, q):
    import numpy as np

    total = counts.sum()
    if total <= 0:
        return 0.0
    c = np.cumsum(counts)
    return float(centers[int(np.searchsorted(c, q * total))])


def spread_of(hist, step, origin=0.0):
    """Median and robust spread (1.4826 x MAD) of a histogram whose bins are `step` wide, starting at `origin`."""
    import numpy as np

    centers = origin + (np.arange(len(hist)) + 0.5) * step
    med = weighted_quantile(centers, hist, 0.5)
    dev = np.abs(centers - med)
    order = np.argsort(dev)
    return med, 1.4826 * weighted_quantile(dev[order], hist[order], 0.5)


def thresholds(u_med, u_sigma, d_sigma, dust):
    """What counts as dust. Dust is lighter than the backdrop, so it is measured by `u`, the share of white mixed into
    the backdrop (0 = backdrop, 1 = white): below `lo` it is backdrop texture, above `hi` it is fully there.
    `gate_lo`/`gate_hi` (a distance in RGB) say how far a pixel must lie from the backdrop to count as the subject
    rather than a gap in it. Returns a dict."""
    k = 10.0 - 6.5 * min(1.0, max(0.0, dust))
    lo = u_med + max(u_sigma, 0.006) * k
    gate_lo = max(d_sigma, 1.5) * 6.0
    return {"lo": lo, "hi": lo * 1.5 + 0.1, "gate_lo": gate_lo, "gate_hi": gate_lo * 1.6 + 8.0}


def subject_alpha(m):
    """Soft 0-1 network answer → crisper alpha (smoothstep between 0.2 and 0.8), float."""
    import numpy as np

    t = np.clip((m - 0.2) / 0.6, 0.0, 1.0)
    return t * t * (3 - 2 * t)


def smooth01(x):
    import numpy as np

    x = np.clip(x, 0.0, 1.0)
    return x * x * (3 - 2 * x)


def white_share(P, B):
    """For pixels P over backdrop B: (u, diff) with u = how much white is mixed into the backdrop (unclipped)."""
    import numpy as np

    diff = P - B
    toward = np.float32(255.0) - B
    return (diff * toward).sum(axis=2) / np.maximum((toward ** 2).sum(axis=2), 1e-6), diff


def compose(P, B, m, th):
    """One band: pixels P (r, w, 3) float 0-255, backdrop B (same), network mask m (r, w), thresholds `th` → RGBA uint8.
    alpha = max(subject, dust). The subject counts only where the pixel is not just backdrop (a gap in the pastry that
    the network filled in stays clear). Dust is the white share mixed into the backdrop, so dark backdrop texture is
    never kept; its colour is white (a little of the un-mixed colour is kept for coloured crumbs)."""
    import numpy as np

    u, diff = white_share(P, B)
    d = np.sqrt((diff ** 2).sum(axis=2))
    gate = smooth01((d - th["gate_lo"]) / max(th["gate_hi"] - th["gate_lo"], 1e-6))
    a_s = subject_alpha(m) * gate
    # alpha is the white share itself (a 40 % speck is 40 % opaque white), switched on smoothly above the noise
    a_c = np.clip(u, 0.0, 1.0) * smooth01((u - th["lo"]) / max(th["hi"] - th["lo"], 1e-6))
    a = np.maximum(a_s, a_c)
    unmixed = np.clip((P - (1.0 - a)[..., None] * B) / np.maximum(a, 0.15)[..., None], 0, 255)
    dust = (a_c > a_s)[..., None]
    F = np.where(dust, 0.8 * 255.0 + 0.2 * unmixed, unmixed)
    out = np.empty(P.shape[:2] + (4,), dtype=np.uint8)
    alpha = np.rint(a * 255).astype(np.uint8)
    out[..., :3] = np.rint(F).astype(np.uint8)
    out[..., 3] = alpha
    out[alpha == 0, :3] = 0
    return out


# ── the network ──────────────────────────────────────────────────────────────

class Isnet:
    """ISNet general use through onnxruntime. CUDA when this onnxruntime has it, but a card that cannot run the
    network (too little memory for 1024², a CUDA/cuDNN library that does not match) must not end the job: any
    failure on CUDA moves to the CPU, once, and the photo is done there."""

    def __init__(self, model_path, providers=None):
        import onnxruntime as ort

        self.model_path = model_path
        self.ort = ort
        self.providers = providers or execution_providers(ort.get_available_providers())
        try:
            self._open(self.providers)
        except Exception:
            if self.providers == ["CPUExecutionProvider"]:
                raise
            self._open(["CPUExecutionProvider"])

    def _open(self, providers):
        so = self.ort.SessionOptions()
        so.log_severity_level = 3
        self.session = self.ort.InferenceSession(self.model_path, so, providers=providers)
        self.providers = list(providers)
        self.name = self.session.get_inputs()[0].name

    def __call__(self, rgb):
        """(SIZE, SIZE, 3) uint8 upright RGB → (SIZE, SIZE) float32 0-1 (the subject)."""
        import numpy as np

        x = rgb.astype(np.float32)
        x = x / max(float(x.max()), 1e-6)
        x = ((x - np.array([0.485, 0.456, 0.406], dtype=np.float32)) / 1.0).transpose(2, 0, 1)[None]
        try:
            pred = self.session.run(None, {self.name: x})[0][0, 0]
        except Exception:
            if self.providers == ["CPUExecutionProvider"]:
                raise
            self._open(["CPUExecutionProvider"])
            pred = self.session.run(None, {self.name: x})[0][0, 0]
        lo, hi = float(pred.min()), float(pred.max())
        return ((pred - lo) / (hi - lo)).astype(np.float32) if hi - lo > 1e-6 else np.zeros_like(pred, dtype=np.float32)


# ── the job ──────────────────────────────────────────────────────────────────

def _decode(ffmpeg, path, w, h, holder, cancelled):
    """The photo as stored, scaled to w x h → (h, w, 3) uint8 RGB (None when cancelled)."""
    import numpy as np

    cmd = [ffmpeg, "-v", "error", "-noautorotate", "-i", path, "-frames:v", "1", "-vf", f"scale={w}:{h}:flags=area",
           "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
    proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    holder.proc = proc
    buf = proc.stdout.read()
    err = proc.stderr.read().decode("utf-8", "replace")
    proc.wait()
    if cancelled.is_set():
        return None
    if len(buf) != w * h * 3:
        raise RuntimeError((err.strip().splitlines() or ["Ma stajtx naqra l-ritratt."])[-1])
    return np.frombuffer(buf, dtype=np.uint8).reshape(h, w, 3)


def _encode(ffmpeg, rgba, output, holder, cancelled):
    """Write (h, w, 4) uint8 to `output` as a PNG, through <output>.part.png."""
    h, w = rgba.shape[:2]
    tmp = output + ".part.png"
    cmd = [ffmpeg, "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{w}x{h}", "-i", "-",
           "-frames:v", "1", "-compression_level", "6", tmp]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    holder.proc = proc
    try:
        proc.stdin.write(rgba.tobytes())
        proc.stdin.close()
    except BrokenPipeError:
        pass
    err = proc.stderr.read().decode("utf-8", "replace")
    rc = proc.wait()
    if cancelled.is_set():
        if os.path.exists(tmp):
            os.remove(tmp)
        return False
    if rc != 0:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise RuntimeError((err.strip().splitlines() or ["ffmpeg ma setax jikteb il-PNG."])[-1])
    os.replace(tmp, output)
    return True


def _mask_cached(cache_dir, key):
    import numpy as np

    p = os.path.join(cache_dir, key + ".mask")
    try:
        if os.path.getsize(p) == SIZE * SIZE:
            os.utime(p, None)
            return np.fromfile(p, dtype=np.uint8).reshape(SIZE, SIZE).astype(np.float32) / 255.0
    except OSError:
        pass
    return None


def _mask_store(cache_dir, key, mask):
    import numpy as np

    os.makedirs(cache_dir, exist_ok=True)
    p = os.path.join(cache_dir, key + ".mask")
    tmp = p + ".part"
    np.clip(np.rint(mask * 255), 0, 255).astype(np.uint8).tofile(tmp)
    os.replace(tmp, p)


def prune_masks(cache_dir, keep, days=CACHE_DAYS):
    """Drop the kept answers for photos not used for `days` days."""
    import time

    try:
        now = time.time()
        for name in os.listdir(cache_dir):
            p = os.path.join(cache_dir, name)
            if name != keep + ".mask" and name.endswith(".mask") and now - os.path.getmtime(p) > days * 86400:
                os.remove(p)
    except OSError:
        pass


def cut_out(rgb, mask, dust, emit=None, cancelled=None):
    """The cut-out of an upright photo `rgb` (H, W, 3) uint8 given the network's `mask` (SIZE x SIZE float): (H, W, 4) uint8
    and whether the dust pass ran. `dust` is 0-1; 0 keeps the subject only."""
    import numpy as np

    H, W = rgb.shape[:2]
    out = np.empty((H, W, 4), dtype=np.uint8)
    field = None
    th = None
    if dust and dust > 0:
        f = max(1, math.ceil(max(H, W) / ANALYSIS))
        small = block_mean(rgb, f)
        sh, sw = small.shape[:2]
        m_small = sample_rows(mask, sh, sw, 0, sh)
        field = backdrop_field(small, m_small)
        if field is not None:
            # how the backdrop's own pixels scatter around the field (the noise), over the whole photo
            hu, hd = np.zeros(2000, dtype=np.int64), np.zeros(900, dtype=np.int64)
            for r0 in range(0, H, BAND):
                r1 = min(H, r0 + BAND)
                P = rgb[r0:r1].astype(np.float32)
                B = sample_rows(field, H, W, r0, r1)
                bg = sample_rows(mask, H, W, r0, r1) < 0.03
                u, diff = white_share(P, B)
                d = np.sqrt((diff ** 2).sum(axis=2))[bg]
                hd += np.bincount(np.minimum((d / 0.5).astype(np.int64), 899), minlength=900)
                hu += np.bincount(np.clip(((u[bg] + 1.0) / 0.002).astype(np.int64), 0, 1999), minlength=2000)
            u_med, u_sigma = spread_of(hu, 0.002, -1.0)
            d_sigma = spread_of(hd, 0.5)[1]
            th = thresholds(u_med, u_sigma, d_sigma, dust)
    for r0 in range(0, H, BAND):
        if cancelled is not None and cancelled.is_set():
            return None, False
        r1 = min(H, r0 + BAND)
        P = rgb[r0:r1].astype(np.float32)
        m = sample_rows(mask, H, W, r0, r1)
        if field is not None:
            out[r0:r1] = compose(P, sample_rows(field, H, W, r0, r1), m, th)
        else:
            # subject only: un-mixing needs a backdrop, so the edge keeps the photo's own colour
            a = subject_alpha(m)
            o = out[r0:r1]
            o[..., :3] = rgb[r0:r1]
            o[..., 3] = np.rint(a * 255).astype(np.uint8)
            o[o[..., 3] == 0, :3] = 0
        if emit is not None:
            emit({"type": "progress", "value": 40 + int(r1 / H * 50)})
    return out, field is not None


def run_cutout(job_path, find_ffmpeg, segmenter=None, emit=_emit):
    """`segmenter(rgb 1024²) -> mask` may be given (tests); otherwise the model is fetched and loaded."""
    from fireworks import _Current

    try:
        with open(job_path, encoding="utf-8") as f:
            job = json.load(f)
        path, output = job.get("path"), job.get("output")
        if not path or not os.path.isfile(path):
            raise RuntimeError("Il-ritratt ma nstabx.")
        if not output or os.path.abspath(output) == os.path.abspath(path):
            raise RuntimeError("Ma nistax nikteb fuq il-ritratt oriġinali.")
        cache_dir, model_dir = job.get("cacheDir"), job.get("modelDir")
        if not cache_dir or not model_dir:
            raise RuntimeError("Job invalidu.")
        try:
            dust = min(1.0, max(0.0, float(job.get("dust", 0.6))))
            max_side = min(MAX_SIDE, max(0, int(job.get("maxSide") or 0)))
        except (TypeError, ValueError):
            raise RuntimeError("Job invalidu.")

        import numpy as np

        cancelled = threading.Event()
        current = _Current()
        threading.Thread(target=_watch_stdin, args=(current, cancelled), daemon=True).start()
        ffmpeg = find_ffmpeg()

        emit({"type": "status", "message": "Qed naqra r-ritratt…"})
        sw, sh = stored_size(ffmpeg, path)
        o = jpeg_orientation(path)
        ow, oh = (sh, sw) if o >= 5 else (sw, sh)
        if ow * oh > 200_000_000:
            raise RuntimeError("Ir-ritratt huwa kbir wisq.")
        tw, th = target_size(ow, oh, max_side)
        # decode at the stored orientation and size, then turn it upright
        dw, dh = (th, tw) if o >= 5 else (tw, th)
        rgb = _decode(ffmpeg, path, dw, dh, current, cancelled)
        if rgb is None:
            emit({"type": "cancelled"})
            return 0
        rgb = np.ascontiguousarray(orient(rgb, o))
        emit({"type": "progress", "value": 20})

        key = cache_key(path)
        prune_masks(cache_dir, key)
        mask = _mask_cached(cache_dir, key)
        if mask is None:
            if segmenter is None:
                model = fetch_model(model_dir, MODEL_FILE, MODEL_URL, MODEL_SHA256, MODEL_BYTES,
                                    "Qed ninżżel il-mudell tal-ibckgrawnd (179 MB, darba biss)…", emit, cancelled)
                if model is None:
                    emit({"type": "cancelled"})
                    return 0
                emit({"type": "status", "message": "Qed inħoll is-suġġett…"})
                try:
                    segmenter = Isnet(model)
                except ImportError:
                    raise RuntimeError("Aġġorna l-engine (Settings → Components) biex tuża l-Isfond.")
            small = _decode(ffmpeg, path, SIZE, SIZE, current, cancelled)
            if small is None or cancelled.is_set():
                emit({"type": "cancelled"})
                return 0
            mask = segmenter(np.ascontiguousarray(orient(small, o)))
            _mask_store(cache_dir, key, mask)
        emit({"type": "progress", "value": 40})
        emit({"type": "status", "message": "Qed nżomm it-trab…" if dust > 0 else "Qed naqta’…"})

        rgba, used_dust = cut_out(rgb, mask, dust, emit, cancelled)
        if rgba is None or cancelled.is_set():
            emit({"type": "cancelled"})
            return 0
        emit({"type": "status", "message": "Qed nikteb il-PNG…"})
        if not _encode(ffmpeg, rgba, output, current, cancelled):
            emit({"type": "cancelled"})
            return 0
        emit({"type": "progress", "value": 100})
        emit({"type": "done", "path": output, "width": int(rgba.shape[1]), "height": int(rgba.shape[0]), "dust": bool(used_dust)})
        return 0
    except Exception as exc:
        emit({"type": "error", "message": str(exc).splitlines()[0] if str(exc) else type(exc).__name__})
        return 0
    finally:
        try:
            os.remove(job_path)
        except OSError:
            pass
