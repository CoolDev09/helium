# Copyright 2026 Helium fork contributors.
# Distributed under the terms of the GPL-3.0 license.
"""Refresh native screenshot WebUI resources in the verified Windows build 8 pack."""

import gzip
import hashlib
from pathlib import Path
import struct
import sys

ORIGINAL = '22116558103ad45abd80c8f04ff7db05080396beb654150380bfbfdde7eefa3e'
ROOT = Path(__file__).resolve().parents[2] / 'chromium/chrome/browser/resources/helium_assistant'
MARKERS = {13561: b'id="queryShot"', 13563: b'.snip #card'}
FILES = {
    13550: 'actions.js',
    13557: 'native.js',
    13560: 'providers.js',
    13561: 'snip.html',
    13562: 'snip.js',
    13563: 'ui.css'
}


def unpack(buf):
    """Validate the pack index and split its resource payloads."""
    version, _, count, aliases = struct.unpack_from('<IBxxxHH', buf)
    if version != 5:
        raise ValueError('Expected Chromium DataPack v5')
    entries = [struct.unpack_from('<HI', buf, 12 + 6 * i) for i in range(count + 1)]
    header_size = 12 + 6 * (count + 1) + 4 * aliases
    if entries[0][1] != header_size or entries[-1] != (0, len(buf)):
        raise ValueError('Unexpected DataPack index')
    return buf[:header_size], {
        key: buf[pos:end]
        for (key, pos), (_, end) in zip(entries, entries[1:])
    }


def refresh(buf):
    """Replace the screenshot scripts and verify the rebuilt pack."""
    if hashlib.sha256(buf).hexdigest() != ORIGINAL:
        raise ValueError('Expected the unmodified Windows x64 request 8 browser')
    header, resources = unpack(buf)
    result = bytearray(header)
    originals = resources.copy()
    for number, name in FILES.items():
        marker = MARKERS.get(number, b'Helium fork contributors')
        if marker not in gzip.decompress(resources[number]):
            raise ValueError(name)
        resources[number] = gzip.compress((ROOT / name).read_bytes().replace(b'\r\n', b'\n'),
                                          mtime=0)
    for i, (key, data) in enumerate(resources.items()):
        struct.pack_into('<HI', result, 12 + 6 * i, key, len(result))
        result.extend(data)
    index_end = 12 + len(resources) * 6
    struct.pack_into('<HI', result, index_end, 0, len(result))
    rebuilt, check = unpack(result)
    if (check != resources or rebuilt[index_end + 6:] != header[index_end + 6:]
            or {key
                for key in check if check[key] != originals[key]} != set(FILES)):
        raise ValueError('Unexpected resource changes')
    print(f'Checked {len(check)} resources. Updated {list(FILES.values())}.')
    return result


if __name__ == '__main__':
    target = Path(sys.argv[1])
    built = refresh(target.read_bytes())
    temp = target.with_suffix('.pak.new')
    with temp.open('xb') as out:
        out.write(built)
    temp.replace(target)
    print(hashlib.sha256(built).hexdigest())
