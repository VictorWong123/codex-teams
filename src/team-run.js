import {spawnSync} from 'node:child_process';
import {existsSync, lstatSync, mkdirSync, realpathSync, statSync} from 'node:fs';
import {basename, dirname, isAbsolute, join, sep} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {z} from 'zod';
import {validateConfig, saveConfig, configSource} from './config.js';
import {ProjectStore} from './db.js';
import {DATA_DIR} from './constants.js';
import {revision, sourceBaseline} from './workflows.js';
import {id, json, now, projectId} from './util.js';
import {queueReason} from './queries.js';

const ref=z.string().trim().min(1).max(100);
const text=z.string().trim().min(1).max(100000);
export const teamRunSchema=z.object({
 cwd:z.string().refine(isAbsolute,'Supply absolute caller cwd').optional(),
 project:z.string().min(1).optional().describe('Absolute project directory or registered project ID'),
 objective:text, criteria:z.array(text).min(1).max(100), lead:ref,
 roles:z.array(z.object({
  name:ref.describe('Existing name or ID, or new role name'),
  purpose:text.optional(), instructions:text.optional(),
  permission:z.enum(['read-only','inherit']).optional(),
  reportsTo:ref.nullable().optional().describe('Selected manager name or ID. Omit for lead.')
 }).strict()).min(1).max(100),
 idempotencyKey:z.string().trim().min(1).max(256),
 baseline:z.literal('HEAD').optional(), preview:z.boolean().optional()
}).strict();

function directory(path){
 if(!isAbsolute(path)||!statSync(path).isDirectory())throw new Error('Expected an absolute project directory');
 return realpathSync(path);
}
function gitRoot(path){
 const result=spawnSync('git',['rev-parse','--show-toplevel'],{cwd:path,encoding:'utf8',timeout:5000,env:{...process.env,LC_ALL:'C'}});
 const absent=result.status===128&&/^fatal: not a git repository \(or any (?:of the parent directories\): \.git|parent up to mount point )/.test(result.stderr);
 if(result.error||result.status!==0&&!absent)throw new Error('Cannot verify Git root. Check Git, ownership and worktree metadata');
 const root=absent?null:directory(result.stdout.replace(/\n$/,''));
 if(root&&path!==root&&!path.startsWith(root+sep))throw new Error('Conflicting Git root');
 // Git can skip a broken metadata directory and return the parent repository.
 for(let current=path;current!==root;current=dirname(current)){
  if(lstatSync(join(current,'.git'),{throwIfNoEntry:false}))throw new Error('Cannot verify Git root across a nested .git boundary');
  if(dirname(current)===current)break;
 }
 return root;
}
function gitCommonDir(path){
 const result=spawnSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],{cwd:path,encoding:'utf8',timeout:5000});
 if(result.status!==0)throw new Error('Cannot verify worktree owner. Inspect the registered project');
 return directory(result.stdout.replace(/\n$/,''));
}
function resolveRoot(registry,{cwd,project}){
 const projects=registry.list();
 function registeredRoot(p){
  if(directory(p.root)!==p.root||projectId(p.root)!==p.id)throw new Error('Registered project root changed. Review registration before use');
  if(p.inactive)throw new Error('Inactive restored project requires review before activation');
  return p.root;
 }
 function locate(path,explicit){
  const aliases=projects.flatMap(owner=>(owner.aliases||[]).filter(a=>path===a||path.startsWith(a+sep)).map(alias=>({owner,alias})));
  if(aliases.length>1)throw new Error('Ambiguous worktree aliases');
  const git=gitRoot(path);
  if(aliases.length){
   const {owner,alias}=aliases[0];
   const root=registeredRoot(owner);
   if(git!==alias||projects.some(p=>p.root===alias))throw new Error('Conflicting worktree and project roots');
   for(let root=path;root!==alias;root=dirname(root)){
    if(configSource(root)!==null||projects.some(p=>p.root===root))throw new Error('Conflicting team inside worktree');
   }
   if(gitCommonDir(root)!==gitCommonDir(alias))throw new Error('Registered worktree belongs to a different project');
   return root;
  }
  for(let root=path;;root=dirname(root)){
   const registered=projects.some(p=>p.root===root);
   if(registered||configSource(root)!==null){
    if(git&&git.startsWith(root+sep))throw new Error('Conflicting nested Git and team roots');
    return root;
   }
   if(dirname(root)===root)break;
  }
  if(git)return git;
  if(explicit)return path;
  throw new Error('No initialized project or Git root. Supply an explicit absolute project directory');
 }
 if(!cwd&&!project)throw new Error('Caller cwd or project required');
 const entry=projects.find(p=>p.id===project||p.root===project);
 const target=entry?registeredRoot(entry):project&&directory(project);
 const root=target?locate(target,true):locate(directory(cwd),false);
 if(target&&cwd){
  const caller=directory(cwd);
  if(caller!==target&&locate(caller,false)!==root)throw new Error('Conflicting caller and project roots');
 }
 const pid=projectId(root),registered=projects.find(p=>p.id===pid||p.root===root);
 if(registered&&(registered.root!==root||registered.id!==pid))throw new Error('Conflicting registered project root');
 if(registered?.inactive)throw new Error('Inactive restored project requires review before activation');
 const source=configSource(root);
 if(registered&&source===null)throw new Error('Missing registered team configuration. Restore it before submitting work');
 return {root,pid,source,registered};
}

