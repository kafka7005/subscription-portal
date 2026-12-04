import importlib.util
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

scripts = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('install_backend', scripts / 'install-backend.py')
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class BackendInstallation(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.bot = root / 'bot'
        (self.bot / 'modules').mkdir(parents=True)
        self.source = root / 'source'
        (self.source / 'staff').mkdir(parents=True)
        for name in ('api.py', '__init__.py', 'router.py', 'staff/module_updates.py'):
            (self.source / name).write_text('# fixture')
        (self.source / 'VERSION').write_text('1.0.0')
        (self.source / 'asset.bin').write_bytes(b'\x00\xff')
        subprocess.run(['git', 'init', '--quiet'], cwd=self.source, check=True)
        subprocess.run(['git', 'add', '.'], cwd=self.source, check=True)
        self.verified = []
        self.restart = Mock()
        def verify(config, expected):
            self.assertEqual((self.live / 'VERSION').read_text().strip(), expected)
            self.verified.append(expected)
            if expected == '3.0.0':
                raise RuntimeError('unhealthy release')
        if sys.platform.startswith('linux'):
            sys.path.insert(0, str(installer.ROOT / 'ops/module-updater'))
            import worker
            exchange, version = worker.exchange, worker.version
        else:
            # renameat2 is Linux-only. Exercise the same swap on fixture directories.
            def exchange(a, b):
                tmp = b.with_name('temp')
                a.rename(tmp)
                b.rename(a)
                tmp.rename(b)
            version = str.strip
        self.updater = SimpleNamespace(exchange=exchange, version=version, restart_and_verify=verify)
        self.live = self.bot / 'modules' / installer.NAME

    def install(self, backup=None):
        return installer.install(self.source, self.bot, {'unit':'example.service','port':3004},
                                 self.updater, self.restart, backup)

    def test_install_upgrade_and_restore_without_touching_frontend(self):
        other = self.bot / 'modules' / 'another-module'
        other.mkdir()
        self.assertIsNone(self.install())
        self.assertEqual((self.live / 'asset.bin').read_bytes(), b'\x00\xff')
        local = self.live / 'operator.conf'
        local.write_bytes(b'custom settings')
        local.chmod(0o640)
        original = local.stat()
        (self.source / 'VERSION').write_text('2.0.0')
        backup = self.install()
        self.assertFalse(local.exists())
        self.assertEqual((backup / installer.NAME / 'VERSION').read_text(), '1.0.0')
        self.install(backup)
        self.assertEqual(local.read_bytes(), b'custom settings')
        self.assertEqual(local.stat().st_mode, original.st_mode)
        self.assertEqual(local.stat().st_ino, original.st_ino)
        self.assertEqual((backup / installer.NAME / 'VERSION').read_text(), '2.0.0')
        self.assertEqual(self.verified, ['1.0.0', '2.0.0', '1.0.0'])
        self.assertEqual(set(self.live.parent.iterdir()), {other, self.live})

    def test_failed_upgrade_restores_previous_module_and_reloads_bot(self):
        self.install()
        (self.source / 'VERSION').write_text('3.0.0')
        with self.assertRaisesRegex(RuntimeError, 'unhealthy'):
            self.install()
        self.assertEqual(self.verified, ['1.0.0', '3.0.0', '1.0.0'])
        self.assertEqual((self.live / 'VERSION').read_text(), '1.0.0')

    def test_failed_restore_preserves_both_directories(self):
        self.install()
        (self.source / 'VERSION').write_text('2.0.0')
        backup = self.install()
        saved = backup / installer.NAME
        (saved / 'VERSION').write_text('3.0.0')
        (saved / 'extra.json').write_text('{}')
        before = self.live.stat().st_ino, saved.stat().st_ino
        with self.assertRaisesRegex(RuntimeError, 'unhealthy'):
            self.install(backup)
        self.assertEqual((self.live / 'VERSION').read_text(), '2.0.0')
        self.assertEqual((saved / 'extra.json').read_text(), '{}')
        self.assertEqual((self.live.stat().st_ino, saved.stat().st_ino), before)

    def test_failed_first_install_restores_bot_with_no_module(self):
        (self.source / 'VERSION').write_text('3.0.0')
        with self.assertRaisesRegex(RuntimeError, 'unhealthy'):
            self.install()
        self.assertFalse(self.live.exists())
        self.restart.assert_called_once_with('example.service')

    def test_broken_source_stops_before_changing_existing_installation(self):
        self.install()
        (self.source / 'api.py').write_text('(')
        with self.assertRaises(SyntaxError):
            self.install()
        self.assertEqual((self.live / 'api.py').read_text(), '# fixture')
        self.assertEqual(self.verified, ['1.0.0'])

    def test_command_installs_the_checked_out_module_without_frontend(self):
        state = self.bot.parent / 'updater'
        self.updater.BASE = state
        modules = {'worker': self.updater}
        if sys.platform == 'win32':
            modules['fcntl'] = SimpleNamespace(LOCK_EX=2, flock=Mock())
        argv = ['install-backend.py', str(self.bot), 'example.service', '3004']
        run = subprocess.run
        systemctl = Mock()
        def fake_systemctl(args, **kwargs):
            return (systemctl if args[0] == 'systemctl' else run)(args, **kwargs)
        with patch.dict(sys.modules, modules), patch.object(sys, 'argv', argv), \
                patch('os.umask'), patch('subprocess.run', fake_systemctl):
            installer.main()
        systemctl.assert_called_once_with(['systemctl', 'is-active', '--quiet', 'example.service'], check=True)
        shipped = installer.ROOT / 'bot-module' / installer.NAME
        self.assertEqual(self.verified, [(shipped / 'VERSION').read_text().strip()])
        tracked = os.fsdecode(subprocess.check_output(['git', 'ls-files', '-z', '--', '.'], cwd=shipped))
        expected = set(filter(None, tracked.split('\0')))
        actual = {p.relative_to(self.live).as_posix() for p in self.live.rglob('*') if p.is_file()}
        self.assertEqual(actual, expected)
        for name in expected:
            self.assertEqual((self.live / name).read_bytes(), (shipped / name).read_bytes())


if __name__ == '__main__':
    unittest.main()
