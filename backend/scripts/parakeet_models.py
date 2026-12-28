"""Validate a complete ROOM Parakeet model set before handing it to the recognizer."""
import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def verify(directory, manifests=None):
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError('Expected a regular Parakeet model directory.')
    files = list(directory.iterdir())
    if any(p.is_symlink() or not p.is_file() for p in files):
        raise ValueError('Only regular files are allowed in the model directory.')
    if manifests is None:
        manifests = [ROOT / 'infra' / name for name in ('parakeet.sha256', 'parakeet-split.sha256')]
    for manifest in manifests:
        expected = {name: digest for digest, name in
                    (line.split() for line in manifest.read_text().splitlines())}
        if set(expected) != {p.name for p in files}:
            continue
        for path in files:
            digest = hashlib.sha256()
            with path.open('rb') as fp:
                for block in iter(lambda: fp.read(1024 * 1024), b''):
                    digest.update(block)
            if digest.hexdigest() != expected[path.name]:
                raise ValueError(f'Parakeet checksum mismatch: {path.name}')
        return manifest.name
    raise ValueError('Incomplete or mixed Parakeet model set. See TWO-LAPTOP-TEST.md.')


if __name__ == '__main__':
    try:
        print('Verified', verify(ROOT / '.local/parakeet'))
    except ValueError as error:
        raise SystemExit(str(error))
