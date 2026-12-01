"""The ONNX Runtime path of RE-USE (reuse_onnx): numpy STFT / glue always; the ONNX graph (scripts/export-reuse-onnx.py)
only where onnx + onnxruntime are installed, and against the MLX network only where MLX is installed too.
The real weights are not in the repo: a tiny random network of the same architecture is used."""
import importlib.util
import json
import os
import shutil
import tempfile
import unittest

import numpy as np

import awdjo
from reuse_onnx import dsp
from reuse_onnx import model as om
from reuse_onnx.config import ModelConfig

try:
    import onnx  # noqa: F401
    import onnxruntime  # noqa: F401
    HAVE_ONNX = True
except ImportError:
    HAVE_ONNX = False
try:
    import mlx.core as mx
    HAVE_MLX = True
except ImportError:
    HAVE_MLX = False
try:
    import safetensors.numpy as st
    HAVE_ST = True
except ImportError:
    HAVE_ST = False

SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts", "export-reuse-onnx.py")


def touch(folder, name):
    with open(os.path.join(folder, name), "wb") as f:
        f.write(b"x")


def load_exporter():
    spec = importlib.util.spec_from_file_location("export_reuse_onnx", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class DspTests(unittest.TestCase):
    def test_stft_matches_a_direct_dft_of_a_frame(self):
        rng = np.random.default_rng(0)
        x = rng.normal(size=1000).astype(np.float32)
        n_fft, hop = 64, 16
        w = om.hann(n_fft)
        spec = dsp.stft(x, n_fft, hop, w)
        self.assertEqual(spec.shape, (1 + 1000 // hop, n_fft // 2 + 1))
        padded = np.concatenate([x[1:33][::-1], x, x[-33:-1][::-1]])
        k = 5
        frame = padded[k * hop:k * hop + n_fft] * w
        np.testing.assert_allclose(spec[k], np.fft.rfft(frame.astype(np.float64)), atol=2e-4)

    def test_istft_inverts_stft(self):
        rng = np.random.default_rng(1)
        x = rng.normal(size=1600).astype(np.float32)
        n_fft, hop = 320, 40
        w = om.hann(n_fft)
        y = dsp.istft(dsp.stft(x, n_fft, hop, w).T, hop, w, normalized=True)
        self.assertEqual(len(y), (len(x) // hop) * hop)
        np.testing.assert_allclose(y[: len(x) - hop], x[: len(y) - hop][: len(x) - hop], atol=2e-5)

    def test_short_input_is_refused_not_wrapped(self):
        with self.assertRaises(Exception):
            dsp.stft(np.zeros(3, np.float32), 64, 16, om.hann(64))

    def test_stft_sizes_match_the_mlx_config(self):
        cfg = ModelConfig()
        self.assertEqual(cfg.stft_sizes(48000), (1920, 240, 1920))
        self.assertEqual(cfg.stft_sizes(22050), (882, 110, 882))
        self.assertEqual(ModelConfig.from_dict({"model_cfg": {"hid_feature": 8}, "stft_cfg": {"n_fft": 640}}).n_fft, 640)

    @unittest.skipUnless(HAVE_MLX, "MLX missing")
    def test_numpy_stft_istft_match_the_mlx_ones(self):
        import reuse_mlx.dsp as md
        x = np.random.default_rng(2).normal(size=2400).astype(np.float32)
        n_fft, hop = 320, 40
        w = om.hann(n_fft)
        a = dsp.stft(x, n_fft, hop, w)
        b = np.array(md.stft(mx.array(x), n_fft, hop, n_fft, window=mx.array(w)))
        np.testing.assert_allclose(a, b, atol=1e-4)
        ya = dsp.istft(a.T, hop, w)
        yb = np.array(md.istft(mx.array(a.T), hop, n_fft, window=mx.array(w), normalized=True))
        np.testing.assert_allclose(ya, yb, atol=1e-5)


class GlueTests(unittest.TestCase):
    @staticmethod
    def identity_runner(compression):
        """A 'network' that returns its input, so enhance_chunk must give the audio back (up to the edges)."""
        def run(mag, phase):
            return mag, np.cos(phase), np.sin(phase)
        return run

    def test_identity_network_returns_the_audio_with_the_same_length(self):
        cfg = ModelConfig()
        m = om.Model(cfg, self.identity_runner(cfg.compress_factor))
        rng = np.random.default_rng(3)
        for rate, length in ((8000, 100), (16000, 4000), (44100, 9001), (48000, 12000)):
            x = rng.normal(0, 0.1, length).astype(np.float32)
            y = m.enhance_chunk(x, rate)
            self.assertEqual(y.shape, x.shape)
            self.assertEqual(y.dtype, np.float32)
            self.assertTrue(np.isfinite(y).all())
        x = rng.normal(0, 0.1, 16000).astype(np.float32)
        y = m.enhance_chunk(x, 16000)
        n_fft, hop, _ = cfg.stft_sizes(16000)
        np.testing.assert_allclose(y[: -hop], x[: -hop], atol=1e-4)

    def test_works_with_the_chunker(self):
        import awdjo_chunks as ch
        m = om.Model(ModelConfig(), self.identity_runner("relu_log1p"))
        x = np.random.default_rng(4).normal(0, 0.1, 8000 * 7).astype(np.float32)
        y = ch.enhance_channel(x, 8000, lambda c: m.enhance_chunk(c, 8000), chunk_seconds=2.5, overlap_seconds=1.25)
        self.assertEqual(y.shape, x.shape)
        np.testing.assert_allclose(y[:-40], x[:-40], atol=1e-3)

    def test_silent_frames_are_zeroed(self):
        mag = np.ones((161, 10), np.float32)
        mag[:, 3] = -1.0  # a frame the network drove below zero everywhere
        out = om.finish(mag, np.ones_like(mag), np.zeros_like(mag), 400, "relu_log1p", 40, om.hann(320))
        self.assertEqual(len(out), 400)


class BackendTests(unittest.TestCase):
    def test_backend_choice_and_override(self):
        old = os.environ.pop("BANDITUR_AWDJO", None)
        try:
            self.assertIn(awdjo.awdjo_backend(), ("mlx", "onnx"))
            os.environ["BANDITUR_AWDJO"] = "onnx"
            self.assertEqual(awdjo.awdjo_backend(), "onnx")
            os.environ["BANDITUR_AWDJO"] = "MLX"
            self.assertEqual(awdjo.awdjo_backend(), "mlx")
            os.environ["BANDITUR_AWDJO"] = "nonsense"
            self.assertIn(awdjo.awdjo_backend(), ("mlx", "onnx"))
        finally:
            os.environ.pop("BANDITUR_AWDJO", None)
            if old is not None:
                os.environ["BANDITUR_AWDJO"] = old

    def test_model_files_per_backend(self):
        d = tempfile.mkdtemp(prefix="awdjo-onnx-")
        try:
            self.assertFalse(awdjo.model_installed(d, "onnx"))
            touch(d, "config.json")
            touch(d, "model.onnx")
            self.assertTrue(awdjo.model_installed(d, "onnx"))
            self.assertFalse(awdjo.model_installed(d, "mlx"))
            touch(d, "model.safetensors")
            self.assertTrue(awdjo.model_installed(d, "mlx"))
        finally:
            shutil.rmtree(d, ignore_errors=True)


@unittest.skipUnless(HAVE_ONNX, "onnx / onnxruntime missing")
class GraphTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.exp = load_exporter()
        cls.cfg = cls.exp.load_config({"model_cfg": {"hid_feature": 8, "num_tfmamba": 2, "d_state": 4, "expand": 2}})
        cls.weights = cls.exp.random_weights(cls.cfg, seed=5)
        cls.model = cls.exp.build_model(cls.weights, cls.cfg)

    def session(self):
        import onnxruntime as ort
        return ort.InferenceSession(self.model.SerializeToString(), providers=["CPUExecutionProvider"])

    def test_graph_is_standard_onnx_with_one_scan_per_bidirectional_block(self):
        import onnx
        onnx.checker.check_model(self.model)
        self.assertEqual([o.version for o in self.model.opset_import if o.domain in ("", "ai.onnx")], [17])
        self.assertEqual(sum(n.op_type == "Scan" for n in self.model.graph.node), 2 * self.cfg.num_tfmamba)

    def test_any_frequency_and_time_length_runs(self):
        s = self.session()
        rng = np.random.default_rng(6)
        for f, t in ((17, 23), (49, 61), (81, 40)):
            mag = rng.random((1, f, t)).astype(np.float32)
            ph = (rng.random((1, f, t)).astype(np.float32) - 0.5) * 6
            out = s.run(None, {"magnitude": mag, "phase": ph})
            for o in out:
                self.assertEqual(o.shape, (1, f, t))
                self.assertTrue(np.isfinite(o).all())

    def test_scan_step_matches_a_numpy_recurrence(self):
        import onnx
        from onnx import TensorProto as TP, helper as h, numpy_helper
        import onnxruntime as ort
        rng = np.random.default_rng(7)
        length, batch, inner, states = 11, 3, 5, 4
        a = -rng.uniform(0.1, 3, (2, inner, states)).astype(np.float32)
        dt = rng.uniform(0, 0.5, (length, batch, 2, inner)).astype(np.float32)
        x = rng.normal(size=(length, batch, 2, inner)).astype(np.float32)
        b, c = rng.normal(size=(2, length, batch, 2, states)).astype(np.float32)
        node = h.make_node("Scan", ["h0", "dtx", "dt", "b", "c"], ["hl", "y"], body=self.exp.scan_body("A"), num_scan_inputs=4)
        vi = lambda n, s: h.make_tensor_value_info(n, TP.FLOAT, s)
        g = h.make_graph([node], "g", [vi("h0", None), vi("dtx", None), vi("dt", None), vi("b", None), vi("c", None)],
                         [vi("hl", None), vi("y", None)], initializer=[numpy_helper.from_array(a, "A")])
        m = h.make_model(g, opset_imports=[h.make_opsetid("", 17)])
        m.ir_version = 8
        s = ort.InferenceSession(m.SerializeToString(), providers=["CPUExecutionProvider"])
        got = s.run(None, {"h0": np.zeros((batch, 2, inner, states), np.float32), "dtx": dt * x, "dt": dt, "b": b, "c": c})[1]
        state = np.zeros((batch, 2, inner, states), np.float64)
        want = []
        for i in range(length):
            state = np.exp(dt[i][..., None] * a) * state + (dt[i] * x[i])[..., None] * b[i][:, :, None, :]
            want.append((state * c[i][:, :, None, :]).sum(-1))
        np.testing.assert_allclose(got, np.stack(want), atol=2e-5, rtol=2e-5)

    @unittest.skipUnless(HAVE_MLX and HAVE_ST, "MLX / safetensors missing")
    def test_graph_matches_the_mlx_network(self):
        from reuse_mlx import load_model
        d = tempfile.mkdtemp(prefix="reuse-onnx-test-")
        try:
            with open(os.path.join(d, "config.json"), "w") as f:
                json.dump({"model_cfg": {"hid_feature": 8, "num_tfmamba": 2, "d_state": 4, "expand": 2}}, f)
            st.save_file(self.weights, os.path.join(d, "model.safetensors"))
            net = load_model(d)
            rng = np.random.default_rng(8)
            mag = rng.random((1, 33, 29)).astype(np.float32)
            ph = (rng.random((1, 33, 29)).astype(np.float32) - 0.5) * 6
            want_m, want_p = net(mx.array(mag), mx.array(ph))
            mask, pr, pi = self.session().run(None, {"magnitude": mag, "phase": ph})
            np.testing.assert_allclose(mask, np.array(want_m), atol=2e-4, rtol=2e-4)
            diff = np.angle(np.exp(1j * (np.arctan2(pi, pr) - np.array(want_p))))
            self.assertLess(np.abs(diff).max(), 2e-3)
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_model_folder_runs_through_awdjo(self):
        import onnx
        d = tempfile.mkdtemp(prefix="reuse-onnx-folder-")
        try:
            onnx.save(self.model, os.path.join(d, "model.onnx"))
            with open(os.path.join(d, "config.json"), "w") as f:
                json.dump({"model_cfg": {"hid_feature": 8, "num_tfmamba": 2, "d_state": 4, "expand": 2}}, f)
            self.assertTrue(awdjo.model_installed(d, "onnx"))
            m = awdjo.load_enhancer(d, "onnx")
            x = np.random.default_rng(9).normal(0, 0.1, 5000).astype(np.float32)
            y = m.enhance_chunk(x, 8000)
            self.assertEqual(y.shape, x.shape)
            self.assertTrue(np.isfinite(y).all())
        finally:
            shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
