# -*- mode: python ; coding: utf-8 -*-
# One spec, two engines. macOS (Apple Silicon): mlx-whisper + MLX Awdjo. Windows 11 x64: faster-whisper /
# CTranslate2 + the CUDA DLLs from the pip wheels (nvidia-cublas-cu12, nvidia-cudnn-cu12, ...) + onnxruntime-gpu.
# Both are --onedir (never --onefile: it unpacks to a temp folder, and MLX cannot start Metal from there).
# The Windows bundle is made on Windows with sidecar/requirements-windows.txt: `py -3.13 -m PyInstaller transcribe-bundle.spec`.
import glob
import importlib.util
import os
import sys

from PyInstaller.utils.hooks import collect_all

WINDOWS = sys.platform == 'win32'

datas = []
binaries = []
hiddenimports = []

# The one built-in Murtali LUT (sidecar/lut.py finds it next to the modules, i.e. in the bundle's data root).
datas += [('sidecar/murtali.cube', '.')]

# The Awdjo output containers and sound codecs, shared with the interface and the native check (sidecar/awdjo.py loads it).
datas += [('sidecar/awdjo-formats.json', '.')]


def add_all(package):
    global datas, binaries, hiddenimports
    ret = collect_all(package)
    datas += ret[0]; binaries += ret[1]; hiddenimports += ret[2]


def add_onnxruntime():
    """onnxruntime for the matte network (and, on Windows, Awdjo): the session API only. `collect_all` would also compile its
    transformers / tools / quantization sub-packages into the executable, which drags in sympy, mpmath, pygments and more
    (about 10 MB of the engine) and ship their data files; nothing in the engine imports them."""
    global datas, binaries, hiddenimports
    unused = ('onnxruntime.transformers', 'onnxruntime.tools', 'onnxruntime.quantization')
    ret = collect_all('onnxruntime', filter_submodules=lambda name: not name.startswith(unused),
                      exclude_datas=['transformers/**', 'tools/**', 'quantization/**',
                                     'datasets/**'])
    datas += ret[0]; binaries += ret[1]; hiddenimports += ret[2]


def nvidia_dlls():
    """(file, 'nvidia/<wheel>/bin') for every DLL of the pip-installed CUDA wheels. They go in as plain data, not as
    binaries: PyInstaller would otherwise scan every DLL for dependencies and may move them next to the exe, but
    sidecar/asr_backend.py looks for them under nvidia/<wheel>/bin (os.add_dll_directory)."""
    found = []
    for wheel in ('cublas', 'cudnn', 'cuda_runtime', 'cufft', 'curand', 'nvjitlink', 'cuda_nvrtc'):
        try:
            spec = importlib.util.find_spec('nvidia.' + wheel)
        except (ImportError, ValueError):
            spec = None
        for root in (spec.submodule_search_locations or []) if spec else []:
            for dll in glob.glob(os.path.join(root, 'bin', '*.dll')):
                found.append((dll, 'nvidia/%s/bin' % wheel))
    return found


if WINDOWS:
    add_all('faster_whisper')        # assets/silero_vad_v6.onnx (the optional VAD)
    add_all('ctranslate2')           # ctranslate2.dll, libiomp5md.dll, the extension
    add_all('onnxruntime')           # onnxruntime_providers_cuda.dll, ..._shared.dll (onnxruntime-gpu); unchanged until Windows is run on hardware
    add_all('av')                    # faster_whisper.audio imports it at module level
    add_all('tokenizers')            # faster-whisper builds its tokenizer from tokenizer.json (the Mac engine drops it)
    add_all('huggingface_hub')       # resolves a model name ("large-v3") to a download when no folder is given
    add_all('imageio_ffmpeg')
    datas += nvidia_dlls()
    # Awdjo through ONNX (sidecar/reuse_onnx/, agent D): only when that package exists; its licence texts travel with it.
    if os.path.isdir('sidecar/reuse_onnx'):
        hiddenimports += ['reuse_onnx', 'reuse_onnx.config', 'reuse_onnx.dsp', 'reuse_onnx.model']
        # reuse_onnx is derived from the vendored reuse_mlx (mlx-audio, MIT; NVIDIA weights): its headers point at these texts.
        datas += [('sidecar/reuse_mlx/LICENSE-mlx-audio.txt', 'reuse_mlx'), ('sidecar/reuse_mlx/NOTICE-NVIDIA.txt', 'reuse_mlx')]
