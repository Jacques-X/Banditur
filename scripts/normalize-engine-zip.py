"""Order PyInstaller's standard-library ZIP members consistently after COLLECT."""
import os
import stat
import tempfile
import zipfile


def normalize(path):
    directory = os.path.dirname(path)
    fd, temporary = tempfile.mkstemp(prefix='.base-library-', suffix='.zip', dir=directory)
    os.close(fd)
    try:
        with zipfile.ZipFile(path, 'r') as source, zipfile.ZipFile(temporary, 'w') as target:
            entries = source.infolist()
            if len({entry.filename for entry in entries}) != len(entries):
                raise ValueError('base_library.zip contains duplicate member names')
            target.comment = source.comment
            for entry in sorted(entries, key=lambda item: item.filename):
                target.writestr(entry, source.read(entry))
        os.chmod(temporary, stat.S_IMODE(os.stat(path).st_mode))
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
