"""
Speech-recognition backends for the transcription sidecar.

  MlxBackend  macOS Apple Silicon: mlx-whisper (Metal), 4-bit MLX weights
  Ct2Backend  everywhere else (Windows + NVIDIA): faster-whisper / CTranslate2, CUDA float16, CPU int8 fallback

Both expose the same three calls and return the same result shape, so transcribe.py does not care which one runs:

  backend.load(model_path, status=callable)   -> None   (loads weights now; `status` shows a message to the user)
  backend.transcribe(audio, language)         -> {"segments": [{"start","end","text","words":[{"word","start","end","probability"}]}]}
        audio: float32 mono 16 kHz numpy array; language: "mt" / "en" / "it" / ... or "auto" (let Whisper detect)
  backend.unload()                            -> None   (drop the weights)

Selection: `BANDITUR_ASR=mlx|ct2` wins, else mlx on macOS and ct2 elsewhere.
Model path: `BANDITUR_MODEL_PATH`, else `MLX_MODEL_PATH` (older name, still set by the Mac app).
No heavy import happens at module import time (`--capabilities` must stay fast).
"""

import contextlib
import gc
import importlib.util
import os
import sys
import types

import numba_shim

# Whisper model faster-whisper downloads by itself when no model folder is given
# (the Windows counterpart of mlx-community/whisper-large-v3-mlx on the Mac: not the Maltese model).
CT2_FALLBACK_MODEL = "large-v3"
MLX_FALLBACK_MODEL = "mlx-community/whisper-large-v3-mlx"


# ── Selection ─────────────────────────────────────────────────────────────────

def backend_name(platform: str = None, env=None) -> str:
    """"mlx" or "ct2". `BANDITUR_ASR` overrides the platform default."""
    env = os.environ if env is None else env
    forced = (env.get("BANDITUR_ASR") or "").strip().lower()
    if forced in ("mlx", "ct2"):
        return forced
    return "mlx" if (platform or sys.platform) == "darwin" else "ct2"


def model_path_from_env(env=None):
    """The model path the app handed over, or None. BANDITUR_MODEL_PATH first, then MLX_MODEL_PATH."""
    env = os.environ if env is None else env
    for key in ("BANDITUR_MODEL_PATH", "MLX_MODEL_PATH"):
        value = (env.get(key) or "").strip()
        if value:
            return value
    return None


def default_model_path(name: str, project_root: str = None) -> str:
    """Where to look when the app gave no path."""
    if name == "mlx":
        root = project_root or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        local = os.path.join(root, "mlx-maltese-whisper-4bit")
        return local if os.path.exists(local) else MLX_FALLBACK_MODEL
    return CT2_FALLBACK_MODEL


def resolve_model_path(name: str = None, env=None, project_root: str = None) -> str:
    return model_path_from_env(env) or default_model_path(name or backend_name(env=env), project_root)


def make_backend(name: str = None):
    name = name or backend_name()
    return MlxBackend() if name == "mlx" else Ct2Backend()


# ── CUDA libraries on Windows (pip wheels nvidia-cublas-cu12, nvidia-cudnn-cu12, ...) ─────────────────────

# cublas + cudnn are what ctranslate2 needs; the rest are what onnxruntime-gpu's CUDA provider loads.
NVIDIA_WHEEL_DIRS = ("cublas", "cudnn", "cuda_runtime", "cufft", "curand", "nvjitlink", "cuda_nvrtc")


def cuda_dll_candidates(site_dirs=(), meipass=None, exe_dir=None) -> list:
    """Folders that may hold the CUDA DLLs, best first, no duplicates (pure: nothing is touched on disk).

    Each base folder X gives X/nvidia/<wheel>/bin. Bases: site-packages folders, then the frozen bundle
    (`sys._MEIPASS`, which is `<engine>/_internal` for a onedir build), then `_internal` and the folder next to the exe.
    """
    bases = [b for b in site_dirs if b]
    if meipass:
        bases.append(meipass)
        bases.append(os.path.join(meipass, "_internal"))
    if exe_dir:
        bases.append(os.path.join(exe_dir, "_internal"))
        bases.append(exe_dir)
    out, seen = [], set()
    for base in bases:
        for wheel in NVIDIA_WHEEL_DIRS:
            path = os.path.join(base, "nvidia", wheel, "bin")
            if path not in seen:
                seen.add(path)
                out.append(path)
    return out


def _site_dirs() -> list:
    import site
    dirs = []
    try:
        dirs += site.getsitepackages()
    except Exception:
        pass
    try:
        dirs.append(site.getusersitepackages())
    except Exception:
        pass
    dirs += [p for p in sys.path if p and p.replace("\\", "/").rstrip("/").endswith("site-packages")]
    return dirs


_dll_handles = []  # os.add_dll_directory handles stay alive for the life of the process


