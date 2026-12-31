import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {execFileSync} from 'node:child_process';
import {linkSync,mkdtempSync,mkdirSync,readFileSync,realpathSync,writeFileSync,rmSync,symlinkSync,existsSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const scratch=realpathSync(mkdtempSync(join(tmpdir(),'cteam-run-')));
process.env.CODEX_TEAMS_DATA=join(scratch,'state');
const {teamRun}=await import('../src/team-run.js');
const {ProjectStore,Registry}=await import('../src/db.js');
const {loadConfig,saveConfig}=await import('../src/config.js');
const {Orchestrator}=await import('../src/orchestrator.js');
after(()=>rmSync(scratch,{recursive:true,force:true}));
function fixture(){
 const root=mkdtempSync(join(scratch,'project-')),registry=new Registry();
 const app=new EventEmitter();
 app.request=async method=>{assert.equal(method,'account/read');return {account:{type:'chatgpt'}};};
 app.starts=0;app.start=async()=>{app.starts++;};app.stop=async()=>{};
 const orchestrator=new Orchestrator({registry,appServer:app});
 const request={project:root,objective:'Fix',criteria:['Tests pass'],lead:'Lead',idempotencyKey:'retry',
  roles:[{name:'Lead',purpose:'Plan',instructions:'Verify'},
   {name:'Manager',purpose:'Manage',instructions:'Assign',reportsTo:'Lead'},
   {name:'Worker',purpose:'Develop',instructions:'Test',permission:'inherit',reportsTo:'Manager'}]};
 const file=join(root,'.codex-teams','team.json');
 return {root,file,request,app,registry,orchestrator,run:(extra={})=>teamRun({...request,...extra},orchestrator)};
}

test('nested Git checkout, explicit non-Git directory, preview and aliases preserve identity',async()=>{
 const a=fixture(),b=fixture();
 execFileSync('git',['init','-q'],{cwd:a.root});
 const cwd=join(a.root,'nested');mkdirSync(cwd);
 const initial=a.registry.data(),files=readdirSync(process.env.CODEX_TEAMS_DATA,{recursive:true});
 const preview=await a.run({project:undefined,cwd,preview:true});
 assert.equal(preview.project.root,a.root);
 assert.deepEqual(preview.roles.map(a=>a.permission),['read-only','read-only','inherit']);
 assert.equal(a.app.starts,0);assert.equal(existsSync(a.file),false);assert.deepEqual(a.registry.data(),initial);
 assert.deepEqual(readdirSync(process.env.CODEX_TEAMS_DATA,{recursive:true}),files);
 const [first,second]=await Promise.all([a.run({project:undefined,cwd}),a.run()]);
 assert.equal(first.goalId,second.goalId);assert.equal(second.reused,true);assert.equal(a.app.starts,1);
 const other=await b.run();assert.notEqual(other.goalId,first.goalId);
 await assert.rejects(a.run({cwd:b.root}),/Conflicting/);
 const alias=mkdtempSync(join(scratch,'alias-'));a.registry.alias(a.root,alias);
 await assert.rejects(a.run({project:undefined,cwd:alias}),/Conflicting worktree/);
 const s=new ProjectStore(a.root,loadConfig(a.root));
 try{
  assert.equal(s.row('SELECT COUNT(*) AS n FROM goals').n,1);
  s.db.prepare("UPDATE goals SET status='paused'").run();
 }finally{s.close();}
 const saved=readdirSync(process.env.CODEX_TEAMS_DATA,{recursive:true});
 const replay=await teamRun({...a.request,preview:true,project:first.project.id},new Orchestrator({registry:a.registry,appServer:new EventEmitter()}));
 assert.equal(replay.status,'paused');assert.equal(replay.goalId,first.goalId);
 assert.deepEqual(readdirSync(process.env.CODEX_TEAMS_DATA,{recursive:true}),saved);
 for(const extra of [{criteria:['different']},{baseline:'HEAD'},{roles:a.request.roles.map((a,i)=>i===2?{...a,reportsTo:'Lead'}:a)}])
  await assert.rejects(a.run(extra),/payload conflict/);
});

test('invalid graph, missing context, symlink, login and stale setup never dispatch or initialize',async()=>{
 const f=fixture(),[lead,manager,worker]=f.request.roles;
 for(const roles of [[lead,lead],[lead,worker],[lead,{...manager,reportsTo:'Worker'},worker],[manager,worker],[lead,{name:'new'}],[{...lead,reportsTo:'Lead'}]])
  await assert.rejects(f.run({roles}));
 await assert.rejects(f.run({project:undefined}),/required/);
 await assert.rejects(f.run({project:undefined,cwd:f.root}),/absolute project/);
 assert.equal(f.app.starts,0);
 f.app.start=async()=>{throw new Error('login unavailable');};
 await assert.rejects(f.run(),/login unavailable/);assert.equal(existsSync(f.file),false);
 assert.equal(f.registry.find(f.root),undefined);
 const dir=join(f.root,'.codex-teams'),outside=mkdtempSync(join(scratch,'outside-'));
 symlinkSync(outside,dir);await assert.rejects(f.run(),/symlinks/);assert.deepEqual(readdirSync(outside),[]);
 rmSync(dir);mkdirSync(dir);
 const config=JSON.stringify({version:1,name:'manual',agents:[]});
 f.app.start=async()=>writeFileSync(f.file,config);
 await assert.rejects(f.run(),/changed during setup/);assert.equal(readFileSync(f.file,'utf8'),config);
});

test('customized roster keeps durable settings, snapshots only narrow permissions and change managers per goal',async()=>{
 const f=fixture();mkdirSync(join(f.root,'.codex-teams'));
 const source=JSON.stringify({version:1,name:'custom',limits:{turns:7},agents:[
  {name:'Lead',purpose:'Custom',instructions:'Keep me',permission:'read-only'},
  {name:'Worker',permission:'inherit',reportsTo:'Lead'},
  {name:'Disabled',enabled:false}]});
 writeFileSync(f.file,source);
 await f.run({preview:true});assert.equal(readFileSync(f.file,'utf8'),source);
 const [lead,manager,worker]=f.request.roles;
 await assert.rejects(f.run({roles:[{...lead,permission:'inherit'}]}),/escalation/);
 await assert.rejects(f.run({roles:[lead,{name:'Disabled',reportsTo:'Lead'}]}),/Disabled/);
 const first=await f.run({roles:[lead,manager,{...worker,permission:'read-only'}]});
 const roster=loadConfig(f.root);
 assert.equal(first.limits.turns,7);assert.equal(first.roles[2].reportsTo,'Manager');assert.equal(first.roles[2].permission,'read-only');
 assert.equal(roster.agents[0].instructions,'Keep me');assert.equal(roster.agents[1].reportsTo,roster.agents[0].id);
 assert.equal(roster.agents[1].permission,'inherit');assert.equal(roster.agents[2].enabled,false);
 const original=readFileSync(f.file,'utf8');
 const second=await f.run({idempotencyKey:'another',roles:[{name:roster.agents[0].id},{name:'Worker'}]});
 assert.equal(second.roles[1].reportsTo,'Lead');assert.equal(readFileSync(f.file,'utf8'),original);
 roster.agents[1].enabled=false;saveConfig(f.root,roster);
 const replay=await f.run({roles:[lead,manager,{...worker,permission:'read-only'}]});
 assert.equal(replay.goalId,first.goalId);assert.equal(replay.roles[2].reportsTo,'Manager');
 f.registry.mutate(data=>{data.projects.find(p=>p.root===f.root).inactive=true;});
 await assert.rejects(f.run(),/Inactive/);
});

test('interrupted registration reconciles matching config and rejects stale edits and key collisions',async()=>{
 for(const edit of [false,true]){
  const f=fixture(),register=f.registry.register;
  f.registry.register=()=>{throw new Error('simulated interruption');};
  await assert.rejects(f.run(),/interruption/);const source=readFileSync(f.file,'utf8');
  f.registry.register=register;
  await assert.rejects(f.run({objective:'Changed'}),/conflict/);
  if(edit){
   writeFileSync(f.file,source+' ');
   await assert.rejects(f.run(),/interrupted setup/);assert.equal(readFileSync(f.file,'utf8'),source+' ');
  }else{
   const goal=await f.run();assert.equal(goal.status,'queued');assert.equal((await f.run()).goalId,goal.goalId);
   assert.equal(readFileSync(f.file,'utf8'),source);
  }
 }
});

test('multiple writers require a valid committed baseline and explicit dirty-root acceptance',async()=>{
 const f=fixture(),roles=[...f.request.roles,{...f.request.roles[2],name:'Second'}];
 const git=(...args)=>execFileSync('git',args,{cwd:f.root});
 git('init','-q');
 await assert.rejects(f.run({roles}),/committed baseline/);
 git('-c','user.name=Tester','-c','user.email=test@example.com','commit','--allow-empty','-qm','base');
 writeFileSync(join(f.root,'dirty'),'untouched');
 await assert.rejects(f.run({roles}),/Dirty Git/);
 assert.equal(existsSync(f.file),false);
 assert.equal((await f.run({roles,baseline:'HEAD'})).baseline.accepted,true);
 assert.equal(readFileSync(join(f.root,'dirty'),'utf8'),'untouched');
});

test('nested worktree Git conflicts and stale registered symlinks cannot target another project',async()=>{
 const a=fixture(),b=fixture(),goal=await a.run();
 const alias=mkdtempSync(join(scratch,'worktree-'));a.registry.alias(a.root,alias);
 const nested=join(alias,'nested');mkdirSync(nested);execFileSync('git',['init','-q'],{cwd:nested});
 await assert.rejects(a.run({cwd:nested,project:undefined}),/Conflicting worktree/);
 rmSync(a.root,{recursive:true});symlinkSync(b.root,a.root);
 await assert.rejects(a.run({project:goal.project.id}),/root changed/);
 await assert.rejects(a.run({project:alias}),/root changed/);
 assert.equal(existsSync(b.file),false);
});

test('warm service refuses new work after logout but keeps retries and previews available',async()=>{
 const a=fixture(),b=fixture(),goal=await a.run();
 a.app.request=async()=>({account:null});
 assert.equal((await a.run()).goalId,goal.goalId);
 assert.equal((await teamRun({...b.request,preview:true},a.orchestrator)).status,'preview');
 await assert.rejects(teamRun(b.request,a.orchestrator),/ChatGPT login/);
 assert.equal(existsSync(b.file),false);assert.equal(a.registry.find(b.root),undefined);
});

test('real Git worktree resolves to owner and rejects a reused path with a different Git common directory',async()=>{
 const f=fixture(),alias=join(scratch,'managed-worktree');
 const git=(...args)=>execFileSync('git',args,{cwd:f.root});
 git('init','-q');
 git('-c','user.name=Tester','-c','user.email=test@example.com','commit','--allow-empty','-qm','base');
 git('worktree','add','-q','--detach',alias,'HEAD');
 const first=await f.run();
 f.registry.alias(f.root,alias);
 assert.equal((await f.run({cwd:alias,project:undefined})).goalId,first.goalId);
 git('worktree','remove',alias);git('init','-q',alias);
 await assert.rejects(f.run({cwd:alias,project:undefined}),/different project/);
});

test('interrupted link publication is readable but unrelated hardlinks remain invalid',async()=>{
 const f=fixture(),first=await f.run();
 const temp=f.file+'.11111111-2222-4333-8444-555555555555.tmp';
 linkSync(f.file,temp);
 assert.equal((await f.run({preview:true})).goalId,first.goalId);
 assert.equal(existsSync(temp),true);
 rmSync(temp);linkSync(f.file,join(f.root,'other'));
 await assert.rejects(f.run(),/hard link/);
});

test('broken nested Git metadata cannot dispatch into an initialized parent or explicit fallback',async()=>{
 const f=fixture();
 execFileSync('git',['init','-q'],{cwd:f.root});
 await f.run();
 const nested=join(f.root,'nested'),marker=join(nested,'.git');
 mkdirSync(nested);
 writeFileSync(marker,'gitdir: ../missing/worktrees/nested\n');
 const extra={idempotencyKey:'nested'};
 await assert.rejects(f.run({...extra,cwd:nested,project:undefined}),/Cannot verify Git root/);
 await assert.rejects(f.run({...extra,project:nested}),/Cannot verify Git root/);
 rmSync(marker);mkdirSync(marker);
 await assert.rejects(f.run({...extra,project:nested}),/Cannot verify Git root/);
 assert.equal(existsSync(join(nested,'.codex-teams')),false);
 const s=new ProjectStore(f.root,loadConfig(f.root));
 try{assert.equal(s.row('SELECT COUNT(*) AS n FROM goals').n,1);}finally{s.close();}
});
