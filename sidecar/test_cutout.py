"""Studio → Isfond: the subject mask plus the dust pass, the backdrop field, EXIF orientation and the job."""
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from unittest import mock

import numpy as np

import cutout


def _find_ffmpeg():
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return "/usr/bin/ffmpeg"


FFMPEG = _find_ffmpeg()


def scene(h=300, w=400, seed=3):
    """A red backdrop with a vignette and noise, a tan subject in the middle and a few white specks. → rgb, subject bool, specks [(y, x)]"""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w]
    bg = np.empty((h, w, 3), np.float32)
    bg[...] = [170, 20, 25]
    bg *= (1 - 0.25 * ((xx - w / 2) ** 2 + (yy - h / 2) ** 2) / ((w / 2) ** 2 + (h / 2) ** 2))[..., None]
    img = bg + rng.normal(0, 2, (h, w, 3))
    sub = ((xx - w / 2) / 70.0) ** 2 + ((yy - h / 2) / 45.0) ** 2 < 1
    img[sub] = [220, 180, 120]
    specks = [(30, 40), (250, 60), (60, 350), (270, 330), (150, 20)]
    for y, x in specks:
        img[y - 1:y + 2, x - 1:x + 2] = 255
    return np.clip(img, 0, 255).astype(np.uint8), sub, specks


def network_mask(sub):
    """A stand-in for the network: the subject, blurred a little, at the network's size."""
    big = cutout.sample_rows(sub.astype(np.float32), cutout.SIZE, cutout.SIZE, 0, cutout.SIZE)
    return big


class PureTests(unittest.TestCase):
    def test_sample_rows_matches_a_full_stretch(self):
        a = np.arange(12, dtype=np.float32).reshape(3, 4)
        full = cutout.sample_rows(a, 6, 8, 0, 6)
        part = cutout.sample_rows(a, 6, 8, 2, 5)
        np.testing.assert_allclose(full[2:5], part)
        self.assertEqual(full.shape, (6, 8))
        self.assertAlmostEqual(float(cutout.sample_rows(np.ones((2, 2), np.float32), 5, 5, 0, 5).min()), 1.0)

    def test_orientation_turns_the_array_upright(self):
        a = np.arange(6).reshape(2, 3)
        self.assertEqual(cutout.orient(a, 1).shape, (2, 3))
        self.assertEqual(cutout.orient(a, 6).shape, (3, 2))
        self.assertEqual(cutout.orient(a, 6)[0].tolist(), [3, 0])       # 90° clockwise
        self.assertEqual(cutout.orient(a, 8)[0].tolist(), [2, 5])       # 90° anticlockwise
        self.assertEqual(cutout.orient(a, 3)[0].tolist(), [5, 4, 3])

    def test_jpeg_orientation_is_read_from_exif(self):
        d = tempfile.mkdtemp()
        try:
            def exif(o, big):
                end = ">" if big else "<"
                import struct
                tiff = (b"MM\0*" if big else b"II*\0") + struct.pack(end + "I", 8) + struct.pack(end + "H", 1) \
                    + struct.pack(end + "HHI", 0x0112, 3, 1) + struct.pack(end + "HH", o, 0) + struct.pack(end + "I", 0)
                body = b"Exif\0\0" + tiff
                return b"\xff\xd8\xff\xe1" + struct.pack(">H", len(body) + 2) + body + b"\xff\xda\0\x02"
            for o, big in ((6, False), (8, True), (1, False)):
                p = os.path.join(d, f"{o}{big}.jpg")
                open(p, "wb").write(exif(o, big))
                self.assertEqual(cutout.jpeg_orientation(p), o)
            open(os.path.join(d, "x.png"), "wb").write(b"\x89PNG")
            self.assertEqual(cutout.jpeg_orientation(os.path.join(d, "x.png")), 1)
            self.assertEqual(cutout.jpeg_orientation(os.path.join(d, "missing.jpg")), 1)
        finally:
            shutil.rmtree(d)

    def test_target_size(self):
        self.assertEqual(cutout.target_size(4000, 3000, 0), (4000, 3000))
        self.assertEqual(cutout.target_size(4000, 3000, 1000), (1000, 750))
        self.assertEqual(cutout.target_size(800, 600, 1000), (800, 600))

    def test_thresholds_widen_as_dust_grows(self):
        low = cutout.thresholds(0.0, 0.01, 3.0, 0.1)
        high = cutout.thresholds(0.0, 0.01, 3.0, 1.0)
        self.assertGreater(low["lo"], high["lo"])
        self.assertGreater(high["hi"], high["lo"])
        self.assertGreater(high["gate_hi"], high["gate_lo"])

    def test_spread_from_a_histogram(self):
        hist = np.zeros(900, dtype=np.int64)
        hist[8] = 1000     # values near 4.25
        hist[9] = 1000
        hist[600] = 5      # a speck
        med, sigma = cutout.spread_of(hist, 0.5)
        self.assertTrue(4.0 < med < 5.0)
        self.assertLess(sigma, 3.0)

    def test_dust_only_lightens_so_dark_backdrop_texture_is_not_kept(self):
        P = np.full((1, 3, 3), 100.0, dtype=np.float32)
        B = P.copy()
        P[0, 0] = [60, 0, 0]       # darker backdrop texture
        P[0, 2] = [200, 160, 160]  # a white speck over the backdrop
        th = cutout.thresholds(0.0, 0.01, 2.0, 0.6)
        out = cutout.compose(P, B, np.zeros((1, 3), np.float32), th)
        self.assertEqual(int(out[0, 0, 3]), 0)
        self.assertEqual(int(out[0, 1, 3]), 0)
        self.assertGreater(int(out[0, 2, 3]), 100)
        self.assertGreater(int(out[0, 2, 0]), 200)