function design(config,{roles,lead}){
 const selected=[],added=[];
 function find(agents,ref){
  const matches=agents.filter(a=>a.id===ref||a.name===ref);
  if(matches.length>1)throw new Error('Ambiguous agent name or ID');
  return matches[0];
 }
 for(const {name,purpose,instructions,permission} of roles){
  let agent=find(config.agents,name);
  if(!agent){
   if(!purpose||!instructions)throw new Error('New role '+name+' requires purpose and instructions');
   agent={id:id(),name,purpose,instructions,permission:permission||'read-only',enabled:true};
   config.agents.push(agent);added.push(agent);
  }
  if(!agent.enabled)throw new Error('Disabled role '+name);
  if(permission==='inherit'&&agent.permission!=='inherit')throw new Error('Permission escalation refused for '+name);
  if(selected.some(a=>a.id===agent.id))throw new Error('Duplicate role '+name);
  selected.push({...agent,permission:permission||agent.permission});
 }
 const leader=find(selected,lead);
 if(!leader)throw new Error('Lead must be a selected role');
 for(const [i,a] of selected.entries()){
  const manager=roles[i].reportsTo;
  if(a===leader){
   if(manager)throw new Error('Lead cannot have a manager');
   a.reportsTo=null;
  }else{
   const parent=find(selected,manager===undefined?a.reportsTo:manager);
   if(!parent)throw new Error('Missing selected manager for '+a.name);
   a.reportsTo=parent.id;
  }
  const fresh=added.find(x=>x.id===a.id);
  if(fresh)fresh.reportsTo=a.reportsTo;
 }
 // One root, every other node has a selected parent. Cycle validation
 // therefore also proves that every role is reachable from the lead.
 validateConfig({...config,agents:selected});
 return {config:validateConfig(config),selected,leader};
}

function response(project,config,lead,status,extra){
 const roles=config.agents.map(({id,name,permission,reportsTo})=>({
  id,name,permission,reportsTo:config.agents.find(a=>a.id===reportsTo)?.name??null
 }));
 return {project,lead,roles,status,limits:config.limits,baseline:config.baseline,...extra};
}
function existingRun(ctx,orchestrator){
 const {project,key,request,preview,source}=ctx;
 const file=join(DATA_DIR,'projects',project.id,'state.sqlite');
 if(!existsSync(file))return;
 // A normal SQLite reader creates -wal/-shm even on a clean, closed store.
 // The single service owns writes. Read an idle store without creating files.
 const uri=pathToFileURL(file);
 if(!existsSync(file+'-wal'))uri.searchParams.set('immutable','1');
 const db=new DatabaseSync(uri.href,{readOnly:true});
 try{
  const row=(sql,...params)=>db.prepare(sql).get(...params);
  const saved=row('SELECT result_json FROM idempotency WHERE key=?',key);
  if(!saved)return;
  const {request:prior,result,before,after}=JSON.parse(saved.result_json);
  if(request!==prior)throw new Error('Idempotency key payload conflict');
  if(!result){
   if(![before,after].includes(revision(source)))throw new Error('Configuration changed during interrupted setup. Review edits before starting a new request');
   return;
  }
  const goal=row('SELECT * FROM goals WHERE id=?',result.id);
  if(!goal)throw new Error('Saved goal missing. Inspect project recovery');
  const snapshot=JSON.parse(goal.config_json);
  const store={row,rows:(sql,...params)=>db.prepare(sql).all(...params),config:ctx.config,id:project.id};
  const reason=queueReason(store,goal,orchestrator,{globalLimit:ctx.globalLimit});
  return response(project,snapshot,result.lead,goal.status,{preview,globalLimit:ctx.globalLimit,reused:true,goalId:goal.id,queueReason:reason});
 }finally{db.close();}
}

