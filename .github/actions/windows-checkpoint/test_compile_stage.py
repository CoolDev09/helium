# Copyright 2026 Helium fork contributors.
# Distributed under the terms of the GPL-3.0 license.

from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from compile_stage import compile_stage


class TestCompileStage(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='helium runner ')
        self.addCleanup(temp.cleanup)
        root = Path(temp.name) / 'build' / 'src'
        self.exe = root / 'buildtools' / 'win' / 'gn.exe'
        self.exe.parent.mkdir(parents=True)
        self.exe.touch()
        out = root / 'out' / 'Default'
        out.mkdir(parents=True)
        self.gn = SimpleNamespace(SOURCE_TREE=root, OUT_DIR=out,
                                  RELEASE_TARGETS=('chrome', 'setup'), autoninja=Mock())
        mock = patch('compile_stage.subprocess.run')
        self.run_gn = mock.start()
        self.addCleanup(mock.stop)
        self.run_gn.return_value = subprocess.CompletedProcess(
            [], 0, 'out/Default/obj/frame/helium_assistant.obj\n', '')

    def test_absolute_executable_and_resume(self):
        compile_stage(self.gn, 300)
        self.assertTrue(self.run_gn.called)
        for args, kwargs in self.run_gn.call_args_list:
            # RUNNER~1 and runneradmin can name the same Windows account folder.
            self.assertTrue(Path(args[0][0]).samefile(self.exe))
            self.assertTrue(Path(args[0][0]).is_absolute())
            self.assertTrue(Path(kwargs['cwd']).samefile(self.gn.SOURCE_TREE))
        self.run_gn.reset_mock()
        compile_stage(self.gn, 7200)
        self.run_gn.assert_not_called()
        self.assertEqual([call.args[0] for call in self.gn.autoninja.call_args_list],
                         [['obj/frame/helium_assistant.obj'], self.gn.RELEASE_TARGETS,
                          self.gn.RELEASE_TARGETS])

    def test_extension_consumers_are_compiled_early(self):
        self.run_gn.side_effect = lambda args, **kw: subprocess.CompletedProcess(
            args, 0, 'obj/test/' + Path(args[-1]).stem + '.obj\n', '')
        compile_stage(self.gn, 300)
        queries = {call.args[0][-1] for call in self.run_gn.call_args_list}
        self.assertIn('//chrome/browser/ui/views/frame/helium_assistant.cc', queries)
        self.assertIn('//extensions/browser/ui_util.cc', queries)
        self.assertIn('//extensions/browser/api/management/management_api.cc', queries)
        self.assertIn('//chrome/browser/extensions/api/developer_private/extension_info_generator.cc',
                      queries)
        priority = self.gn.autoninja.call_args_list[0].args[0]
        for name in ('ui_util', 'management_api', 'extension_info_generator'):
            self.assertIn(f'obj/test/{name}.obj', priority)

    def check_fallback(self):
        compile_stage(self.gn, 300)
        self.gn.autoninja.assert_called_once()
        args, kwargs = self.gn.autoninja.call_args
        self.assertEqual(args[0], self.gn.RELEASE_TARGETS)
        self.assertLessEqual(kwargs['timeout'], 300)
        self.assertGreater(kwargs['timeout'], 0)

    def test_missing_binary(self):
        self.exe.unlink()
        self.check_fallback()
        self.run_gn.assert_not_called()

    def test_windows_process_error(self):
        self.run_gn.side_effect = FileNotFoundError(2, 'WinError 2')
        self.check_fallback()

    def test_lookup_timeout(self):
        self.run_gn.side_effect = subprocess.TimeoutExpired('gn', 45)
        self.check_fallback()

    def test_nonzero_lookup(self):
        self.run_gn.return_value = subprocess.CompletedProcess([], 1, '', 'unknown input')
        self.check_fallback()

    def test_compiler_error_propagates(self):
        self.gn.autoninja.side_effect = subprocess.CalledProcessError(1, 'autoninja')
        with self.assertRaises(subprocess.CalledProcessError):
            compile_stage(self.gn, 300)

    def test_interrupted_priority_build_resumes(self):
        self.gn.autoninja.side_effect = SystemExit(42)
        with self.assertRaises(SystemExit) as caught:
            compile_stage(self.gn, 300)
        self.assertEqual(caught.exception.code, 42)
        self.run_gn.reset_mock()
        self.gn.autoninja.side_effect = None
        compile_stage(self.gn, 7200)
        self.assertTrue(self.run_gn.called)


if __name__ == '__main__':
    unittest.main()
