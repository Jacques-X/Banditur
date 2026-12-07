"""The numba stand-in: the same alignment path as mlx-whisper's own loop, with and without numba, and the stub's behaviour."""
import importlib.util
import sys
import types
import unittest

import numpy as np

import numba_shim


def reference_dtw(x):
    """mlx_whisper.timing.dtw_cpu as written upstream (a plain triple-branch loop), returning the trace and cost."""
    n, m = x.shape
    cost = np.ones((n + 1, m + 1), dtype=np.float32) * np.inf
    trace = -np.ones((n + 1, m + 1), dtype=np.float32)
    cost[0, 0] = 0
    for j in range(1, m + 1):
        for i in range(1, n + 1):
            c0, c1, c2 = cost[i - 1, j - 1], cost[i - 1, j], cost[i, j - 1]
            if c0 < c1 and c0 < c2:
                c, t = c0, 0
            elif c1 < c0 and c1 < c2:
                c, t = c1, 1
            else:
                c, t = c2, 2
            cost[i, j] = x[i - 1, j - 1] + c
            trace[i, j] = t
    return trace


def backtrace(trace):
    """mlx_whisper.timing.backtrace, plain Python."""
    i, j = trace.shape[0] - 1, trace.shape[1] - 1
    trace[0, :] = 2
    trace[:, 0] = 1
    result = []
    while i > 0 or j > 0:
        result.append((i - 1, j - 1))
        if trace[i, j] == 0:
            i -= 1
            j -= 1
        elif trace[i, j] == 1:
            i -= 1
        elif trace[i, j] == 2:
            j -= 1
        else:
            raise ValueError("Unexpected trace[i, j]")
    return np.array(result)[::-1, :].T


def samples():
    rng = np.random.default_rng(7)
    for n, m in [(1, 1), (1, 9), (9, 1), (2, 2), (5, 5), (12, 80), (40, 300), (3, 600)]:
        yield rng.random((n, m)).astype(np.float32)
        yield rng.integers(0, 3, (n, m)).astype(np.float32)  # lots of exact ties
        yield np.zeros((n, m), np.float32)
        yield (rng.random((n, m)) * 1e-3).astype(np.float64)


class DtwTests(unittest.TestCase):
    def test_same_path_as_the_reference_loop(self):
        for x in samples():
            expected = backtrace(reference_dtw(x))
            np.testing.assert_array_equal(numba_shim.dtw_cpu(x.copy(), backtrace), expected, err_msg=str(x.shape))

    @unittest.skipUnless(importlib.util.find_spec("numba") and importlib.util.find_spec("mlx_whisper"), "numba / mlx-whisper not installed")
    def test_same_path_as_numba(self):
        from mlx_whisper import timing
        if getattr(timing.numba, "__version__", "").startswith("0.0-banditur"):
            self.skipTest("the stand-in is installed")
        for x in samples():
            np.testing.assert_array_equal(numba_shim.dtw_cpu(x.copy(), timing.backtrace), timing.dtw_cpu(x.copy()), err_msg=str(x.shape))


class StubTests(unittest.TestCase):
    def setUp(self):
        self._saved = sys.modules.pop("numba", None)

    def tearDown(self):
        sys.modules.pop("numba", None)
        if self._saved is not None:
            sys.modules["numba"] = self._saved

    def test_install_does_nothing_when_numba_is_there(self):
        sys.modules["numba"] = types.ModuleType("numba")
        self.assertFalse(numba_shim.install())

    def test_jit_returns_the_function_in_every_spelling(self):
        orig = importlib.util.find_spec
        importlib.util.find_spec = lambda name, *a: None if name == "numba" else orig(name, *a)
        try:
            self.assertTrue(numba_shim.install())
        finally:
            importlib.util.find_spec = orig
        import numba

        def f(x):
            return x + 1

        self.assertIs(numba.jit(f), f)
        self.assertIs(numba.jit(nopython=True)(f), f)
        self.assertIs(numba.jit(nopython=True, parallel=True)(f), f)
        self.assertIs(numba.njit(f), f)

    def test_patch_timing_only_touches_the_stand_in(self):
        sys.modules["numba"] = types.ModuleType("numba")  # a real one: leave mlx-whisper alone
        self.assertFalse(numba_shim.patch_timing())


if __name__ == "__main__":
    unittest.main()