def register_cuda_dlls(platform: str = None, isdir=os.path.isdir, add_dll_directory=None, environ=None) -> list:
    """Windows only: make the pip-installed CUDA DLLs loadable. Returns the folders that were added.

    `os.add_dll_directory` is what Python's own loader honours; ctranslate2 sometimes loads cublas through
    the plain Windows search path, so the folders also go to the front of PATH. Safe to call twice.
    """
    if (platform or sys.platform) != "win32":
        return []
    environ = os.environ if environ is None else environ
    add = add_dll_directory or getattr(os, "add_dll_directory", None)
    exe_dir = os.path.dirname(os.path.abspath(sys.executable)) if getattr(sys, "frozen", False) else None
    found = [p for p in cuda_dll_candidates(_site_dirs(), getattr(sys, "_MEIPASS", None), exe_dir) if isdir(p)]
    if not found:
        return []
    current = environ.get("PATH", "")
    have = {p.lower() for p in current.split(os.pathsep) if p}
    extra = [p for p in found if p.lower() not in have]
    if extra:
        environ["PATH"] = os.pathsep.join(extra + ([current] if current else []))
    for path in found:
        if add:
            try:
                _dll_handles.append(add(path))
            except OSError:
                pass
    return found


# ── Result shape ──────────────────────────────────────────────────────────────

def _get(obj, key, default=None):
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def normalise_segments(raw_segments) -> dict:
    """faster-whisper `Segment` objects (or dicts) → the dict shape mlx_whisper.transcribe() returns."""
    segments = []
    for seg in raw_segments:
        words = []
        for w in _get(seg, "words") or []:
            prob = _get(w, "probability")
            words.append({
                "word": _get(w, "word", "") or "",
                "start": float(_get(w, "start", 0) or 0),
                "end": float(_get(w, "end", 0) or 0),
                "probability": 0.9 if prob is None else float(prob),
            })
        segments.append({
            "start": float(_get(seg, "start", 0) or 0),
            "end": float(_get(seg, "end", 0) or 0),
            "text": _get(seg, "text", "") or "",
            "words": words,
        })
    return {"segments": segments}


def _whisper_language(language):
    """'auto' / empty → None (detect); anything else is passed through."""
    return None if (not language or language == "auto") else language


# ── Backends ──────────────────────────────────────────────────────────────────

