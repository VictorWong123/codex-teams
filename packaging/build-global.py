"""Create the compact global installer from a named Git commit, never the worktree."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent.parent
APP = [
    'package.json', 'package-lock.json', 'src', 'public', 'scripts/verify-install.mjs',
    '.agents/skills/codex-teams/SKILL.md', 'plugins/codex-teams-native',
    'LICENSE', 'README.md', 'SECURITY.md', 'PROTOCOL.md', 'CLOUD.md',
    'VALIDATION.md', 'RELEASE_CHECKLIST.md',
]
RUNTIME = ['packaging/mac/runtime/' + path for path in (
    'package.json', 'package-lock.json', 'LICENSE-2.0.txt')]
INSTALLER = ['packaging/global/' + path for path in (
    'Install.command', 'install.mjs', 'Start Here.txt')]


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def build(revision, output):
    commit = git('rev-parse', '--verify', '--end-of-options', revision + '^{commit}').decode().strip()
    archive = git('archive', '--format=tar', commit, '--', *APP, *RUNTIME, *INSTALLER)
    files = {}
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        for entry in tar:
            if entry.isdir():
                continue
            if not entry.isfile() or entry.name.startswith('/') or '..' in entry.name.split('/'):
                raise ValueError('Unexpected archive member ' + entry.name)
            if entry.name in INSTALLER:
                name = Path(entry.name).name
            elif entry.name in RUNTIME:
                name = 'package/runtime/' + Path(entry.name).name
            else:
                name = 'package/' + entry.name
            files[name] = tar.extractfile(entry).read()
    version = json.loads(files['package/package.json'])['version']
    if not re.fullmatch(r'[0-9A-Za-z.-]+', version):
        raise ValueError('Invalid package version')
    manifest = {k[8:]: hashlib.sha256(v).hexdigest() for k, v in files.items() if k.startswith('package/')}
    files['manifest.json'] = (json.dumps({'commit': commit, 'files': manifest}, sort_keys=True, indent=2) + '\n').encode()
    output.mkdir(parents=True, exist_ok=True)
    path = output / f'Codex-Teams-Global-v{version}.zip'
    checksum = path.with_suffix('.zip.sha256')
    if checksum.exists():
        raise FileExistsError(checksum)
    with ZipFile(path, 'x') as bundle:
        for name, data in sorted(files.items()):
            # Fixed timestamps, modes and order make repeated builds deterministic.
            info = ZipInfo('Codex Teams Global/' + name)
            info.create_system = 3
            mode = 0o755 if name in ('Install.command', 'package/src/cli.js', 'package/src/mcp.js') else 0o644
            info.external_attr = (0o100000 | mode) << 16
            bundle.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    with checksum.open('x') as out:
        out.write(hashlib.sha256(path.read_bytes()).hexdigest() + '  ' + path.name + '\n')
    print(commit, path, checksum, sep='\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('commit')
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    build(args.commit, args.output)
