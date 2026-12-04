#!/usr/bin/env python3
"""Install the public API module in an existing SoloBot installation."""
import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NAME = 'portal_custom_api'


def prepare(source, dest):
    dest.mkdir(mode=0o755)
    files = subprocess.check_output(['git', 'ls-files', '-z', '--', '.'], cwd=source)
    for name in filter(None, os.fsdecode(files).split('\0')):
        path = source / name
        if not path.is_file() or path.resolve() != path:
            raise ValueError(f'Expected a regular tracked module file: {name}')
        data = path.read_bytes()
        if path.suffix == '.py':
            compile(data, name, 'exec')
        target = dest / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    for name in ('__init__.py', 'api.py', 'router.py', 'staff/module_updates.py', 'VERSION'):
        if not (dest / name).is_file():
            raise ValueError(f'Module file missing: {name}')


def install(source, bot, config, updater, restart_bot, backup=None):
    modules = bot / 'modules'
    live = modules / NAME
    if not modules.is_dir() or live.is_symlink() or (live.exists() and not live.is_dir()):
        raise ValueError(f'Expected a bot modules directory and a regular module path: {live}')
    if modules.stat().st_dev != bot.stat().st_dev:
        raise ValueError('The bot directory and modules must be on the same filesystem for atomic installation.')
    old = updater.version((live / 'VERSION').read_text()) if live.exists() else None
    if backup is not None and not old:
        raise ValueError('Restoring a backup requires a currently installed module.')
    work = backup if backup is not None else Path(tempfile.mkdtemp(prefix='.portal-backend-', dir=bot))
    stage = work / NAME
    try:
        if backup is None:
            prepare(source, stage)
        elif stage.is_symlink() or not stage.is_dir():
            raise ValueError('Backup does not contain a regular module directory.')
        new = updater.version((stage / 'VERSION').read_text())
    except BaseException:
        if backup is None:
            shutil.rmtree(work)
        raise

    try:
        if old:
            print(f'Previous module will be available at {work}', flush=True)
            updater.exchange(live, stage)
        else:
            stage.rename(live)
    except OSError:
        if backup is None:
            shutil.rmtree(work)
        raise
    try:
        updater.restart_and_verify(config, new)
    except BaseException:
        print('Activation failed. Restoring the previous installation.', file=sys.stderr, flush=True)
        if old:
            updater.exchange(live, stage)
            updater.restart_and_verify(config, old)
        else:
            live.rename(stage)
            restart_bot(config['unit'])
        if backup is None:
            shutil.rmtree(work)
        raise
    if not old:
        work.rmdir()
    print(f'Loaded {NAME} {new}')
    return work if old else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bot_dir', type=Path, help='directory containing the bot modules/ directory')
    parser.add_argument('unit', help='systemd service for this bot, for example bot.service')
    parser.add_argument('port', type=int, help='local HTTP port of the bot API')
    parser.add_argument('--restore', type=Path, metavar='BACKUP', help='restore a backup directory printed by this installer')
    args = parser.parse_args()
    if not re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9_@.-]*\.service', args.unit) or not 1 <= args.port <= 65535:
        parser.error('Expected a systemd .service name and port 1..65535')
    bot = args.bot_dir.resolve(strict=True)
    source = ROOT / 'bot-module' / NAME
    backup = None
    if args.restore:
        backup = args.restore.resolve(strict=True)
        if backup.parent != bot or not backup.name.startswith('.portal-backend-'):
            parser.error('Select a backup directory printed for this bot')
    # Share the lock and the exact activation/health checks of the optional updater.
    import fcntl
    sys.path.insert(0, str(ROOT / 'ops' / 'module-updater'))
    import worker
    subprocess.run(['systemctl', 'is-active', '--quiet', args.unit], check=True)
    os.umask(0o022)
    worker.BASE.mkdir(mode=0o711, exist_ok=True)
    with (worker.BASE / 'worker.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if (worker.BASE / 'private/transaction.json').exists() or (worker.BASE / 'inbox/request').exists():
            parser.error('The module updater has a pending transaction. Finish it before manual installation.')
        def restart_bot(unit):
            subprocess.run(['systemctl', 'restart', unit], check=True, timeout=90)
            subprocess.run(['systemctl', 'is-active', '--quiet', unit], check=True)
        install(source, bot, {'unit': args.unit, 'port': args.port}, worker, restart_bot, backup)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, SyntaxError, RuntimeError, subprocess.SubprocessError) as error:
        sys.exit(f'Installation failed: {error}')
