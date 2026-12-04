import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location('normalize_engine_zip', Path(__file__).resolve().parent.parent / 'scripts' / 'normalize-engine-zip.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class NormalizeZipTests(unittest.TestCase):
    def test_orders_equivalent_archives_and_preserves_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            paths = [Path(directory) / 'one.zip', Path(directory) / 'two.zip']
            for path, names in zip(paths, [('z.pyc', 'a.pyc'), ('a.pyc', 'z.pyc')]):
                with zipfile.ZipFile(path, 'w') as z:
                    z.comment = b'archive comment'
                    for name in names:
                        info = zipfile.ZipInfo(name, (2020, 1, 2, 3, 4, 6))
                        info.compress_type = zipfile.ZIP_DEFLATED
                        info.external_attr = 0o644 << 16
                        info.comment = b'member comment'
                        z.writestr(info, name.encode())
                os.chmod(path, 0o644)
                module.normalize(path)
                if os.name != 'nt':
                    self.assertEqual(path.stat().st_mode & 0o777, 0o644)
            self.assertEqual(paths[0].read_bytes(), paths[1].read_bytes())
            with zipfile.ZipFile(paths[0]) as z:
                self.assertEqual(z.namelist(), ['a.pyc', 'z.pyc'])
                self.assertEqual(z.read('a.pyc'), b'a.pyc')
                self.assertEqual(z.comment, b'archive comment')
                self.assertEqual(z.getinfo('a.pyc').external_attr, 0o644 << 16)
                self.assertEqual(z.getinfo('a.pyc').comment, b'member comment')

    def test_duplicate_names_fail_without_replacing_original(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'base_library.zip'
            with zipfile.ZipFile(path, 'w') as z:
                z.writestr('a', 'one')
                with self.assertWarns(UserWarning):
                    z.writestr('a', 'two')
            before = path.read_bytes()
            with self.assertRaises(ValueError):
                os.chmod(path, 0o644)
                module.normalize(path)
                if os.name != 'nt':
                    self.assertEqual(path.stat().st_mode & 0o777, 0o644)
            self.assertEqual(path.read_bytes(), before)
            self.assertEqual(os.listdir(directory), ['base_library.zip'])


if __name__ == '__main__':
    unittest.main()