function prepare(input,orchestrator){
 const {registry}=orchestrator;
 const {root,pid,source,registered}=resolveRoot(registry,input);
 const raw=source===null?{version:1,name:basename(root),agents:[]}:JSON.parse(source);
 const config=validateConfig(raw);
 const {cwd,project:override,preview=false,idempotencyKey,...definition}=input;
 const project={id:pid,root,paused:config.paused};
 const key=json(['goal',idempotencyKey]),request=revision({root,...definition});
 const globalLimit=registry.data().service?.concurrency||config.limits.globalConcurrency;
 const replay=existingRun({project,key,request,preview,source,config,globalLimit},orchestrator);
 if(replay)return {result:replay};
 const prompt=input.objective+'\n\nCompletion criteria:\n'+input.criteria.map(c=>'- '+c).join('\n');
 if(prompt.length>100000)throw new Error('Combined objective and criteria exceed 100000 characters');
 const plan=design(config,input);
 const baseline=sourceBaseline(root,input.baseline);
 if(plan.selected.filter(a=>a.permission==='inherit').length>1){
  if(!baseline.sha||gitRoot(root)!==root)throw new Error('Multiple writers require a Git root with a committed baseline');
  if(baseline.dirty&&!baseline.accepted)throw new Error('Dirty Git root: select baseline HEAD explicitly to exclude unpublished changes');
 }
 if(preview)return {result:response(project,{...config,agents:plan.selected,baseline},plan.leader.name,'preview',
  {preview:true,reused:false,goalId:null,queueReason:project.paused?'Project paused':null,globalLimit})};
 const changed=source===null||raw.agents.length!==config.agents.length||
  raw.agents.some((a,i)=>!a.id||a.reportsTo!==config.agents[i].reportsTo);
 return {...plan,project,source,registered,key,request,prompt,baseline,changed,globalLimit};
}

export async function teamRun(body,orchestrator){
 const input=teamRunSchema.parse(body);
 const initial=prepare(input,orchestrator);
 if(initial.result)return initial.result;
 if(orchestrator.ready){
  const account=await orchestrator.app.request('account/read',{refreshToken:false});
  if(account.account?.type!=='chatgpt')throw new Error('Existing ChatGPT login required. Run codex login before creating a team');
 }else await orchestrator.ensureApp();
 // No await from the second resolution through COMMIT. All callers share
 // the same service event loop, including concurrent retries during login.
 const next=prepare(input,orchestrator);
 if(next.result)return next.result;
 const {config,selected,leader,project,source,registered,key,request,prompt,baseline,changed,globalLimit}=next;
 if(project.root!==initial.project.root||source!==initial.source)throw new Error('Project configuration changed during setup. Review and retry');
 const {root}=project;
 const s=new ProjectStore(root,config,{sync:false});
 try{
  // Reserve the key before any cross-resource changes. Only the expected
  // original or published bytes may resume a partially completed setup.
  const output=changed?JSON.stringify(config,null,2)+'\n':source;
  s.db.prepare('INSERT OR REPLACE INTO idempotency VALUES(?,?,?)').run(key,json({request,before:revision(source),after:revision(output)}),now());
  if(changed){
   mkdirSync(join(root,'.codex-teams'),{recursive:true,mode:0o700});
   saveConfig(root,config,{expected:source});
  }
  if(!registered)orchestrator.registry.register(root);
  if(configSource(root)!==output)throw new Error('Project configuration changed during setup');
  s.syncRoster(config.agents);
  const result=s.createGoal(prompt,{lead:leader.id,participants:selected.map(a=>a.id),idempotencyKey:input.idempotencyKey,
   budgetLocked:!!process.env.CODEX_TEAMS_ACCEPTANCE_CAP},{request,selected,baseline});
  const goal=s.requireGoal(result.id);
  return response(project,JSON.parse(goal.config_json),leader.name,goal.status,
   {preview:false,reused:false,goalId:goal.id,globalLimit,queueReason:queueReason(s,goal,orchestrator,{globalLimit})});
 }finally{s.close();}
}
