"""Ordna: the ffmpeg report parser, GCC-PHAT, and probe + sync end to end on synthetic clips."""
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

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

    def test_stream_details_tell_two_cameras_of_one_make_apart(self):
        a = footage.parse_info(INFO)["detail"]
        b = footage.parse_info(INFO.replace("h264 (High), yuv420p", "h264 (High 4:2:2 Intra), yuv422p10le").replace("aac (LC), 48000 Hz, stereo", "pcm_s24be (in24 / 0x34326E69), 48000 Hz, 4 channels"))["detail"]
        self.assertNotEqual(a, b)
        self.assertEqual(a, "High|yuv420p|aac stereo")

    def test_sony_sidecar_gives_the_model_serial_and_start_with_its_time_zone(self):
        d = tempfile.mkdtemp()
        try:
            open(os.path.join(d, "C0007.MP4"), "wb").close()
            with open(os.path.join(d, "C0007M01.XML"), "w") as f:
                f.write('<?xml version="1.0"?><NonRealTimeMeta xmlns="urn:schemas-professionalDisc:nonRealTimeMeta:ver.2.00">'
                        '<Duration value="7500"/><CreationDate value="2026-12-07T20:23:45+01:00"/>'
                        '<Device manufacturer="Sony" modelName="ILME-FX3" serialNo="1234567"/></NonRealTimeMeta>')
            side = footage.sony_sidecar(os.path.join(d, "C0007.MP4"))
            self.assertEqual(side["model"], "ILME-FX3 #1234567")
            self.assertEqual(side["start"], footage._iso_epoch("2026-12-07T19:23:45Z"))
            self.assertEqual(footage.sony_sidecar(os.path.join(d, "C0008.MP4")), {})
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_the_start_timecode_is_read(self):
        info = INFO.replace("  Stream #0:1", "    Metadata:\n      timecode        : 10:23:45:12\n  Stream #0:1", 1)
        self.assertEqual(footage.parse_info(info)["timecode"], "10:23:45:12")
        self.assertEqual(footage.parse_info(info.replace("10:23:45:12", "10:23:45;12"))["timecode"], "10:23:45;12")   # drop-frame keeps its ;
        self.assertEqual(footage.parse_info(INFO)["timecode"], "")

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


def match_audio(region, clip):
    sound = footage.MainSound("", [{"path": "main", "offset": 0}], footage.Runner())
    sound.cache["main"] = (region / max(1, np.max(np.abs(region))) * 30000).astype(np.int16)
    return footage.SoundIndex(sound).search(clip)


class EnvelopeRegression(unittest.TestCase):
    def test_unrelated_and_silent_signals_are_rejected(self):
        rng = np.random.default_rng(42)
        main = _band_music(rng, 30).astype(np.float32)
        for _ in range(5):
            other = _band_music(rng, 10).astype(np.float32)
            result = match_audio(np.pad(main, (footage.RATE * 90, footage.RATE * 90)), other)
            self.assertTrue(result is None or result[1] < footage.MIN_Z, result)
        self.assertIsNone(match_audio(np.zeros(footage.RATE * 30), np.zeros(footage.RATE * 10)))
        json.dumps({"confidence": 0.0}, allow_nan=False)

    def test_excerpt_and_ambiguous_repetition(self):
        rng = np.random.default_rng(43)
        main = _band_music(rng, 30).astype(np.float32)
        match = match_audio(main, main[4 * footage.RATE:14 * footage.RATE])
        self.assertIsNotNone(match)
        self.assertAlmostEqual(match[0], 4, delta=0.04)
        repeated = np.concatenate((main[:10 * footage.RATE], main[10 * footage.RATE:20 * footage.RATE], main[:10 * footage.RATE]))
        self.assertIsNone(match_audio(repeated, main[:10 * footage.RATE]))


