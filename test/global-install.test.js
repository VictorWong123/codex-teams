import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,realpathSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {checkFresh,copyPackage} from '../packaging/global/install.mjs';

function fixture(t){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'teams installer ')));
 t.after(()=>rmSync(dir,{force:true,recursive:true}));
 return dir;
}

test('global installer protects existing CLI, skills, state and LaunchAgent even after preparation',t=>{
 const home=fixture(t),env={PATH:join(home,'bin')};
 const target=checkFresh(home,'darwin',env);
 assert.equal(target,join(home,'.local/share/codex-teams-global'));
 mkdirSync(target,{recursive:true});
 assert.throws(()=>checkFresh(home,'darwin',env),/Existing/);
 for(const [platform,path] of [
  ['darwin','Library/LaunchAgents/com.codex-teams.service.plist'],
  ['darwin','Library/Application Support/codex-teams'],
  ['linux','.local/state/codex-teams'],
  ['linux','.codex/skills/codex-teams'],
  ['linux','.local/bin/cteam'],
  ['linux','bin/codex-teams']
 ]){
  const file=join(home,path);
  mkdirSync(file,{recursive:true});
  assert.throws(()=>checkFresh(home,platform,env,{prepared:true}),/Existing/);
  rmSync(file,{recursive:true});
 }
});

test('global installer rejects custom roots and linked config without replacing it',t=>{
 const home=fixture(t),env={PATH:''};
 for(const name of ['CODEX_HOME','CODEX_BIN','CODEX_TEAMS_PORT','CODEX_TEAMS_DATA'])
  assert.throws(()=>checkFresh(home,'linux',{...env,[name]:'other'}),/default Codex home/);
 mkdirSync(join(home,'.codex'));
 const source=join(home,'source');
 writeFileSync(source,'sentinel');
 symlinkSync(source,join(home,'.codex/config.toml'));
 assert.throws(()=>checkFresh(home,'linux',env),/linked/);
 assert.equal(readFileSync(source,'utf8'),'sentinel');
});

test('global installer copies only manifest files and rejects tampering or traversal',t=>{
 const bundle=fixture(t),target=fixture(t),source=join(bundle,'package');
 mkdirSync(source);
 const digest=createHash('sha256').update('original').digest('hex');
 const manifest=path=>writeFileSync(join(bundle,'manifest.json'),JSON.stringify({commit:'fixture',files:{[path]:digest}}));
 manifest('../outside');
 assert.throws(()=>copyPackage(bundle,target),/Invalid package path/);
 manifest('src/cli.js');
 mkdirSync(join(source,'src'));
 const file=join(source,'src/cli.js');
 writeFileSync(file,'edited');
 assert.throws(()=>copyPackage(bundle,target),/Package changed/);
 writeFileSync(file,'original');
 copyPackage(bundle,target);
 assert.equal(readFileSync(join(target,'src/cli.js'),'utf8'),'original');
 assert.equal(readFileSync(join(target,'SOURCE_COMMIT'),'utf8'),'fixture\n');
});
