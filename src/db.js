import {ensureQueryIndexes} from './query-indexes.js';
import {migrate,STATE_VERSION} from './migrations.js';
import {revision,sourceBaseline} from './workflows.js';
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { chmodSync, existsSync, readFileSync, writeFileSync, openSync, closeSync, unlinkSync, renameSync } from "node:fs";
import { applicableCommand, passingTestOutput, researchResults, validationCommand } from "./evidence.js";
import { agentSchema, validateConfig } from "./config.js";
import { DATA_DIR } from "./constants.js";
import { ensureDir, id, json, now, parse, projectId, token } from "./util.js";

export const schema = `
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY,name TEXT UNIQUE NOT NULL,purpose TEXT NOT NULL,instructions TEXT NOT NULL,model TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS goals(id TEXT PRIMARY KEY,title TEXT NOT NULL,prompt TEXT NOT NULL,status TEXT NOT NULL,lead_agent_id TEXT NOT NULL,config_json TEXT NOT NULL,turn_count INTEGER NOT NULL DEFAULT 0,token_count INTEGER NOT NULL DEFAULT 0,started_at TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,completed_at TEXT);
CREATE TABLE IF NOT EXISTS participants(goal_id TEXT NOT NULL,agent_id TEXT NOT NULL,snapshot_json TEXT NOT NULL,thread_id TEXT,status TEXT NOT NULL DEFAULT 'idle',active_turn_id TEXT,last_event_at TEXT,PRIMARY KEY(goal_id,agent_id));
CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,goal_id TEXT NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL,status TEXT NOT NULL,owner_agent_id TEXT,depends_json TEXT NOT NULL,criteria TEXT NOT NULL,evidence_required INTEGER NOT NULL DEFAULT 1,attempt INTEGER NOT NULL DEFAULT 0,claim_key TEXT UNIQUE,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,goal_id TEXT,sender_agent_id TEXT,recipient_agent_id TEXT NOT NULL,body TEXT NOT NULL,actionable INTEGER NOT NULL DEFAULT 1,status TEXT NOT NULL DEFAULT 'queued',idempotency_key TEXT UNIQUE,created_at TEXT NOT NULL,delivered_at TEXT);
CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY,goal_id TEXT,agent_id TEXT NOT NULL,thread_id TEXT NOT NULL,codex_turn_id TEXT,status TEXT NOT NULL,prompt TEXT NOT NULL,output TEXT NOT NULL DEFAULT '',usage_json TEXT,started_at TEXT NOT NULL,finished_at TEXT,uncertain INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT,goal_id TEXT,agent_id TEXT,type TEXT NOT NULL,data_json TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS evidence(id TEXT PRIMARY KEY,goal_id TEXT NOT NULL,task_id TEXT NOT NULL,turn_id TEXT NOT NULL,kind TEXT NOT NULL,command TEXT,output TEXT NOT NULL,exit_code INTEGER,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY,rpc_id TEXT NOT NULL,goal_id TEXT,agent_id TEXT NOT NULL,thread_id TEXT NOT NULL,turn_id TEXT,method TEXT NOT NULL,params_json TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL,resolved_at TEXT);
CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,goal_id TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS idempotency(key TEXT PRIMARY KEY,result_json TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_messages_recipient ON messages(recipient_agent_id,status);
CREATE INDEX IF NOT EXISTS idx_events_goal ON events(goal_id,id);
CREATE INDEX IF NOT EXISTS idx_turns_status ON turns(status);
`;