else:
    add_all('mlx_whisper')
    hiddenimports = [name for name in hiddenimports if name != 'mlx_whisper.torch_whisper']
    add_all('mlx')
    add_onnxruntime()
    add_all('imageio_ffmpeg')
    # Awdjo (NVIDIA RE-USE on MLX): vendored in sidecar/reuse_mlx, needs only mlx + numpy. Its licence texts travel with the engine.
    datas += [('sidecar/reuse_mlx/LICENSE-mlx-audio.txt', 'reuse_mlx'), ('sidecar/reuse_mlx/NOTICE-NVIDIA.txt', 'reuse_mlx')]

# What stays out of both engines (the Mac build script fails if any is present). `tokenizers` is out on the Mac
# only: mlx-whisper does not need it, faster-whisper does.
excludes = [
    'hf_xet',
    'scipy',
    'torch',
    'mlx_whisper.torch_whisper',
    'transformers',
    'torchaudio',
    'nltk',
    'ctc_forced_aligner',
    'pyannote',
    'numba',     # mlx-whisper's word alignment: sidecar/numba_shim.py stands in (llvmlite alone is 129 MB unpacked)
    'llvmlite',
]
if WINDOWS:
    excludes += ['mlx', 'mlx_whisper']
else:
    excludes += ['tokenizers']

engine_modules = ['subtitle_render', 'maltese', 'peaks', 'fireworks', 'fireworks_render', 'lut', 'matte', 'cutout', 'asr_backend',
                  'awdjo', 'awdjo_chunks', 'footage', 'ytdlp_run', 'numba_shim']
# yt-dlp itself is not bundled: the app downloads it as a plain-Python file (ytdlp_run.py) that imports these standard-library
# modules, which PyInstaller cannot see from here.
engine_modules += ['http.cookiejar', 'http.cookies', 'http.server', 'html.parser', 'xml.etree.ElementTree', 'xml.dom.minidom',
                   'sqlite3', 'ctypes', 'ssl', 'secrets', 'hmac', 'mimetypes', 'netrc', 'optparse', 'getpass', 'shlex',
                   'email.utils', 'email.message', 'urllib.request', 'urllib.parse', 'urllib.error', 'socketserver', 'sched',
                   'zlib', 'gzip', 'bz2', 'lzma', 'zipfile', 'zipimport', 'unicodedata', 'calendar', 'locale', 'platform',
                   'uuid', 'tempfile', 'queue', 'struct', 'codecs', 'encodings.idna', 'base64', 'binascii', 'difflib',
                   'fractions', 'gettext', 'importlib.resources', 'importlib.metadata', 'json', 'random', 'subprocess',
                   'threading', 'traceback', 'xml.sax', 'http.client', 'inspect', 'concurrent.futures']
if not WINDOWS:
    engine_modules += ['reuse_mlx', 'reuse_mlx.model', 'reuse_mlx.config', 'reuse_mlx.mamba', 'reuse_mlx.network', 'reuse_mlx.dsp']


a = Analysis(
    ['sidecar/transcribe.py'],
    pathex=['sidecar'],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports + engine_modules,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='transcribe-bundle',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=not WINDOWS,  # UPX corrupts CUDA / onnxruntime DLLs
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=not WINDOWS,
    upx_exclude=[],
    name='transcribe-bundle',
)

# PyInstaller may assemble these identical modules in a different order between builds.
# Normalize after COLLECT, before the finished engine is hashed or packaged.
import runpy
runpy.run_path('scripts/normalize-engine-zip.py')['normalize'](
    os.path.join(DISTPATH, 'transcribe-bundle', '_internal', 'base_library.zip')
)