class CoverageRegression(unittest.TestCase):
    def test_early_nonoverlap_then_match_across_index_boundary(self):
        R = footage.RATE
        rng = np.random.default_rng(42)
        main = rng.normal(0, .1, 150 * R)
        queries = [rng.normal(0, .1, 10 * R) for _ in range(5)] + [main[116 * R:126 * R], main[133 * R:143 * R]]
        job = {"main": [{"path": "main", "offset": 0}], "clips": [
            {"id": i, "path": str(i), "duration": 10, "offset": -100000 * (i+1)} for i in range(len(queries))]}
        runs = []
        def read(ff, path, runner, *args):
            runs.append(path)
            return main if path == "main" else queries[int(path)]
        with patch.object(footage, "decode", read), patch.object(footage.os.path, "isfile", return_value=True):
            result = footage.run_sync(job, "", footage.Runner())
        self.assertEqual(runs.count("main"), 1)
        self.assertEqual(result["pipeline"], "audio-index-1")
        self.assertTrue(all(r["method"] == "unmatched" and "offset" not in r for r in result["results"][:5]))
        self.assertEqual([r["offset"] for r in result["results"][5:]], [116, 133])
        json.dumps(result, allow_nan=False)
        main[130 * R:140 * R] = main[10 * R:20 * R]
        self.assertIsNone(match_audio(main, main[10 * R:20 * R]))

    def test_short_partial_gap_and_split(self):
        rng = np.random.default_rng(99)
        R = footage.RATE
        src = _band_music(rng, 35).astype(np.float32)
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "query")
            open(path, "wb").close()
            runner = footage.Runner()
            sound = footage.MainSound("", [{"path": "a", "offset": 0}, {"path": "b", "offset": 15}], runner)
            sound.cache = {"a": (src[:15 * R] * 1000).astype(np.int16), "b": (src[15 * R:30 * R] * 1000).astype(np.int16)}
            def run(query, expected):
                def fake_decode(ff, p, r, start=0, seconds=None):
                    return query[int(start * R):int((start + seconds) * R)]
                with patch.object(footage, "decode", fake_decode):
                    return footage.sync_clip("", sound, {"id": "q", "path": path, "offset": expected, "duration": len(query) / R}, footage.SoundIndex(sound), runner)
            short = run(src[4 * R:7 * R], 4)
            self.assertEqual(short["method"], "audio", short)
            self.assertAlmostEqual(short["offset"], 4, delta=0.04)
            split = run(src[12 * R:22 * R], 12)
            self.assertEqual(split["method"], "audio", split)
            self.assertAlmostEqual(split["offset"], 12, delta=0.04)
            partial = run(np.concatenate((src[30 * R:33 * R], src[:7 * R])), -3)
            self.assertEqual(partial["method"], "audio", partial)
            self.assertAlmostEqual(partial["offset"], -3, delta=0.04)
            sound.main[1] = ("b", 20)
            sound._span = None
            gap = run(src[14 * R:16 * R], 14)
            self.assertNotEqual(gap["method"], "audio", gap)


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
            snd = footage.MainSound(ff, [{"path": main, "offset": 0}], runner)
            res = footage.sync_clip(ff, snd,
                                    {"id": "s", "path": sec, "offset": 9.0, "duration": s["duration"]}, footage.SoundIndex(snd), runner)
            self.assertEqual(res["method"], "audio")
            self.assertAlmostEqual(res["offset"], 12.0, delta=0.1)
            # a camera whose clock is an hour off (time zone): nothing near the time stamp, so the whole recording is searched
            snd = footage.MainSound(ff, [{"path": main, "offset": 0}], runner)
            far = {"id": "s", "path": sec, "offset": 3600.0 + 9.0, "duration": s["duration"], "camera": "B"}
            res = footage.sync_clip(ff, snd, far, footage.SoundIndex(snd), runner)
            self.assertEqual(res["method"], "audio")
            self.assertAlmostEqual(res["offset"], 12.0, delta=0.1)
            # Legacy job fields cannot constrain a full search.
            out = footage.run_sync({"main": [{"path": main, "offset": 0}], "clips": [far], "window": 30}, ff, runner)
            self.assertEqual(out["results"][0]["method"], "audio")
            self.assertAlmostEqual(out["results"][0]["offset"], 12.0, delta=0.1)
        finally:
            shutil.rmtree(d, ignore_errors=True)


def _band_music(rng, sec):
    """Notes: bursts in six bands at random times, so the loudness over time has a pattern (as in real music)."""
    n = footage.RATE * sec
    f = np.fft.rfftfreq(n, 1 / footage.RATE)
    out = np.zeros(n)
    for lo, hi in zip([150, 300, 600, 1200, 2000], [300, 600, 1200, 2000, 3500]):
        w = np.fft.irfft(np.fft.rfft(rng.standard_normal(n)) * ((f >= lo) & (f < hi)), n)
        ev = np.zeros(n)
        ev[rng.integers(0, n, sec * 3)] = rng.random(sec * 3) * 3
        k = np.exp(-np.arange(int(footage.RATE * 0.25)) / (footage.RATE * 0.07))
        out += w * np.convolve(ev, k, "same")[:n]
    return out