class MlxBackend:
    name = "mlx"
    device = "metal"

    def __init__(self):
        self.model_path = None

    @staticmethod
    def _install_scipy_signal_shim() -> None:
        """Provide the one scipy.signal operation used by mlx-whisper."""
        if "scipy.signal" in sys.modules:
            return

        import numpy as np

        def medfilt(volume, kernel_size=3):
            values = np.asarray(volume)
            if isinstance(kernel_size, int):
                kernel = (kernel_size,) * values.ndim
            else:
                kernel = tuple(kernel_size)
            if len(kernel) != values.ndim or any(k <= 0 or k % 2 == 0 for k in kernel):
                raise ValueError("kernel_size must contain positive odd values")

            pad = tuple((k // 2, k // 2) for k in kernel)
            padded = np.pad(values, pad, mode="constant")
            windows = np.lib.stride_tricks.sliding_window_view(padded, kernel)
            axes = tuple(range(values.ndim, windows.ndim))
            return np.median(windows, axis=axes)

        signal_module = types.ModuleType("scipy.signal")
        signal_module.medfilt = medfilt
        scipy_module = types.ModuleType("scipy")
        scipy_module.__version__ = "1.17.1"
        scipy_module.signal = signal_module
        sys.modules["scipy"] = scipy_module
        sys.modules["scipy.signal"] = signal_module

    def load(self, model_path: str, status=lambda message: None) -> None:
        self._install_scipy_signal_shim()
        numba_shim.install()  # the release engine has no numba / llvmlite (sidecar/numba_shim.py)
        try:
            import mlx_whisper  # noqa: F401
        except ImportError:
            raise RuntimeError(
                "mlx-whisper mhux installat.\n"
                "Agħmel: cd sidecar && pip install mlx-whisper"
            )
        numba_shim.patch_timing()
        self.model_path = model_path

        # BUG-12: importing the module does not load the weights. mlx_whisper's transcribe() lazily loads
        # them on first use via mlx_whisper.load_models.load_model(), which is lru_cache'd internally
        # (keyed by path + dtype). Calling that here, eagerly, populates the cache in this same process,
        # so the later transcribe() call reuses the loaded weights instead of paying the full load latency
        # on the first real file, which is what "preload" is supposed to buy us.
        #
        # Fail soft: if mlx_whisper's internal layout ever changes, don't block the user with an error;
        # the weights load lazily on the first transcribe call instead.
        try:
            from mlx_whisper.load_models import load_model as _eager_load
            with contextlib.redirect_stdout(sys.stderr):
                _eager_load(model_path)
        except Exception as e:
            status(
                f"Tħejjija bikrija tal-model mhix disponibbli ({type(e).__name__}) "
                "— se jintgħabba mal-ewwel video."
            )

    def transcribe(self, audio, language: str) -> dict:
        import mlx_whisper

        # BUG-13: mlx_whisper (and libraries it calls into, like huggingface_hub's download progress on
        # first model fetch) can print straight to stdout, which is the newline-delimited JSON protocol.
        # verbose=False stops mlx_whisper's own printing; redirecting stdout to stderr for the call is a
        # belt-and-suspenders guard against anything else it writes.
        with contextlib.redirect_stdout(sys.stderr):
            return mlx_whisper.transcribe(
                audio,
                path_or_hf_repo=self.model_path,
                word_timestamps=True,
                language=_whisper_language(language),
                verbose=False,
            )

    def unload(self) -> None:
        self.model_path = None
        gc.collect()
        try:
            import mlx.core as mx
            clear = getattr(mx, "clear_cache", None) or getattr(getattr(mx, "metal", None), "clear_cache", None)
            if clear:
                clear()
        except Exception:
            pass


class Ct2Backend:
    """faster-whisper. CUDA float16 first; CPU int8 when CUDA is missing, fails to start, or fails on first use."""
    name = "ct2"

    def __init__(self):
        self.model = None
        self.model_path = None
        self.device = "cpu"
        self.compute_type = "int8"

    def _build(self, device: str, compute_type: str):
        from faster_whisper import WhisperModel
        with contextlib.redirect_stdout(sys.stderr):  # a first-run model download must not print into the protocol
            return WhisperModel(self.model_path, device=device, compute_type=compute_type)

    def _cuda_present(self) -> bool:
        try:
            import ctranslate2
            return ctranslate2.get_cuda_device_count() > 0
        except Exception:
            return False

    def _warm(self) -> None:
        """Run one second of silence through the model. ctranslate2 loads cuBLAS/cuDNN lazily, so a missing DLL
        only shows up here (or on the first real file), and we want it to show up before `ready`."""
        import numpy as np
        segments, _info = self.model.transcribe(np.zeros(16000, dtype=np.float32), language="en", beam_size=1)
        for _ in segments:
            pass

    def load(self, model_path: str, status=lambda message: None) -> None:
        register_cuda_dlls()
        self.model_path = model_path
        if self._cuda_present():
            try:
                self.device, self.compute_type = "cuda", "float16"
                self.model = self._build("cuda", "float16")
                self._warm()
                return
            except Exception as e:
                status(f"CUDA ma ħadmitx ({type(e).__name__}); qed nuża s-CPU (aktar bil-mod).")
                self.model = None
                gc.collect()
        else:
            status("L-ebda GPU NVIDIA ma nstab; qed nuża s-CPU (aktar bil-mod).")
        self._to_cpu()

    def _to_cpu(self) -> None:
        self.device, self.compute_type = "cpu", "int8"
        self.model = self._build("cpu", "int8")

    def _run(self, audio, language):
        kwargs = dict(
            word_timestamps=True,
            language=_whisper_language(language),
            beam_size=5,
            vad_filter=os.environ.get("BANDITUR_VAD", "").strip().lower() in ("1", "true", "yes"),
        )
        with contextlib.redirect_stdout(sys.stderr):
            segments, _info = self.model.transcribe(audio, **kwargs)
            return normalise_segments(segments)  # the generator does the work while it is consumed

    def transcribe(self, audio, language: str) -> dict:
        if self.model is None:
            raise RuntimeError("Il-model mhuwiex mgħobbi.")
        try:
            return self._run(audio, language)
        except RuntimeError:
            # A CUDA library that could not be loaded at the first real use: carry on on the CPU once.
            if self.device != "cuda":
                raise
            self.model = None
            gc.collect()
            self._to_cpu()
            return self._run(audio, language)

    def unload(self) -> None:
        self.model = None
        gc.collect()


# ── --capabilities ────────────────────────────────────────────────────────────

def _importable(name: str) -> bool:
    try:
        __import__(name)
        return True
    except Exception:
        return False


def _import_error(name: str) -> str:
    """Why `name` cannot be imported ('' when it can): shown on the screens that are greyed out, so a missing
    Visual C++ runtime or a broken DLL is visible instead of a bare "not available"."""
    try:
        __import__(name)
        return ""
    except Exception as exc:
        return f"{type(exc).__name__}: {exc}".replace("\n", " ")[:300]


def capabilities(platform: str = None, env=None) -> dict:
    """{"asr","device","awdjo","matte"}: what this engine can do on this machine. No model is loaded."""
    platform = platform or sys.platform
    asr = backend_name(platform, env)
    register_cuda_dlls(platform)
    if asr == "mlx":
        device = "metal" if platform == "darwin" else "cpu"
    else:
        device = "cpu"
        try:
            import ctranslate2
            if ctranslate2.get_cuda_device_count() > 0:
                device = "cuda"
        except Exception:
            pass
    ort = _importable("onnxruntime")
    if platform == "darwin":
        awdjo = importlib.util.find_spec("mlx") is not None
    else:
        # Awdjo on Windows is the ONNX port (sidecar/reuse_onnx/); false until that module exists.
        awdjo = ort and _importable("reuse_onnx")
    return {"asr": asr, "device": device, "awdjo": bool(awdjo), "matte": bool(ort),
            "onnx_error": "" if ort else _import_error("onnxruntime")}
