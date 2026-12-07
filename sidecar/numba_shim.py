"""mlx-whisper needs `numba` for one thing: the word-timing alignment (`mlx_whisper.timing.dtw_cpu`, a dynamic-time-warping
loop). numba pulls in llvmlite (129 MB unpacked, 40 MB of the Mac engine download), so the release engine leaves both out and
this module stands in: a `numba` module whose `jit` returns the function unchanged, and a `dtw_cpu` that does the same loop over
anti-diagonals with numpy. It makes the same float32 comparisons in the same order, so the alignment path (and with it every
word time) is identical to numba's; test_numba_shim.py checks that against the reference loop and, where numba is installed,
against numba itself. A dev venv that has numba keeps using it: `install()` does nothing then."""
import importlib.util
import sys
import types

import numpy as np


def dtw_cpu(x, backtrace):
    """mlx_whisper.timing.dtw_cpu without numba. `x` is (tokens, frames); returns what `backtrace(trace)` returns."""
    n, m = x.shape
    cost = np.full((n + 1, m + 1), np.inf, dtype=np.float32)
    trace = np.full((n + 1, m + 1), -1, dtype=np.float32)
    cost[0, 0] = 0
    for k in range(2, n + m + 1):  # cells with i + j == k depend only on the two diagonals before them
        i = np.arange(max(1, k - m), min(n, k - 1) + 1)
        j = k - i
        c0, c1, c2 = cost[i - 1, j - 1], cost[i - 1, j], cost[i, j - 1]
        diagonal = (c0 < c1) & (c0 < c2)
        up = ~diagonal & (c1 < c0) & (c1 < c2)
        cost[i, j] = x[i - 1, j - 1] + np.where(diagonal, c0, np.where(up, c1, c2))
        trace[i, j] = np.where(diagonal, 0, np.where(up, 1, 2))
    return backtrace(trace)


def install():
    """Put a stand-in `numba` in place when the real one is not installed. True when it did."""
    if "numba" in sys.modules:
        return False
    try:
        if importlib.util.find_spec("numba") is not None:
            return False
    except (ImportError, ValueError):
        pass
    stub = types.ModuleType("numba")

    def jit(*args, **kwargs):
        if len(args) == 1 and callable(args[0]) and not kwargs:
            return args[0]
        return lambda fn: fn

    stub.jit = jit
    stub.njit = jit
    stub.__version__ = "0.0-banditur-shim"
    sys.modules["numba"] = stub
    return True


def patch_timing():
    """After `import mlx_whisper`: swap the alignment loop when `numba` is the stand-in. True when it did."""
    if getattr(sys.modules.get("numba"), "__version__", "") != "0.0-banditur-shim":
        return False
    try:
        from mlx_whisper import timing
    except ImportError:
        return False
    timing.dtw_cpu = lambda x: dtw_cpu(x, timing.backtrace)
    return True