class FakeOrt:
    """An onnxruntime whose CUDA session fails to run, as on a card that cannot hold the network."""

    def __init__(self, fail_on_open=False):
        self.opened = []
        self.fail_on_open = fail_on_open
        outer = self

        class Session:
            def __init__(self, path, so, providers):
                if outer.fail_on_open and providers[0] != "CPUExecutionProvider":
                    raise RuntimeError("CUDA failed")
                self.providers = providers
                outer.opened.append(list(providers))

            def get_inputs(self):
                return [type("I", (), {"name": "in"})()]

            def run(self, _out, _feed):
                if self.providers[0] != "CPUExecutionProvider":
                    raise RuntimeError("out of memory")
                m = np.zeros((1, 1, 4, 4), np.float32)
                m[..., 1:3, 1:3] = 1.0
                return [m]

        class Options:
            log_severity_level = 0

        self.InferenceSession = Session
        self.SessionOptions = Options
        self.get_available_providers = lambda: ["CUDAExecutionProvider", "CPUExecutionProvider"]


class FallbackTests(unittest.TestCase):
    def build(self, ort, providers):
        net = cutout.Isnet.__new__(cutout.Isnet)
        net.model_path, net.ort, net.providers = "m", ort, providers
        return net

    def test_a_cuda_failure_while_running_moves_to_the_cpu(self):
        ort = FakeOrt()
        net = self.build(ort, ["CUDAExecutionProvider", "CPUExecutionProvider"])
        net._open(net.providers)
        mask = net(np.zeros((cutout.SIZE, cutout.SIZE, 3), np.uint8))
        self.assertEqual(net.providers, ["CPUExecutionProvider"])
        self.assertEqual(mask.shape, (4, 4))
        self.assertEqual(float(mask.max()), 1.0)

    def test_a_cuda_failure_while_opening_moves_to_the_cpu(self):
        ort = FakeOrt(fail_on_open=True)
        import sys
        sys.modules["onnxruntime"] = ort
        try:
            net = cutout.Isnet("m", providers=["CUDAExecutionProvider", "CPUExecutionProvider"])
        finally:
            del sys.modules["onnxruntime"]
        self.assertEqual(net.providers, ["CPUExecutionProvider"])


