#!/bin/zsh
set -eu
cd "${0:A:h:h}"
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
export CODEX_TEAMS_DATA="$HOME/Library/Application Support/codex-teams-standalone"
export CODEX_TEAMS_PORT=47832
export CODEX_BIN="$PWD/runtime/node_modules/.bin/codex"
[[ -f Workspace/.codex-teams/team.json && -x "$CODEX_BIN" ]] || { echo "Missing standalone Workspace or bundled Codex runtime."; exit 1; }
cd Workspace
if (( $# )); then
  case "$1" in
    status|roster|goal|reopen|message|tasks|notes|conversations|interrupt|pause|resume|stop|approvals|recovery|participant|config|init)
      exec node ../src/cli.js "$@" ;;
    *) echo "Run without arguments to start the dashboard, or pass a project command such as status."; exit 1 ;;
  esac
fi
cd ..
exec node --input-type=module <<'JS'
import {spawn} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {Registry} from './src/db.js';
import {createService} from './src/service.js';
const registry=new Registry();
const workspace=realpathSync('Workspace');
if(!registry.find(workspace))registry.register(workspace);
const service=await createService({registry});
const stop=async()=>{await service.close();process.exit();};
process.once('SIGINT',stop);
process.once('SIGTERM',stop);
service.server.once('shutdown',stop);
console.log('Keep this window open while the team runs. Press Control-C to stop.');
const dashboard=spawn(process.execPath,['src/cli.js','dashboard'],{stdio:['ignore','ignore','inherit']});
dashboard.on('exit',code=>{if(code!==0)stop();});
JS