def _room(rng, x, seconds):
    n = int(footage.RATE * seconds)
    ir = rng.standard_normal(n) * np.exp(-np.arange(n) / (n / 5))
    ir[0] = 1
    m = 1 << int(np.ceil(np.log2(len(x) + n)))
    return np.fft.irfft(np.fft.rfft(x, m) * np.fft.rfft(ir, m), m)[: len(x)]


@unittest.skipUnless(_ffmpeg(), "ffmpeg not found")
class ConcertHall(unittest.TestCase):
    """A camera on a tripod and a gimbal camera that walks about: different level, echo and a delay that keeps changing."""

    def test_moving_camera_is_matched(self):
        ff = _ffmpeg()
        d = tempfile.mkdtemp()
        try:
            rng = np.random.default_rng(11)
            R = footage.RATE
            src = _band_music(rng, 200)
            hall = _room(rng, src, 0.6)
            main_pcm = hall + 0.3 * hall.std() * rng.standard_normal(len(hall))
            t = np.arange(R * 70) / R
            pos = (60 + t - (0.02 + 0.003 * t)) * R              # 3 ms of delay more every second: a walking camera
            moving = _room(rng, np.interp(pos, np.arange(len(src)), src), 1.2) * 0.2
            moving += 0.8 * moving.std() * rng.standard_normal(len(moving))

            def make(name, pcm):
                pcm = (pcm / np.abs(pcm).max() * 20000).astype(np.int16)
                raw = os.path.join(d, name + ".raw")
                pcm.tofile(raw)
                out = os.path.join(d, name + ".mp4")
                subprocess.run([ff, "-v", "error", "-f", "lavfi", "-i", f"color=c=black:s=160x90:r=25:d={len(pcm) / R}",
                                "-f", "s16le", "-ar", str(R), "-ac", "1", "-i", raw, "-shortest", "-c:v", "libx264", "-c:a", "aac", out], check=True)
                return out

            main = make("main", main_pcm)
            sec = make("sec", moving)
            runner = footage.Runner()
            sound = footage.MainSound(ff, [{"path": main, "offset": 0}], runner)
            clip = {"id": "s", "path": sec, "offset": 60 + 25, "duration": 70.0}      # its clock is 25 s late
            res = footage.sync_clip(ff, sound, clip, footage.SoundIndex(sound), runner)
            self.assertEqual(res["method"], "audio", res)
            self.assertAlmostEqual(res["offset"], 60 - 0.02, delta=0.35)
            # a clip of other music is not matched
            other = make("other", _room(rng, _band_music(rng, 70), 0.6))
            res = footage.sync_clip(ff, sound, {"id": "o", "path": other, "offset": 60, "duration": 70.0}, footage.SoundIndex(sound), runner)
            self.assertEqual(res["method"], "unmatched", res)
        finally:
            shutil.rmtree(d, ignore_errors=True)


@unittest.skipUnless(_ffmpeg(), "ffmpeg not found")
class AudioOnly(unittest.TestCase):
    def test_unusable_clip_does_not_inherit_a_clock_estimate(self):
        ff = _ffmpeg()
        d = tempfile.mkdtemp()
        try:
            rng = np.random.default_rng(3)
            R = footage.RATE
            src = _band_music(rng, 300)

            def make(name, pcm):
                pcm = (pcm / np.abs(pcm).max() * 20000).astype(np.int16)
                raw = os.path.join(d, name + ".raw")
                pcm.tofile(raw)
                out = os.path.join(d, name + ".mp4")
                subprocess.run([ff, "-v", "error", "-f", "lavfi", "-i", f"color=c=black:s=160x90:r=25:d={len(pcm) / R}",
                                "-f", "s16le", "-ar", str(R), "-ac", "1", "-i", raw, "-shortest", "-c:v", "libx264", "-c:a", "aac", out], check=True)
                return out

            main = make("main", src)
            clips = []
            for i, st in enumerate([20, 90, 160]):
                clips.append({"id": f"l{i}", "path": make(f"l{i}", src[st * R:(st + 30) * R]), "offset": st + 3600.0, "duration": 30.0, "camera": "x"})
            clips.append({"id": "short", "path": make("short", src[230 * R:(230 + 3) * R]), "offset": 230 + 3600.0, "duration": 1.5, "camera": "x"})
            out = footage.run_sync({"window": 90, "main": [{"path": main, "offset": 0}], "clips": clips}, ff, footage.Runner())
            by = {r["id"]: r for r in out["results"]}
            self.assertEqual(by["l0"]["method"], "audio")
            self.assertEqual(by["short"]["method"], "unmatched")
            self.assertNotIn("offset", by["short"])
        finally:
            shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