class FieldTests(unittest.TestCase):
    def test_the_field_follows_a_fade_and_fills_under_the_subject(self):
        rgb, sub, _ = scene()
        m = sub.astype(np.float32)
        g = cutout.backdrop_field(rgb, m, cell=8)
        self.assertEqual(g.shape, (300 // 8, 400 // 8, 3))
        corner, centre = g[0, 0], g[g.shape[0] // 2, g.shape[1] // 2]
        self.assertGreater(float(corner[0]), 100)            # red, not the subject's tan
        self.assertLess(float(centre[1]), 80)                # filled in from the red around it, not tan (green 180)
        self.assertGreater(float(centre[0]), float(corner[0]) + 10)   # the vignette darkens the corners, and the field follows it
        self.assertIsNone(cutout.backdrop_field(rgb, np.ones((300, 400), np.float32), cell=8))

    def test_specks_do_not_move_the_field(self):
        rgb, sub, specks = scene()
        g = cutout.backdrop_field(rgb, sub.astype(np.float32), cell=8)
        y, x = specks[0]
        self.assertLess(float(g[y // 8, x // 8][1]), 80)


class CutTests(unittest.TestCase):
    def test_dust_stays_and_the_backdrop_goes(self):
        rgb, sub, specks = scene()
        mask = network_mask(sub)
        out, used = cutout.cut_out(rgb, mask, 0.6)
        self.assertTrue(used)
        self.assertEqual(out.shape, (300, 400, 4))
        self.assertEqual(int(out[150, 200, 3]), 255)                       # subject
        far = ~sub
        for y, x in specks:
            far[y - 3:y + 4, x - 3:x + 4] = False
        self.assertLess(float((out[far][:, 3] > 8).mean()), 0.01)          # backdrop is clear
        for y, x in specks:
            self.assertGreater(int(out[y, x, 3]), 200)                     # a white speck stays
            self.assertGreater(int(out[y, x, 0]), 230)                     # and is white, not red
        self.assertEqual(out[0, 0, :3].tolist(), [0, 0, 0])                # clear pixels carry no colour

    def test_a_faint_speck_turns_semi_transparent(self):
        rgb, sub, _ = scene()
        rgb = rgb.copy()
        rgb[20:23, 200:203] = (rgb[20:23, 200:203] * 0.6 + 255 * 0.4).astype(np.uint8)    # 40 % white
        out, _ = cutout.cut_out(rgb, network_mask(sub), 0.8)
        a = int(out[21, 201, 3])
        self.assertTrue(40 < a < 200, a)

    def test_dust_zero_keeps_the_subject_only(self):
        rgb, sub, specks = scene()
        out, used = cutout.cut_out(rgb, network_mask(sub), 0.0)
        self.assertFalse(used)
        y, x = specks[0]
        self.assertEqual(int(out[y, x, 3]), 0)
        self.assertEqual(int(out[150, 200, 3]), 255)

    def test_more_dust_keeps_at_least_as_much(self):
        rgb, sub, _ = scene()
        rgb = rgb.copy()
        rgb[20:23, 200:203] = (rgb[20:23, 200:203] * 0.9 + 255 * 0.1).astype(np.uint8)
        mask = network_mask(sub)
        low = cutout.cut_out(rgb, mask, 0.1)[0][..., 3].astype(int).sum()
        high = cutout.cut_out(rgb, mask, 1.0)[0][..., 3].astype(int).sum()
        self.assertGreaterEqual(high, low)

    def test_no_backdrop_falls_back_to_the_subject_only(self):
        rgb, sub, _ = scene()
        out, used = cutout.cut_out(rgb, np.ones((cutout.SIZE, cutout.SIZE), np.float32), 0.6)
        self.assertFalse(used)
        self.assertTrue((out[..., 3] == 255).all())


@unittest.skipUnless(os.path.isfile(FFMPEG), "ffmpeg needed")
class JobTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp(prefix="cutout-test-")
        rgb, cls.sub, cls.specks = scene(300, 400)
        raw = os.path.join(cls.dir, "raw")
        open(raw, "wb").write(rgb.tobytes())
        cls.photo = os.path.join(cls.dir, "photo.png")
        subprocess.run([FFMPEG, "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "400x300", "-i", raw, cls.photo], check=True)
        cls.cache = os.path.join(cls.dir, "cache")
        cls.calls = 0

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir, ignore_errors=True)

    def run_job(self, **over):
        job = {"path": self.photo, "output": os.path.join(self.dir, "out.png"), "dust": 0.6, "maxSide": 0,
               "cacheDir": self.cache, "modelDir": os.path.join(self.dir, "models")}
        job.update(over)
        jp = os.path.join(self.dir, "job.json")
        json.dump(job, open(jp, "w"))
        events = []

        def seg(rgb):
            JobTests.calls += 1
            return network_mask(self.sub)
        # the real job stops when stdin closes (the app's cancel); tests may run with stdin closed, so it is not watched
        with mock.patch.object(cutout, "_watch_stdin", lambda *a: None):
            cutout.run_cutout(jp, lambda: FFMPEG, segmenter=seg, emit=events.append)
        self.assertFalse(os.path.exists(jp), "the job file is removed")
        return job, events

    def read_png(self, path):
        r = subprocess.run([FFMPEG, "-v", "error", "-i", path, "-f", "rawvideo", "-pix_fmt", "rgba", "-"], capture_output=True, check=True)
        return r.stdout

    def test_the_output_is_a_transparent_png_that_keeps_the_dust(self):
        job, ev = self.run_job()
        done = ev[-1]
        self.assertEqual(done["type"], "done", ev)
        self.assertEqual((done["width"], done["height"], done["dust"]), (400, 300, True))
        a = np.frombuffer(self.read_png(job["output"]), np.uint8).reshape(300, 400, 4)
        y, x = self.specks[0]
        self.assertGreater(int(a[y, x, 3]), 200)
        self.assertEqual(int(a[150, 200, 3]), 255)

    def test_the_network_answer_is_kept_so_the_slider_is_cheap(self):
        before = JobTests.calls
        os.remove(os.path.join(self.dir, "out.png")) if os.path.exists(os.path.join(self.dir, "out.png")) else None
        self.run_job()
        self.run_job(dust=0.2)
        self.assertLessEqual(JobTests.calls - before, 1)

    def test_a_preview_is_smaller(self):
        job, ev = self.run_job(maxSide=200)
        self.assertEqual((ev[-1]["width"], ev[-1]["height"]), (200, 150))

    def test_the_original_is_never_written(self):
        _, ev = self.run_job(output=self.photo)
        self.assertEqual(ev[-1]["type"], "error")
        self.assertTrue(os.path.getsize(self.photo) > 100)

    def test_a_missing_photo_is_an_error(self):
        _, ev = self.run_job(path=os.path.join(self.dir, "nope.png"))
        self.assertEqual(ev[-1]["type"], "error")


if __name__ == "__main__":
    unittest.main()
