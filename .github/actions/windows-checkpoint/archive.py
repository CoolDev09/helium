# Copyright 2026 Helium fork contributors.
# Distributed under the terms of the GPL-3.0 license.
"""Stream a Windows build tree without retaining a full archive or file index."""

import os
import shutil
import stat
import sys
import tarfile
from decimal import Decimal


BUFFER = 128 * 1024
NS = 1_000_000_000


def local(name):
    path = os.path.abspath(name)
    return '\\\\?\\' + path if os.name == 'nt' else path


def report(count):
    if count % 50_000 == 0:
        print(f'Processed {count:,} entries', file=sys.stderr, flush=True)


class ExternalLink(ValueError):
    """The link points to a runner-local path outside src."""


def link_target(name, destination):
    """Rebase internal Windows links without opening the referenced files."""
    if os.name == 'nt':
        destination = destination.removeprefix('\\\\?\\')
    parent = os.path.abspath(os.path.dirname(name))
    root = os.path.abspath('src')
    full = os.path.normpath(os.path.join(parent, destination))
    # commonpath raises ValueError between drives (including UNC shares).
    try:
        common = os.path.commonpath([root, full])
    except ValueError as exc:
        raise ExternalLink(f'Link is on another volume: {name}') from exc
    if os.path.normcase(common) != os.path.normcase(root):
        raise ExternalLink(f'Link leaves the build tree: {name}')
    if ':' in os.path.splitdrive(full)[1]:
        raise ValueError(f'Invalid link target: {name}')
    return os.path.relpath(full, parent).replace(os.sep, '/')


def save(target):
    count = 0

    def visit(name, path, meta):
        nonlocal count
        info = tarfile.TarInfo(name)
        info.mode = stat.S_IMODE(meta.st_mode)
        # Preserve NTFS timestamps without a round trip through floating point.
        info.mtime, fraction = divmod(meta.st_mtime_ns, NS)
        if fraction:
            info.pax_headers['mtime'] = format(Decimal(meta.st_mtime_ns) / NS, 'f')
        junction = getattr(meta, 'st_reparse_tag', 0) == getattr(
            stat, 'IO_REPARSE_TAG_MOUNT_POINT', -1)
        if stat.S_ISLNK(meta.st_mode) or junction:
            info.type = tarfile.SYMTYPE
            try:
                info.linkname = link_target(name, os.readlink(path))
            except ExternalLink:
                # Output can contain links to temporary logs on the current VM.
                # Don't open or recreate those paths. Keep source and restore strict.
                if target != 'src/out' or name == target:
                    raise
                print(f'Omitting runner-local output link: {name}', file=sys.stderr)
                return
            if junction or getattr(meta, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_DIRECTORY:
                info.pax_headers['HELIUM.directory'] = '1'
            archive.addfile(info)
        elif stat.S_ISDIR(meta.st_mode):
            info.type = tarfile.DIRTYPE
            archive.addfile(info)
        elif stat.S_ISREG(meta.st_mode):
            info.size = meta.st_size
            with open(path, 'rb') as source:
                archive.addfile(info, source)
        else:
            raise ValueError(f'Unsupported build entry: {name}')
        # In Python 3.12 even streaming tar writers keep a TarInfo per entry.
        archive.members.clear()
        count += 1
        report(count)
        if info.isdir():
            with os.scandir(path) as entries:
                for entry in entries:
                    child = name + '/' + entry.name
                    if target == 'src' and child == 'src/out':
                        continue
                    # Windows directory listings can cache old sizes and timestamps.
                    child_meta = os.lstat(entry.path)
                    visit(child, entry.path, child_meta)

    with tarfile.open(fileobj=sys.stdout.buffer, mode='w|', format=tarfile.PAX_FORMAT,
                      bufsize=BUFFER, copybufsize=BUFFER) as archive:
        visit(target, local(target), os.lstat(local(target)))
    return count


def restore(target):
    count = 0
    directories = {}
    links = []
    if target == 'src/out':
        os.makedirs(local('src'), exist_ok=True)
    with tarfile.open(fileobj=sys.stdin.buffer, mode='r|', bufsize=BUFFER) as archive:
        while (entry := archive.next()) is not None:
            archive.members.clear()
            name = entry.name
            if (not (name == target or name.startswith(target + '/'))
                    or (target == 'src' and (name == 'src/out' or name.startswith('src/out/')))
                    or ':' in name or '\\' in name
                    or any(part in ('', '.', '..') for part in name.split('/'))):
                raise ValueError(f'Invalid checkpoint path: {name}')
            path = local(name)
            stamp = int(Decimal(entry.pax_headers.get('mtime', str(entry.mtime))) * NS)
            if entry.isdir():
                os.mkdir(path)
                directories[path] = stamp
            elif entry.issym():
                links.append((name, link_target(name, entry.linkname),
                              entry.pax_headers.get('HELIUM.directory') == '1'))
            elif entry.isreg():
                with archive.extractfile(entry) as source, open(path, 'xb') as dest:
                    shutil.copyfileobj(source, dest, BUFFER)
                os.utime(path, ns=(stamp, stamp))
            else:
                raise ValueError(f'Unexpected checkpoint entry: {name}')
            count += 1
            report(count)
    # Drain any final record padding before the parent closes the pipe.
    while sys.stdin.buffer.read(BUFFER):
        pass
    # Require a parent created by this extraction. Windows realpath can expand
    # the runner's short temp path, so compare names from the same archive.
    for name, destination, is_dir in links:
        if local(os.path.dirname(name)) not in directories:
            raise ValueError(f'Unexpected link parent: {name}')
        os.symlink(destination.replace('/', os.sep), local(name), target_is_directory=is_dir)
    for path, stamp in reversed(directories.items()):
        os.utime(path, ns=(stamp, stamp))
    return count


if __name__ == '__main__':
    mode, root = sys.argv[1:]
    if root not in ('src', 'src/out') or mode not in ('save', 'restore'):
        raise SystemExit('Unknown checkpoint operation')
    total = save(root) if mode == 'save' else restore(root)
    print(f'{mode} {root}: {total:,} entries', file=sys.stderr)
