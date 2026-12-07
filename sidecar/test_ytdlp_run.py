"""ytdlp_run: yt-dlp from a plain-Python zipapp, run inside the engine."""
import contextlib
import io
import os
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ytdlp_run


def fake_zipapp(path, body):
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("yt_dlp/__init__.py", body)


class RunYtdlpTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="ytr-")
        self.zip = os.path.join(self.dir, "yt-dlp.pyz")
        self.saved = list(sys.path)
        sys.modules.pop("yt_dlp", None)

    def tearDown(self):
        sys.path[:] = self.saved
        sys.modules.pop("yt_dlp", None)

    def run_it(self, args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            code = ytdlp_run.run_ytdlp(self.zip, args)
        return code, out.getvalue()

    def test_imports_from_the_file_and_passes_the_arguments(self):
        fake_zipapp(self.zip, "import sys\ndef main(argv):\n    print('ARGS', *argv)\n    sys.exit(3)\n")
        code, out = self.run_it(["--newline", "--", "https://youtu.be/x"])
        self.assertEqual(code, 3)
        self.assertIn("ARGS --newline -- https://youtu.be/x", out)

    def test_a_normal_return_is_success(self):
        fake_zipapp(self.zip, "def main(argv):\n    print('ok')\n")
        self.assertEqual(self.run_it([])[0], 0)

    def test_missing_or_broken_file_is_an_error_not_a_crash(self):
        self.assertEqual(self.run_it([])[0], 1)
        with open(self.zip, "wb") as f:
            f.write(b"not a zip")
        self.assertEqual(self.run_it([])[0], 1)

    def test_unpacks_once_and_again_when_the_file_changes(self):
        fake_zipapp(self.zip, "def main(argv):\n    print('one')\n")
        folder = ytdlp_run.unpacked_source(self.zip)
        self.assertEqual(folder, self.zip + ".unpacked")
        init = os.path.join(folder, "yt_dlp", "__init__.py")
        self.assertTrue(os.path.isfile(init))
        mtime = os.path.getmtime(init)
        self.assertEqual(ytdlp_run.unpacked_source(self.zip), folder)
        self.assertEqual(os.path.getmtime(init), mtime)  # not unpacked a second time
        fake_zipapp(self.zip, "def main(argv):\n    print('two')\n")
        os.utime(self.zip, (1, 1))
        ytdlp_run.unpacked_source(self.zip)
        with open(init, encoding="utf-8") as f:
            self.assertIn("two", f.read())
        code, out = self.run_it([])
        self.assertEqual((code, out.strip()), (0, "two"))

    def test_an_unsafe_zip_is_not_unpacked(self):
        with zipfile.ZipFile(self.zip, "w") as z:
            z.writestr("../evil.py", "x")
            z.writestr("yt_dlp/__init__.py", "def main(argv): pass\n")
        self.assertEqual(ytdlp_run.unpacked_source(self.zip), self.zip)
        self.assertFalse(os.path.exists(self.zip + ".unpacked"))


if __name__ == "__main__":
    unittest.main()
