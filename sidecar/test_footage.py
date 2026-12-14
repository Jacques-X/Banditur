"""Ordna: the ffmpeg report parser, GCC-PHAT, and probe + sync end to end on synthetic clips."""
import json
import os
import shutil
import subprocess
import tempfile
import unittest

import numpy as np

import footage

INFO = """Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'C0001.MP4':
  Metadata:
    major_brand     : XAVC
    creation_time   : 2026-12-07T10:23:45.000000Z
    com.apple.quicktime.model: ILCE-7M4
  Duration: 00:01:30.50, start: 0.000000, bitrate: 50000 kb/s
  Stream #0:0(und): Video: h264 (High), yuv420p, 1920x1080, 25 fps, 25 tbr, 25k tbn
  Stream #0:1(und): Audio: aac (LC), 48000 Hz, stereo, fltp
"""


def _ffmpeg():
    return shutil.which("ffmpeg")


class ParseTests(unittest.TestCase):
    def test_report_is_read(self):
        c = footage.parse_info(INFO, mtime=5)
        self.assertEqual((c["width"], c["height"], c["fps"], c["codec"]), (1920, 1080, 25.0, "h264"))
        self.assertAlmostEqual(c["duration"], 90.5)
        self.assertEqual(c["start_source"], "metadata")
        self.assertAlmostEqual(c["start"], 1796639025.0, delta=1)
        self.assertTrue(c["audio"])
        self.assertEqual(c["model"], "ILCE-7M4")

    def test_without_creation_time_the_file_time_minus_duration_is_used(self):
        info = INFO.replace("    creation_time   : 2026-12-07T10:23:45.000000Z\n", "")
        c = footage.parse_info(info, mtime=1000.0)
        self.assertEqual(c["start_source"], "file")
        self.assertAlmostEqual(c["start"], 1000.0 - 90.5)

    def test_unset_camera_clock_is_not_a_time(self):
        info = INFO.replace("2026-12-07T10:23:45.000000Z", "1970-01-01T00:00:00.000000Z")
        self.assertEqual(footage.parse_info(info, mtime=2000.0)["start_source"], "file")

    def test_no_audio(self):
        self.assertFalse(footage.parse_info(INFO.replace("Audio:", "Data:"))["audio"])


class PhatTests(unittest.TestCase):
    def test_finds_where_the_clip_starts(self):
        rng = np.random.default_rng(1)
        main = rng.standard_normal(footage.RATE * 60).astype(np.float32)
        start = int(footage.RATE * 23.456)
        clip = main[start:start + footage.RATE * 10] * 0.3 + rng.standard_normal(footage.RATE * 10).astype(np.float32) * 0.3
        lag, z = footage.gcc_phat(main, clip)
        self.assertLess(abs(lag - start), 2)
        self.assertGreater(z, footage.MIN_Z)

    def test_unrelated_sound_is_not_a_match(self):
        rng = np.random.default_rng(2)
        main = rng.standard_normal(footage.RATE * 60).astype(np.float32)
        clip = rng.standard_normal(footage.RATE * 10).astype(np.float32)
        self.assertLess(footage.gcc_phat(main, clip)[1], footage.MIN_Z)


@unittest.skipUnless(_ffmpeg(), "ffmpeg not found")
class EndToEnd(unittest.TestCase):
    def test_probe_and_sync(self):
        ff = _ffmpeg()
        d = tempfile.mkdtemp()
        try:
            rng = np.random.default_rng(3)
            sound = (rng.standard_normal(footage.RATE * 40) * 6000).astype(np.int16)

            def make(name, lo, hi, created):
                raw = os.path.join(d, name + ".raw")
                sound[int(lo * footage.RATE):int(hi * footage.RATE)].tofile(raw)
                out = os.path.join(d, name + ".mp4")
                subprocess.run([ff, "-v", "error", "-f", "lavfi", "-i", f"color=c=black:s=160x90:r=25:d={hi - lo}",
                                "-f", "s16le", "-ar", str(footage.RATE), "-ac", "1", "-i", raw, "-shortest",
                                "-metadata", f"creation_time={created}", "-c:v", "libx264", "-c:a", "aac", out], check=True)
                return out

            main = make("main", 0, 40, "2026-12-07T10:00:00Z")
            sec = make("sec", 12, 27, "2026-12-07T10:00:09Z")     # the camera's clock is 3 s early
            runner = footage.Runner()
            m = footage.probe_clip(ff, main, runner)
            s = footage.probe_clip(ff, sec, runner)
            self.assertAlmostEqual(m["duration"], 40, delta=0.3)
            self.assertEqual(s["start_source"], "metadata")
            self.assertEqual(footage.probe_clip(ff, os.path.join(d, "nope.mp4"), runner)["error"], footage.NO_FILE)
            res = footage.sync_clip(ff, footage.MainSound(ff, [{"path": main, "offset": 0}], runner),
                                    {"id": "s", "path": sec, "offset": 9.0, "duration": s["duration"]}, 30, runner)
            self.assertEqual(res["method"], "audio")
            self.assertAlmostEqual(res["offset"], 12.0, delta=0.1)
            # a camera whose clock is an hour off (time zone): nothing near the time stamp, so the whole recording is searched
            snd = footage.MainSound(ff, [{"path": main, "offset": 0}], runner)
            far = {"id": "s", "path": sec, "offset": 3600.0 + 9.0, "duration": s["duration"], "camera": "B"}
            self.assertEqual(footage.sync_clip(ff, snd, far, 30, runner)["method"], "time")
            res = footage.sync_clip(ff, snd, far, 30, runner, wide=True)
            self.assertEqual(res["method"], "audio")
            self.assertAlmostEqual(res["offset"], 12.0, delta=0.1)
            # run_sync does both steps by itself
            out = footage.run_sync({"main": [{"path": main, "offset": 0}], "clips": [far], "window": 30}, ff, runner)
            self.assertEqual(out["results"][0]["method"], "audio")
            self.assertAlmostEqual(out["results"][0]["offset"], 12.0, delta=0.1)
        finally:
            shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
