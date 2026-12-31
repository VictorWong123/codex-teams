#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
echo "Preparing Codex Teams. First setup downloads the pinned dependencies from npm."
node --input-type=module <<'JS'
import {execFileSync} from 'node:child_process';
import {copyFileSync,existsSync,mkdtempSync,renameSync,rmSync} from 'node:fs';
import {join} from 'node:path';
const [major, minor] = process.versions.node.split('.').map(Number);
if (process.platform !== 'darwin' || process.arch !== 'arm64' || major < 22 || (major === 22 && minor < 22))
  throw new Error('Use Apple silicon Node.js 22.22 or newer on macOS.');
for (const folder of ['.', 'runtime']) {
  const target = join(folder, 'node_modules');
  if (existsSync(target)) continue;
  const stage = mkdtempSync(join(folder, '.team-setup-'));
  try {
    for (const name of ['package.json','package-lock.json'])
      copyFileSync(join(folder, name), join(stage, name));
    execFileSync('npm', ['ci','--ignore-scripts','--omit=dev','--include=optional','--no-audit','--no-fund'], {cwd:stage, stdio:'inherit'});
    if (folder === 'runtime' && execFileSync(join(stage,'node_modules/.bin/codex'), ['--version'], {encoding:'utf8'}).trim() !== 'codex-cli 0.163.0')
      throw new Error('Codex runtime version mismatch.');
    renameSync(join(stage, 'node_modules'), target);
  } finally {
    rmSync(stage, {recursive:true, force:true});
  }
}
await import('./src/service.js');
if (execFileSync('./runtime/node_modules/.bin/codex', ['--version'], {encoding:'utf8'}).trim() !== 'codex-cli 0.163.0')
  throw new Error('Codex runtime version mismatch.');
console.log('Setup complete. Open scripts → Team Dashboard.command.');
JS
