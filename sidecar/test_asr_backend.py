"""ASR backends: selection, result shape, CUDA DLL folders, --capabilities, the Ct2 fallback chain, and the
MLX 4-bit de-quantiser used by scripts/convert-model-ct2.py. No GPU, no model, no MLX needed."""
import dataclasses
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import types
import unittest
import wave

import numpy as np

import asr_backend
import matte
import transcribe

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPTS = os.path.join(os.path.dirname(HERE), "scripts")


def load_script(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), os.path.join(SCRIPTS, name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@dataclasses.dataclass
class FWord:
    start: float
    end: float
    word: str
    probability: float


@dataclasses.dataclass
class FSegment:
    start: float
    end: float
    text: str
    words: list


class SelectionTests(unittest.TestCase):
    def test_platform_default(self):
        self.assertEqual(asr_backend.backend_name("darwin", {}), "mlx")
        self.assertEqual(asr_backend.backend_name("win32", {}), "ct2")
        self.assertEqual(asr_backend.backend_name("linux", {}), "ct2")

    def test_env_override(self):
        self.assertEqual(asr_backend.backend_name("win32", {"BANDITUR_ASR": "mlx"}), "mlx")
        self.assertEqual(asr_backend.backend_name("darwin", {"BANDITUR_ASR": "CT2"}), "ct2")
        self.assertEqual(asr_backend.backend_name("darwin", {"BANDITUR_ASR": "nonsense"}), "mlx")

    def test_model_path_env_order(self):
        self.assertEqual(asr_backend.model_path_from_env({"BANDITUR_MODEL_PATH": "a", "MLX_MODEL_PATH": "b"}), "a")
        self.assertEqual(asr_backend.model_path_from_env({"MLX_MODEL_PATH": "b"}), "b")
        self.assertEqual(asr_backend.model_path_from_env({"BANDITUR_MODEL_PATH": "  ", "MLX_MODEL_PATH": "b"}), "b")
        self.assertIsNone(asr_backend.model_path_from_env({}))

    def test_default_model(self):
        self.assertEqual(asr_backend.default_model_path("ct2"), "large-v3")
        with tempfile.TemporaryDirectory() as root:
            self.assertEqual(asr_backend.default_model_path("mlx", root), "mlx-community/whisper-large-v3-mlx")
            os.mkdir(os.path.join(root, "mlx-maltese-whisper-4bit"))
            self.assertTrue(asr_backend.default_model_path("mlx", root).endswith("mlx-maltese-whisper-4bit"))
        self.assertEqual(asr_backend.resolve_model_path("ct2", {"BANDITUR_MODEL_PATH": "D:/m"}), "D:/m")

    def test_make_backend(self):
        self.assertIsInstance(asr_backend.make_backend("mlx"), asr_backend.MlxBackend)
        self.assertIsInstance(asr_backend.make_backend("ct2"), asr_backend.Ct2Backend)

    def test_language(self):
        self.assertIsNone(asr_backend._whisper_language("auto"))
        self.assertIsNone(asr_backend._whisper_language(""))
        for code in ("mt", "en", "it"):
            self.assertEqual(asr_backend._whisper_language(code), code)


class ResultShapeTests(unittest.TestCase):
    def test_objects_and_dicts_become_the_mlx_shape(self):
        raw = [
            FSegment(0.0, 1.5, " Bonġu", [FWord(0.0, 0.5, " Bon", 0.91234), FWord(0.5, 1.5, "ġu", 0.5)]),
            {"start": 2, "end": 3, "text": "x", "words": [{"word": "x", "start": 2, "end": 3, "probability": None}]},
            FSegment(4.0, 5.0, "", None),
        ]
        out = asr_backend.normalise_segments(raw)
        self.assertEqual(list(out), ["segments"])
        seg = out["segments"][0]
        self.assertEqual(set(seg), {"start", "end", "text", "words"})
        self.assertEqual(seg["words"][0], {"word": " Bon", "start": 0.0, "end": 0.5, "probability": 0.91234})
        self.assertEqual(out["segments"][1]["words"][0]["probability"], 0.9)
        self.assertEqual(out["segments"][2]["words"], [])

    def test_pipeline_flattens_it_like_before(self):
        class Fake:
            def transcribe(self, audio, language):
                self.seen = (audio.dtype, audio.shape, language)
                return asr_backend.normalise_segments([FSegment(0, 1, "a", [FWord(0.12345, 0.98765, " a", 0.123456)])])

        fd, path = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        try:
            with wave.open(path, "wb") as w:
                w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
                w.writeframes(np.zeros(16000, dtype="<i2").tobytes())
            fake = Fake()
            old, transcribe._backend = transcribe._backend, fake
            os.environ["WHISPER_LANG"] = "auto"
            try:
                words = transcribe.transcribe_audio("model", path)
            finally:
                transcribe._backend = old
                os.environ.pop("WHISPER_LANG", None)
        finally:
            os.unlink(path)
        self.assertEqual(words, [{"word": " a", "start": 0.123, "end": 0.988, "probability": 0.1235}])
        self.assertEqual(fake.seen, (np.dtype("float32"), (16000,), "auto"))


class DllFolderTests(unittest.TestCase):
    def test_candidates(self):
        sep = os.sep
        got = asr_backend.cuda_dll_candidates(["SP"], meipass="MEI", exe_dir="EXE")
        j = lambda *p: sep.join(p)
        self.assertEqual(got[0], j("SP", "nvidia", "cublas", "bin"))
        self.assertEqual(got[1], j("SP", "nvidia", "cudnn", "bin"))
        self.assertIn(j("MEI", "nvidia", "cublas", "bin"), got)
        self.assertIn(j("MEI", "_internal", "nvidia", "cudnn", "bin"), got)
        self.assertIn(j("EXE", "_internal", "nvidia", "cublas", "bin"), got)
        self.assertLess(got.index(j("SP", "nvidia", "cudnn", "bin")), got.index(j("MEI", "nvidia", "cublas", "bin")))
        self.assertEqual(len(got), len(set(got)))
        self.assertEqual(asr_backend.cuda_dll_candidates(["SP", "SP"], None, None), asr_backend.cuda_dll_candidates(["SP"], None, None))
        self.assertEqual(asr_backend.cuda_dll_candidates(), [])

    def test_register_adds_only_existing_folders(self):
        with tempfile.TemporaryDirectory() as root:
            real = os.path.join(root, "nvidia", "cublas", "bin")
            os.makedirs(real)
            added, env = [], {"PATH": "C:\\Windows"}
            saved = asr_backend._site_dirs
            asr_backend._site_dirs = lambda: [root]
            try:
                got = asr_backend.register_cuda_dlls("win32", add_dll_directory=added.append, environ=env)
            finally:
                asr_backend._site_dirs = saved
            self.assertEqual(got, [real])
            self.assertEqual(added, [real])
            self.assertTrue(env["PATH"].startswith(real + os.pathsep))
            self.assertTrue(env["PATH"].endswith("C:\\Windows"))

    def test_register_does_nothing_off_windows(self):
        added = []
        self.assertEqual(asr_backend.register_cuda_dlls("darwin", add_dll_directory=added.append, environ={}), [])
        self.assertEqual(added, [])


class CapabilitiesTests(unittest.TestCase):
    def test_shape(self):
        for platform in ("darwin", "win32", "linux"):
            caps = asr_backend.capabilities(platform, {})
            self.assertEqual(set(caps), {"asr", "device", "awdjo", "matte", "onnx_error"})
            self.assertIn(caps["asr"], ("mlx", "ct2"))
            self.assertIn(caps["device"], ("metal", "cuda", "cpu"))
            self.assertIsInstance(caps["awdjo"], bool)
            self.assertIsInstance(caps["matte"], bool)

    def test_mac_names(self):
        caps = asr_backend.capabilities("darwin", {})
        self.assertEqual((caps["asr"], caps["device"]), ("mlx", "metal"))
        self.assertEqual(caps["awdjo"], importlib.util.find_spec("mlx") is not None)

    def test_windows_awdjo_needs_reuse_onnx(self):
        if importlib.util.find_spec("reuse_onnx") is None:
            self.assertFalse(asr_backend.capabilities("win32", {})["awdjo"])

    def test_cuda_device_is_detected_through_ctranslate2(self):
        fake = types.ModuleType("ctranslate2")
        fake.get_cuda_device_count = lambda: 1
        with patched_modules(ctranslate2=fake):
            self.assertEqual(asr_backend.capabilities("win32", {})["device"], "cuda")
        fake.get_cuda_device_count = lambda: 0
        with patched_modules(ctranslate2=fake):
            self.assertEqual(asr_backend.capabilities("win32", {})["device"], "cpu")
        fake.get_cuda_device_count = lambda: 1 / 0
        with patched_modules(ctranslate2=fake):
            self.assertEqual(asr_backend.capabilities("win32", {})["device"], "cpu")

    def test_the_flag_prints_one_json_line(self):
        res = subprocess.run([sys.executable, os.path.join(HERE, "transcribe.py"), "--capabilities"],
                             capture_output=True, text=True, timeout=120)
        self.assertEqual(res.returncode, 0, res.stderr)
        lines = res.stdout.splitlines()
        self.assertEqual(len(lines), 1)
        self.assertEqual(set(json.loads(lines[0])), {"asr", "device", "awdjo", "matte", "onnx_error"})


class patched_modules:
    def __init__(self, **mods):
        self.mods, self.old = mods, {}

    def __enter__(self):
        for k, v in self.mods.items():
            self.old[k] = sys.modules.get(k)
            sys.modules[k] = v

    def __exit__(self, *exc):
        for k, v in self.old.items():
            if v is None:
                sys.modules.pop(k, None)
            else:
                sys.modules[k] = v


class Ct2BackendTests(unittest.TestCase):
    """faster-whisper and ctranslate2 are replaced by stand-ins; what is checked is the device / fallback logic."""

    def fakes(self, cuda_devices=1, build_fails_on=(), first_run_fails_on=()):
        calls = []
        ct2 = types.ModuleType("ctranslate2")
        ct2.get_cuda_device_count = lambda: cuda_devices

        class Model:
            def __init__(self, path, device="auto", compute_type="default"):
                calls.append(("init", path, device, compute_type))
                if device in build_fails_on:
                    raise RuntimeError("CUDA failed")
                self.device = device
                self.fail_once = device in first_run_fails_on

            def transcribe(self, audio, **kw):
                calls.append(("transcribe", self.device, kw.get("language"), kw.get("word_timestamps")))
                if self.fail_once and len(audio) != 16000:  # the warm-up (1 s) passes, the real file fails
                    raise RuntimeError("Library cublas64_12.dll is not found")
                return iter([FSegment(0, 1, "t", [FWord(0, 1, " t", 0.8)])]), None

        fw = types.ModuleType("faster_whisper")
        fw.WhisperModel = Model
        return calls, patched_modules(ctranslate2=ct2, faster_whisper=fw)

    def test_cuda_float16_first(self):
        calls, ctx = self.fakes()
        with ctx:
            b = asr_backend.Ct2Backend()
            b.load("D:/model")
            out = b.transcribe(np.zeros(32000, dtype=np.float32), "mt")
        self.assertEqual(calls[0], ("init", "D:/model", "cuda", "float16"))
        self.assertEqual((b.device, b.compute_type), ("cuda", "float16"))
        self.assertEqual(out["segments"][0]["words"][0]["word"], " t")
        self.assertEqual(calls[-1], ("transcribe", "cuda", "mt", True))

    def test_auto_language_is_none(self):
        calls, ctx = self.fakes()
        with ctx:
            b = asr_backend.Ct2Backend()
            b.load("m")
            b.transcribe(np.zeros(32000, dtype=np.float32), "auto")
        self.assertIsNone(calls[-1][2])

    def test_no_gpu_means_cpu_int8_and_a_message(self):
        calls, ctx = self.fakes(cuda_devices=0)
        said = []
        with ctx:
            b = asr_backend.Ct2Backend()
            b.load("m", status=said.append)
        self.assertEqual(calls, [("init", "m", "cpu", "int8")])
        self.assertEqual(len(said), 1)

    def test_cuda_init_failure_falls_back(self):
        calls, ctx = self.fakes(build_fails_on=("cuda",))
        said = []
        with ctx:
            b = asr_backend.Ct2Backend()
            b.load("m", status=said.append)
        self.assertEqual([c[:4] for c in calls if c[0] == "init"], [("init", "m", "cuda", "float16"), ("init", "m", "cpu", "int8")])
        self.assertEqual(b.device, "cpu")
        self.assertTrue(said)

    def test_cuda_failure_at_first_real_use_falls_back_once(self):
        calls, ctx = self.fakes(first_run_fails_on=("cuda",))
        with ctx:
            b = asr_backend.Ct2Backend()
            b.load("m")
            self.assertEqual(b.device, "cuda")
            out = b.transcribe(np.zeros(32000, dtype=np.float32), "en")
        self.assertEqual(b.device, "cpu")
        self.assertEqual(len(out["segments"]), 1)

    def test_load_warm_up_catches_a_missing_dll_before_ready(self):
        calls, ctx = self.fakes(first_run_fails_on=("cuda",))
        # a failure on the 1-second warm-up itself
        with ctx:
            sys.modules["faster_whisper"].WhisperModel.transcribe = lambda self, audio, **kw: (_ for _ in ()).throw(RuntimeError("cudnn")) if self.device == "cuda" else (iter([]), None)
            b = asr_backend.Ct2Backend()
            b.load("m")
        self.assertEqual(b.device, "cpu")

    def test_unload(self):
        calls, ctx = self.fakes(cuda_devices=0)
        with ctx:
            b = asr_backend.Ct2Backend()
            b.load("m")
            b.unload()
            self.assertIsNone(b.model)
            with self.assertRaises(RuntimeError):
                b.transcribe(np.zeros(10, dtype=np.float32), "mt")


class MlxBackendTests(unittest.TestCase):
    """Same calls as before the split: eager load, scipy shim, transcribe(word_timestamps=True, verbose=False)."""

    def test_eager_load_then_transcribe(self):
        calls = []
        pkg = types.ModuleType("mlx_whisper")
        pkg.__path__ = []
        loader = types.ModuleType("mlx_whisper.load_models")
        loader.load_model = lambda path: calls.append(("load", path))
        pkg.transcribe = lambda audio, **kw: calls.append(("transcribe", kw)) or {"segments": []}
        pkg.load_models = loader
        said = []
        with patched_modules(mlx_whisper=pkg, **{"mlx_whisper.load_models": loader}):
            b = asr_backend.MlxBackend()
            b.load("mlx-dir", status=said.append)
            b.transcribe(np.zeros(10, dtype=np.float32), "auto")
        self.assertEqual(calls[0], ("load", "mlx-dir"))
        kw = calls[1][1]
        self.assertEqual((kw["path_or_hf_repo"], kw["word_timestamps"], kw["language"], kw["verbose"]), ("mlx-dir", True, None, False))
        self.assertEqual(said, [])

    def test_a_failing_eager_load_only_warns(self):
        pkg = types.ModuleType("mlx_whisper")
        pkg.__path__ = []
        loader = types.ModuleType("mlx_whisper.load_models")
        def boom(path): raise ValueError("layout changed")
        loader.load_model = boom
        said = []
        with patched_modules(mlx_whisper=pkg, **{"mlx_whisper.load_models": loader}):
            asr_backend.MlxBackend().load("m", status=said.append)
        self.assertEqual(len(said), 1)


class MatteProviderTests(unittest.TestCase):
    def test_cuda_first_when_available(self):
        self.assertEqual(matte.execution_providers(["CUDAExecutionProvider", "CPUExecutionProvider"]),
                         ["CUDAExecutionProvider", "CPUExecutionProvider"])
        self.assertEqual(matte.execution_providers(["CoreMLExecutionProvider", "CPUExecutionProvider"]), ["CPUExecutionProvider"])
        self.assertEqual(matte.execution_providers([]), ["CPUExecutionProvider"])


class DequantiserTests(unittest.TestCase):
    def setUp(self):
        self.c = load_script("convert-model-ct2")

    def test_bit_layout_first_value_in_the_lowest_bits(self):
        word = np.array([[0x76543210]], dtype=np.uint32)
        scales = np.array([[2.0]], dtype=np.float32)
        biases = np.array([[0.5]], dtype=np.float32)
        out = self.c.dequantise(word, scales, biases, group_size=8, bits=4)
        np.testing.assert_allclose(out, [[2.0 * k + 0.5 for k in range(8)]])

    def test_groups_get_their_own_scale_and_bias(self):
        words = np.array([[0x11111111, 0x22222222]], dtype=np.uint32)  # 16 values: eight 1s then eight 2s
        out = self.c.dequantise(words, np.array([[1.0, 10.0]]), np.array([[0.0, -1.0]]), group_size=8, bits=4)
        np.testing.assert_allclose(out, [[1.0] * 8 + [19.0] * 8])

    def test_round_trip_error_is_half_a_step(self):
        rng = np.random.default_rng(1)
        w = rng.normal(0, 0.02, (16, 256)).astype(np.float32)
        packed, scales, biases = self.c.quantise(w)
        self.assertEqual(packed.shape, (16, 32))
        back = self.c.dequantise(packed, scales, biases)
        step = np.repeat(scales, 64, axis=-1)
        self.assertLessEqual(float((np.abs(back - w) / step).max()), 0.5 + 1e-3)

    def test_wrong_group_size_is_an_error(self):
        with self.assertRaises(ValueError):
            self.c.dequantise(np.zeros((2, 4), dtype=np.uint32), np.zeros((2, 3)), np.zeros((2, 3)), 64, 4)

    def test_name_mapping(self):
        m = self.c.mlx_to_hf_name
        self.assertEqual(m("encoder.blocks.3.attn.query.weight"), "model.encoder.layers.3.self_attn.q_proj.weight")
        self.assertEqual(m("encoder.blocks.3.attn.query.bias"), "model.encoder.layers.3.self_attn.q_proj.bias")
        self.assertEqual(m("encoder.blocks.0.attn.key.weight"), "model.encoder.layers.0.self_attn.k_proj.weight")
        self.assertEqual(m("encoder.blocks.0.attn.out.weight"), "model.encoder.layers.0.self_attn.out_proj.weight")
        self.assertEqual(m("encoder.blocks.0.attn_ln.weight"), "model.encoder.layers.0.self_attn_layer_norm.weight")
        self.assertEqual(m("encoder.blocks.31.mlp1.weight"), "model.encoder.layers.31.fc1.weight")
        self.assertEqual(m("decoder.blocks.2.mlp2.bias"), "model.decoder.layers.2.fc2.bias")
        self.assertEqual(m("decoder.blocks.2.mlp_ln.weight"), "model.decoder.layers.2.final_layer_norm.weight")
        self.assertEqual(m("decoder.blocks.7.cross_attn.value.weight"), "model.decoder.layers.7.encoder_attn.v_proj.weight")
        self.assertEqual(m("decoder.blocks.7.cross_attn_ln.bias"), "model.decoder.layers.7.encoder_attn_layer_norm.bias")
        self.assertEqual(m("decoder.blocks.7.attn.query.weight"), "model.decoder.layers.7.self_attn.q_proj.weight")
        self.assertEqual(m("encoder.conv1.weight"), "model.encoder.conv1.weight")
        self.assertEqual(m("encoder.ln_post.bias"), "model.encoder.layer_norm.bias")
        self.assertEqual(m("decoder.ln.weight"), "model.decoder.layer_norm.weight")
        self.assertEqual(m("decoder.token_embedding.weight"), "model.decoder.embed_tokens.weight")
        self.assertEqual(m("decoder.positional_embedding"), "model.decoder.embed_positions.weight")
        for skipped in ("alignment_heads", "decoder.token_embedding.scales", "encoder.blocks.0.mlp1.biases"):
            self.assertIsNone(m(skipped))
        with self.assertRaises(KeyError):
            m("decoder.blocks.0.surprise.weight")

    def test_whole_checkpoint_maps_and_every_hf_name_is_unique(self):
        d, layers = 8, 2
        rng = np.random.default_rng(0)
        t = {"alignment_heads": np.zeros((4, 2), dtype=np.int64),
             "encoder.conv1.weight": rng.normal(size=(d, 3, 4)).astype(np.float32), "encoder.conv1.bias": np.zeros(d, np.float32),
             "encoder.conv2.weight": rng.normal(size=(d, 3, d)).astype(np.float32), "encoder.conv2.bias": np.zeros(d, np.float32),
             "encoder.ln_post.weight": np.ones(d, np.float32), "encoder.ln_post.bias": np.zeros(d, np.float32),
             "decoder.ln.weight": np.ones(d, np.float32), "decoder.ln.bias": np.zeros(d, np.float32),
             "decoder.positional_embedding": np.zeros((5, d), np.float32)}
        emb = rng.normal(0, 0.02, (10, 64)).astype(np.float32)
        p, s, b = self.c.quantise(emb)
        t.update({"decoder.token_embedding.weight": p, "decoder.token_embedding.scales": s, "decoder.token_embedding.biases": b})
        got = dict(self.c.mlx_tensors_to_hf(t, {"group_size": 64, "bits": 4}))
        self.assertEqual(got["model.encoder.conv1.weight"].shape, (d, 4, 3))  # (out, in, k) for torch
        np.testing.assert_array_equal(got["model.encoder.conv2.weight"], t["encoder.conv2.weight"].transpose(0, 2, 1))
        self.assertEqual(got["model.decoder.embed_tokens.weight"].shape, (10, 64))
        np.testing.assert_array_equal(got["proj_out.weight"], got["model.decoder.embed_tokens.weight"])
        self.assertNotIn("alignment_heads", got)
        self.assertLessEqual(float(np.abs(got["model.decoder.embed_tokens.weight"] - emb).max()), float(np.repeat(s, 64, -1).max()))

    def test_sinusoids_match_whispers_formula(self):
        s = self.c.sinusoids(1500, 1280)
        self.assertEqual(s.shape, (1500, 1280))
        np.testing.assert_allclose(s[0, :640], 0.0, atol=1e-6)
        np.testing.assert_allclose(s[0, 640:], 1.0, atol=1e-6)
        self.assertAlmostEqual(float(s[1, 0]), float(np.sin(1.0)), places=5)

    def test_hf_config_from_the_mac_models_config(self):
        cfg = {"n_mels": 80, "n_audio_ctx": 1500, "n_audio_state": 1280, "n_audio_head": 20, "n_audio_layer": 32,
               "n_vocab": 51865, "n_text_ctx": 448, "n_text_state": 1280, "n_text_head": 20, "n_text_layer": 32}
        hf = self.c.hf_config_from_mlx(cfg)
        self.assertEqual((hf["d_model"], hf["encoder_ffn_dim"], hf["vocab_size"], hf["num_mel_bins"]), (1280, 5120, 51865, 80))

    def test_models_json_entries(self):
        with tempfile.TemporaryDirectory() as d:
            for n in self.c.REQUIRED_FILES:
                with open(os.path.join(d, n), "wb") as f:
                    f.write(n.encode())
            entries = self.c.models_json_entries(d)
        self.assertEqual([e["name"] for e in entries], self.c.REQUIRED_FILES)
        self.assertEqual(entries[0]["asset"], "maltese-whisper-ct2.model.bin")
        self.assertEqual(entries[0]["bytes"], len(b"model.bin"))
        self.assertEqual(len(entries[0]["sha256"]), 64)


class VerifyModelSourceTests(unittest.TestCase):
    def setUp(self):
        self.c = load_script("convert-model-ct2")
        self.v = load_script("verify-model-source")
        rng = np.random.default_rng(3)
        self.w = rng.normal(0, 0.02, (32, 256)).astype(np.float32)
        self.packed, self.scales, self.biases = self.c.quantise(self.w)
        self.deq = self.c.dequantise(self.packed, self.scales, self.biases)

    def test_the_original_is_the_same_model(self):
        r = self.v.compare_tensor(self.deq, self.w, self.scales)
        self.assertLessEqual(r["outside"], 1e-4)
        self.assertTrue(self.v.verdict([r])[0])
        self.assertAlmostEqual(r["mean_steps"], 0.25, delta=0.05)

    def test_a_retrained_copy_is_a_different_model(self):
        rng = np.random.default_rng(4)
        step = np.repeat(self.scales, 64, axis=-1)
        other = self.w + rng.normal(0, 0.2, self.w.shape).astype(np.float32) * step
        r = self.v.compare_tensor(self.deq, other, self.scales)
        self.assertGreater(r["outside"], 0.02)
        self.assertFalse(self.v.verdict([r])[0])

    def test_fp16_storage_of_the_original_still_counts_as_same(self):
        r = self.v.compare_tensor(self.deq, self.w.astype(np.float16).astype(np.float32), self.scales)
        self.assertTrue(self.v.verdict([r])[0])


if __name__ == "__main__":
    unittest.main()
