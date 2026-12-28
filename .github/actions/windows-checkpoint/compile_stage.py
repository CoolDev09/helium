# Copyright 2026 Helium fork contributors.
# Distributed under the terms of the GPL-3.0 license.
"""Compile a checkpointed Windows stage, prioritizing the assistant when possible."""

import os
from pathlib import Path
import re
import subprocess
import sys
import time


SOURCES = (
    'chrome/browser/ui/views/frame/helium_assistant.cc',
    'chrome/browser/ui/views/frame/browser_view.cc',
    'chrome/browser/ui/webui/chrome_web_ui_configs.cc',
    'chrome/browser/ui/views/toolbar/toolbar_view.cc',
    'chrome/browser/renderer_context_menu/render_view_context_menu.cc',
    'chrome/browser/ui/browser_ui_prefs.cc',
    'chrome/browser/extensions/api/settings_private/prefs_util.cc',
    'chrome/browser/ui/views/omnibox/omnibox_view_views.cc',
    'chrome/browser/ui/omnibox/omnibox_edit_model.cc',
    'chrome/browser/ui/views/location_bar/location_bar_view.cc',
    # These consumers of Manifest were affected by retiring the component.
    'extensions/browser/ui_util.cc',
    'extensions/browser/api/management/management_api.cc',
    'chrome/browser/extensions/api/developer_private/extension_info_generator.cc',
)


def assistant_objects(source_tree, deadline):
    """Only object discovery is optional. A compiler failure must stop the build."""
    root = Path(source_tree).resolve()
    # Windows resolves CreateProcess's executable in the caller's directory
    # before applying cwd. The packaging scripts run one level above build/.
    executable = root / 'buildtools' / 'win' / 'gn.exe'
    if not executable.is_file():
        print(f'Optional GN lookup unavailable at {executable}.')
        return []
    objects = set()
    for name in SOURCES:
        remaining = deadline - time.monotonic()
        if remaining < 15:
            break
        try:
            result = subprocess.run(
                [str(executable), 'outputs', r'out\Default', '//' + name],
                cwd=root, env=dict(os.environ, DEPOT_TOOLS_WIN_TOOLCHAIN='0'),
                timeout=min(45, remaining - 5), text=True, errors='replace',
                capture_output=True, check=False)
        except (OSError, subprocess.TimeoutExpired) as exc:
            print(f'Optional GN lookup stopped: {exc}')
            break
        if result.returncode:
            print(f'GN lookup failed for {name} ({result.returncode}). '
                  f'{(result.stderr or result.stdout).strip()[:300]}')
            continue
        for line in result.stdout.splitlines():
            match = re.search(r'(?:^|/)(obj/[^ ]+\.obj)$', line.strip().replace('\\', '/'))
            if match:
                objects.add(match.group(1))
    return sorted(objects)


def compile_stage(gn, seconds):
    deadline = time.monotonic() + seconds

    def build(targets):
        gn.autoninja(targets, jobs=3, timeout=max(1, int(deadline - time.monotonic())))

    marker = gn.OUT_DIR / 'helium-native-priority-complete'
    if not marker.exists():
        targets = assistant_objects(gn.SOURCE_TREE, deadline)
        if targets:
            print('Building native assistant first', targets)
            build(targets)
        else:
            print('Using the standard release targets, including the native assistant.')
        # An interrupted priority build exits with 42 before reaching this line.
        marker.touch()
    build(gn.RELEASE_TARGETS)


if __name__ == '__main__':
    # The workflow sets the working directory to the pinned helium-windows checkout.
    sys.path.insert(0, str(Path.cwd()))
    from scripts import gn

    compile_stage(gn, int(sys.argv[1]))