export class ProjectStore {
  constructor(root, config,{sync=true}={}) {
    this.root = root; this.config = validateConfig(config); this.id = projectId(root);
    const dir = ensureDir(join(DATA_DIR, "projects", this.id));
    this.db = new DatabaseSync(join(dir, "state.sqlite"));try{if(this.db.prepare('PRAGMA user_version').get().user_version>STATE_VERSION)throw new Error('State was written by a newer Codex Teams version');this.db.exec(schema);migrate(this.db);ensureQueryIndexes(this.db);if(sync)this.syncRoster(this.config.agents);}catch(e){this.db.close();throw e;}
  }
  syncRoster(agents) {
    const existing=this.rows('SELECT * FROM agents'),byId=new Map(existing.map(a=>[a.id,a])),wanted=new Set(agents.map(a=>a.id));
    const unchanged=agents.every(a=>{const old=byId.get(a.id);return old&&old.name===a.name&&old.purpose===a.purpose&&old.instructions===a.instructions&&old.model===(a.model||this.config.defaultModel)&&old.permission===a.permission&&old.enabled===(a.enabled?1:0);})&&existing.every(a=>wanted.has(a.id)||!a.enabled&&a.name===`[retired:${a.id}]`);
    if(unchanged)return;
    this.db.exec('BEGIN IMMEDIATE');try{for(const row of this.rows('SELECT id,name FROM agents'))this.db.prepare('UPDATE agents SET enabled=0,name=? WHERE id=?').run(`[retired:${row.id}]`,row.id);for(const input of agents)this.saveAgent({...input,model:input.model??null});this.db.exec('COMMIT');}catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  rows(sql,...args) { return this.db.prepare(sql).all(...args); }
  row(sql,...args) { return this.db.prepare(sql).get(...args); }
  event(type,data={},goalId=null,agentId=null) { this.db.prepare("INSERT INTO events(goal_id,agent_id,type,data_json,created_at) VALUES(?,?,?,?,?)").run(goalId,agentId,type,json(data),now()); }
  listAgents() { return this.rows("SELECT * FROM agents ORDER BY created_at").map(a=>agent(a,this.config)); }
  saveAgent(input) {
    const existing=input.id?this.row("SELECT * FROM agents WHERE id=?",input.id):this.row("SELECT * FROM agents WHERE name=?",input.name);
    const a=agentSchema.parse(existing?{...agent(existing,this.config),...input}:input);
    const ts=now();a.id=existing?.id||a.id||id();
    this.db.prepare(`INSERT INTO agents(id,name,purpose,instructions,model,enabled,created_at,updated_at,permission) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,purpose=excluded.purpose,instructions=excluded.instructions,model=excluded.model,enabled=excluded.enabled,permission=excluded.permission,updated_at=excluded.updated_at`).run(a.id,a.name,a.purpose,a.instructions,a.model||this.config.defaultModel,a.enabled?1:0,existing?.created_at||ts,ts,a.permission);
    return agent(this.row("SELECT * FROM agents WHERE id=?",a.id),this.config);
  }
  createGoal(prompt,{title=prompt.slice(0,80),lead,participants,idempotencyKey,baseline,budgetLocked=false}={},run) {
    if(typeof prompt!=="string"||!prompt.trim()||prompt.length>100000)throw new Error("Goal prompt must contain 1–100000 characters");
    const goalKey=idempotencyKey?json(['goal',idempotencyKey]):null,request=run?.request??{prompt,title,lead:lead??null,participants:participants??null,baseline:baseline??null};
    if(goalKey){const old=this.row('SELECT result_json FROM idempotency WHERE key=?',goalKey);if(old){const value=parse(old.result_json);if(json(value.request)!==json(request))throw new Error('Idempotency key payload conflict');if(value.result)return value.result;}}
    const agents=run?run.selected.map(a=>({...a,model:a.model||this.config.defaultModel})):this.listAgents().filter(a=>a.enabled); if(!agents.length) throw new Error("Project has no enabled agents");
    const leadAgent=agents.find(a=>a.id===lead||(!run&&a.name===lead))||(!lead&&agents[0]);
    if(!leadAgent)throw new Error("Selected lead is not enabled");
    if(participants?.some(ref=>!agents.some(a=>a.id===ref||a.name===ref)))throw new Error("Unknown or disabled participant");
    const selected=Array.isArray(participants)?agents.filter(a=>participants.includes(a.id)||participants.includes(a.name)):agents;
    if(!selected.some(a=>a.id===leadAgent.id)) selected.unshift(leadAgent);
    for(const a of selected)setManager(a,leadAgent.id,selected);
    const base=run?.baseline??sourceBaseline(this.root,baseline);if(selected.filter(a=>a.permission!=='read-only').length>1&&base.dirty&&!base.accepted)throw new Error('Dirty Git root: select baseline HEAD explicitly; dirty/untracked files are excluded from isolated worktrees');const goalId=id(), ts=now(), limits={...this.config.limits};
    this.db.exec("BEGIN IMMEDIATE"); try {
      this.db.prepare("INSERT INTO goals(id,title,prompt,status,lead_agent_id,config_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(goalId,title,prompt,"queued",leadAgent.id,json({agents:selected,limits,baseline:base,budgetLocked}),ts,ts);
      const s=this.db.prepare("INSERT INTO participants(goal_id,agent_id,snapshot_json,status) VALUES(?,?,?,'idle')"); for(const a of selected)s.run(goalId,a.id,json(a));
      const result={id:goalId,title,prompt,status:"queued",lead:leadAgent.name,participants:selected.map(a=>a.name)};
      if(idempotencyKey)this.db.prepare("INSERT OR REPLACE INTO idempotency VALUES(?,?,?)").run(goalKey,json({result,request}),ts);
      this.event("goal.created",result,goalId); this.db.exec("COMMIT"); return result;
    } catch(e){this.db.exec("ROLLBACK");throw e;}
  }
  addParticipant(goalId,agentRef) { const a=this.findAgent(agentRef);if(!a.enabled)throw new Error('Agent is disabled');const g=this.assertMutableGoal(goalId),cfg=parse(g.config_json,{});const existing=cfg.agents.find(x=>x.id===a.id);if(existing)return existing;setManager(a,g.lead_agent_id,cfg.agents);this.db.exec('BEGIN IMMEDIATE');try{this.db.prepare("INSERT OR IGNORE INTO participants(goal_id,agent_id,snapshot_json,status) VALUES(?,?,?,'idle')").run(g.id,a.id,json(a));cfg.agents.push(a);this.db.prepare('UPDATE goals SET config_json=? WHERE id=?').run(json(cfg),g.id);this.db.exec('COMMIT');}catch(e){this.db.exec('ROLLBACK');throw e;}this.event('participant.added',{agent:a.name},g.id,a.id);return a; }
  createTask(goalId,input,actorId=null) {
    const g=this.assertMutableGoal(goalId);
    const owner=input.owner?this.goalAgent(goalId,input.owner):null;
    if(actorId){
      const actor=this.goalAgent(goalId,actorId);
      const hierarchical=parse(g.config_json).agents.some(a=>a.reportsTo&&a.reportsTo!==g.lead_agent_id);
      if(hierarchical&&(!owner||owner.id!==actor.id&&(owner.reportsTo||g.lead_agent_id)!==actor.id))
        throw new Error('Assign a task only to yourself or a direct report');
    }
    if(!input.title?.trim())throw new Error("Task title required");
    if((input.depends||[]).some(d=>!this.row("SELECT 1 FROM tasks WHERE goal_id=? AND id=?",goalId,d)))throw new Error("Dependencies must belong to the goal");
    const evidenceType=input.evidenceType||"test";
    if(!["test","research","build","typecheck"].includes(evidenceType))throw new Error("evidenceType must be test, research, build or typecheck");
    const task={id:id(),goalId,title:input.title,description:input.description||"",status:"pending",ownerAgentId:owner?.id||null,assignedBy:actorId||'human',depends:input.depends||[],criteria:input.criteria||"Concrete test or inspection evidence",evidenceRequired:true};
    this.db.prepare("INSERT INTO tasks(id,goal_id,title,description,status,owner_agent_id,assigned_by,depends_json,criteria,evidence_type,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(task.id,goalId,task.title,task.description,task.status,task.ownerAgentId,task.assignedBy,json(task.depends),task.criteria,evidenceType,now(),now());
    this.event("task.created",task,goalId,owner?.id);
    return task;
  }
  claimTask(taskId,agentRef,claimKey) { const t=this.row("SELECT * FROM tasks WHERE id=?",taskId); if(!t)throw new Error("Task not found"); const a=this.goalAgent(t.goal_id,agentRef); if(t.owner_agent_id&&t.owner_agent_id!==a.id)throw new Error("Task assigned to another participant"); if(!this.row("SELECT 1 FROM participants WHERE goal_id=? AND agent_id=?",t.goal_id,a.id))throw new Error("Agent is not a participant"); this.assertMutableGoal(t.goal_id); const deps=parse(t.depends_json,[]); if(deps.some(d=>this.row("SELECT status FROM tasks WHERE id=?",d)?.status!=="verified")) throw new Error("Task dependencies are not verified"); if(this.row("SELECT 1 FROM tasks WHERE goal_id=? AND owner_agent_id=? AND status='running' AND id!=?",t.goal_id,a.id,t.id))throw new Error("Agent already has a running task in this goal");const key=json(["claim",taskId,a.id,claimKey||id()]);if(t.claim_key===key&&t.owner_agent_id===a.id)return this.task(taskId); const info=this.db.prepare("UPDATE tasks SET owner_agent_id=?,status='running',claim_key=?,attempt=attempt+1,updated_at=? WHERE id=? AND status IN ('pending','blocked')").run(a.id,key,now(),taskId); if(!info.changes)throw new Error("Task already claimed"); return this.task(taskId); }
  addEvidence(input) { const t=this.row("SELECT * FROM tasks WHERE id=? AND goal_id=?",input.taskId,input.goalId); const turn=this.row("SELECT * FROM turns WHERE id=? AND goal_id=?",input.turnId,input.goalId); if(!t||!turn)throw new Error("Evidence must reference current goal task and captured turn"); if(input.kind==="command" && (input.command==null||input.exitCode==null))throw new Error("Command evidence requires command and exitCode"); const e={id:id(),...input}; this.db.prepare("INSERT INTO evidence(id,goal_id,task_id,turn_id,kind,command,output,exit_code,created_at,attempt,item_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(e.id,e.goalId,e.taskId,e.turnId,e.kind,e.command||null,e.output||"",e.exitCode??null,now(),input.attempt??t.attempt,input.itemId||null); return e; }
  verifyTask(taskId,leadRef) { const t=this.row("SELECT * FROM tasks WHERE id=?",taskId); if(!t)throw new Error("Task not found"); const g=this.assertMutableGoal(t.goal_id), lead=this.goalAgent(t.goal_id,leadRef); if(g.lead_agent_id!==lead.id)throw new Error("Only this goal's lead can verify tasks"); if(!["running","review"].includes(t.status))throw new Error("Task must be attempted before verification");
    const manager=this.goalAgent(g.id,t.owner_agent_id).reportsTo;
    if(manager&&manager!==lead.id&&!this.row("SELECT 1 FROM messages WHERE id=? AND goal_id=? AND recipient_agent_id=?",t.review_message_id,g.id,lead.id))
      throw new Error('Wait for manager review before verification');
    const evidence=this.rows("SELECT * FROM evidence WHERE task_id=? AND attempt=?",taskId,t.attempt);if(!evidence.some(e=>e.kind==='command'&&e.exit_code===0&&(e.output.trim()||['build','typecheck'].includes(t.evidence_type))&&(t.evidence_type==='build'||t.evidence_type==='typecheck'?validationCommand(e.command,t.evidence_type,this.row('SELECT workspace FROM participants WHERE goal_id=? AND agent_id=?',t.goal_id,t.owner_agent_id)?.workspace||this.root):applicableCommand(e.command,t.evidence_type)&&(t.evidence_type==='research'||passingTestOutput(e.output)))||t.evidence_type==='research'&&e.kind==='research'&&researchResults(parse(e.output,[]))))throw new Error('Applicable captured test output or sourced research is required; model claims and trivial commands cannot verify'); this.db.prepare("UPDATE tasks SET status='verified',updated_at=? WHERE id=?").run(now(),taskId); this.event("task.verified",{taskId},g.id,lead.id); return this.task(taskId); }
  sendMessage({goalId=null,sender=null,recipient,body,actionable=true,idempotencyKey}) { const to=goalId?this.goalAgent(goalId,recipient):this.findAgent(recipient), from=sender?(goalId?this.goalAgent(goalId,sender):this.findAgent(sender)):null; if(typeof body!=="string"||!body.trim()||body.length>100000)throw new Error("Message body required (max 100000 characters)"); if(goalId){this.assertMutableGoal(goalId);if(from&&!this.row("SELECT 1 FROM participants WHERE goal_id=? AND agent_id=?",goalId,from.id))throw new Error("Sender is not a participant"); if(!this.row("SELECT 1 FROM participants WHERE goal_id=? AND agent_id=?",goalId,to.id))throw new Error("Recipient is not participating in this goal");} const key=idempotencyKey?json(["message",goalId,from?.id||"human",idempotencyKey]):id(); const old=this.row("SELECT * FROM messages WHERE idempotency_key=?",key); if(old){if(old.goal_id!==goalId||old.sender_agent_id!==(from?.id||null)||old.recipient_agent_id!==to.id||old.body!==body||old.actionable!==(actionable?1:0))throw new Error("Idempotency key payload conflict");return messageResult(old);} const m={id:id(),goalId,senderAgentId:from?.id||null,recipientAgentId:to.id,body,actionable:!!actionable,status:"queued",idempotencyKey:key,createdAt:now()}; this.db.prepare("INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?,NULL)").run(m.id,m.goalId,m.senderAgentId,m.recipientAgentId,m.body,m.actionable?1:0,m.status,m.idempotencyKey,m.createdAt); this.event("message.queued",m,goalId,to.id); return m; }
  goalAgent(goalId,ref){const snapshots=this.rows('SELECT snapshot_json FROM participants WHERE goal_id=?',goalId).map(p=>parse(p.snapshot_json)),byId=snapshots.find(a=>a.id===ref);if(byId)return byId;const named=snapshots.filter(a=>a.name===ref);if(named.length>1)throw new Error('Agent name is ambiguous in this goal; use the stable agent ID');if(!named.length)throw new Error('Agent is not a participant in this goal');return named[0];}
  findAgent(ref) { const a=this.row("SELECT * FROM agents WHERE id=?",ref)||this.row("SELECT * FROM agents WHERE name=?",ref); if(!a)throw new Error(`Agent not found: ${ref}`); return agent(a,this.config); }
  reopenGoal(goalId,{prompt='Reopen the original goal and inspect its current tasks and evidence.',idempotencyKey}={}){if(typeof prompt!=='string'||!prompt.trim()||prompt.length>100000)throw new Error('Reopen prompt must contain 1–100000 characters');if(idempotencyKey!==undefined&&(typeof idempotencyKey!=='string'||!idempotencyKey.trim()||idempotencyKey.length>2000))throw new Error('Invalid reopen idempotency key');const key=idempotencyKey?json(['reopen',goalId,idempotencyKey]):null;this.db.exec('BEGIN IMMEDIATE');try{if(key){const previous=this.row('SELECT result_json FROM idempotency WHERE key=?',key);if(previous){const cached=parse(previous.result_json);if(cached.prompt!==prompt)throw new Error('Idempotency key payload conflict');this.db.exec('COMMIT');return cached.result;}}const g=this.requireGoal(goalId);if(g.status==='recovery_review'||this.row("SELECT 1 FROM turns WHERE goal_id=? AND status='recovery_review'",goalId))throw new Error('Use recovery review first');this.db.prepare("UPDATE goals SET status='running',completed_at=NULL,updated_at=? WHERE id=?").run(now(),goalId);this.sendMessage({goalId,recipient:g.lead_agent_id,body:prompt,idempotencyKey:idempotencyKey?`reopen:${idempotencyKey}`:undefined});const result=this.requireGoal(goalId);if(key)this.db.prepare('INSERT INTO idempotency VALUES(?,?,?)').run(key,json({prompt,result}),now());this.db.exec('COMMIT');return result;}catch(e){this.db.exec('ROLLBACK');throw e;}}
  assertMutableGoal(goalId){const g=this.requireGoal(goalId);if(["completed","stopped"].includes(g.status))throw new Error("Goal is terminal; reopen it explicitly before modifying");return g;}
  requireGoal(goalId){const g=this.row("SELECT * FROM goals WHERE id=?",goalId);if(!g)throw new Error("Goal not found");return g;}
  task(taskId){const t=this.row("SELECT * FROM tasks WHERE id=?",taskId);return t?{...t,depends:parse(t.depends_json,[])}:null;}
  participantStatus(goalId,bounded=false){
    const filter=goalId?" WHERE p.goal_id=?":bounded?" WHERE p.status!='idle' OR p.active_turn_id IS NOT NULL OR p.rowid IN (SELECT rowid FROM participants ORDER BY rowid DESC LIMIT 200)":"";
    return this.rows(`SELECT p.*,
      (SELECT count(codex_turn_id) FROM turns WHERE goal_id=p.goal_id AND agent_id=p.agent_id) AS turns_started,
      CASE WHEN p.thread_id IS NULL THEN (SELECT json_extract(data_json,'$.reason') FROM events
        WHERE goal_id=p.goal_id AND agent_id=p.agent_id AND type='participant.auth_blocked' ORDER BY id DESC LIMIT 1) END AS setup_error
      FROM participants p${filter}`,...goalId?[goalId]:[]);
  }
  taskStatus(goalId,bounded=false){
    const filter=goalId?' WHERE t.goal_id=?':'';
    return this.rows(`SELECT t.*,m.recipient_agent_id AS reviewer_id FROM tasks t
      LEFT JOIN messages m ON m.id=t.review_message_id AND m.goal_id=t.goal_id${filter}
      ORDER BY t.created_at DESC${bounded?' LIMIT 200':''}`,...goalId?[goalId]:[]);
  }
  status(bounded=false){const cap=bounded?' LIMIT 200':''; return {config:this.config,configRevision:revision(this.config),evidence:bounded?[]:this.rows("SELECT * FROM evidence ORDER BY created_at DESC LIMIT 500"),participants:this.participantStatus(null,bounded),turns:bounded?[]:this.rows("SELECT * FROM turns ORDER BY started_at DESC LIMIT 500"),project:{id:this.id,root:this.root,name:this.config.name||this.root.split("/").at(-1),paused:!!this.config.paused},agents:this.listAgents(),goals:this.rows("SELECT * FROM goals ORDER BY created_at DESC"+cap),tasks:this.taskStatus(null,bounded),messages:bounded?[]:this.rows("SELECT * FROM messages ORDER BY created_at DESC LIMIT 200").map(message),approvals:this.rows("SELECT * FROM approvals WHERE status='pending' ORDER BY created_at"),notes:bounded?[]:this.rows("SELECT * FROM notes ORDER BY created_at DESC"+cap),events:bounded?[]:this.rows("SELECT * FROM events ORDER BY id DESC LIMIT 200").map(e=>({...e,data:parse(e.data_json,{})}))}; }
  close(){this.db.close();}
}

export class Registry {
 constructor(){ensureDir(DATA_DIR);chmodSync(DATA_DIR,0o700);this.path=join(DATA_DIR,'registry.json');this.tokenPath=join(DATA_DIR,'token');for(const [path,value]of [[this.path,json({projects:[]})],[this.tokenPath,token()]])try{writeFileSync(path,value,{mode:0o600,flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}chmodSync(this.tokenPath,0o600);}
 authToken(){return readFileSync(this.tokenPath,'utf8').trim();}
 data(){return JSON.parse(readFileSync(this.path,'utf8'));}
 mutate(fn){const lock=`${this.path}.lock`,deadline=Date.now()+2000;let fd;while(fd===undefined){try{fd=openSync(lock,'wx',0o600);}catch(e){if(e.code!=='EEXIST'||Date.now()>deadline)throw new Error('Registry locked by another writer; inspect stale registry.json.lock after confirming no clients are initializing');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);}}try{const data=this.data(),result=fn(data),tmp=`${this.path}.${process.pid}.tmp`;writeFileSync(tmp,json(data),{mode:0o600});renameSync(tmp,this.path);return result;}finally{closeSync(fd);unlinkSync(lock);}}
 register(root){const pid=projectId(root);return this.mutate(data=>{let p=data.projects.find(p=>p.id===pid);if(!p){p={id:pid,root,createdAt:now()};data.projects.push(p);}return p;});}
 alias(root,workspace){return this.mutate(data=>{const p=data.projects.find(p=>p.root===root);if(!p)throw new Error('Project not registered');p.aliases=[...new Set([...(p.aliases||[]),workspace])];});}
 concurrency(limits){const saved=this.data().service?.concurrency;if(saved)return saved;limits ||= this.list().filter(p=>!p.inactive).flatMap(p=>{try{const value=JSON.parse(readFileSync(join(p.root,'.codex-teams','team.json'),'utf8')).limits?.globalConcurrency;return Number.isInteger(value)&&value>=1&&value<=16?[value]:[2];}catch{return [];}});return this.mutate(data=>{data.service ||= {};data.service.concurrency ||= limits.length?Math.min(...limits):2;return data.service.concurrency;});}
 setConcurrency(value){if(!Number.isInteger(value)||value<1||value>16)throw new Error('Concurrency must be 1–16');return this.mutate(data=>{data.service={...data.service,concurrency:value};return data.service;});}
 list(){return this.data().projects;}
 find(value){return this.list().find(p=>p.id===value||p.root===value);}
}

function agent(a,config){
 const {created_at,updated_at,...v}=a;
 const reportsTo=config.agents.find(x=>x.id===a.id)?.reportsTo;
 return {...v,enabled:!!v.enabled,reportsTo};
}
function setManager(a,leadId,participants){
 if(a.id===leadId)a.reportsTo=null;
 else if(!participants.some(p=>p.id===a.reportsTo))a.reportsTo=leadId;
}
function message(m){return {...m,actionable:!!m.actionable};}

function messageResult(m){return {id:m.id,goalId:m.goal_id,senderAgentId:m.sender_agent_id,recipientAgentId:m.recipient_agent_id,body:m.body,actionable:!!m.actionable,status:m.status,idempotencyKey:m.idempotency_key,createdAt:m.created_at};}
