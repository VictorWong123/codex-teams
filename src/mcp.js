#!/usr/bin/env node
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join, isAbsolute } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {teamRunSchema} from './team-run.js';
import {SERVICE_PORT, PROTOCOL_VERSION} from './constants.js';
import { api } from "./http-client.js";
import { Registry } from "./db.js";
import { initializeProject } from "./project.js";
import { resolveProject, idSegment } from "./util.js";

if(process.env.CODEX_TEAMS_MEMBER_CONTEXT==='1')throw new Error('Human MCP is unavailable to team members');
const server=new McpServer({name:"codex-teams",version:"0.1.5-rc.1"}), out=v=>({content:[{type:"text",text:JSON.stringify(v,null,2)}]});
const context={cwd:z.string().refine(isAbsolute,'Caller cwd must be absolute').optional().describe("Calling Codex chat's working directory"),project:z.string().optional().describe("Explicit initialized project path")};
function p(i){if(!i.cwd&&!i.project)throw new Error("cwd or project is required; Codex Teams never uses a global current project");const registered=i.project&&new Registry().find(i.project);if(i.project&&!registered&&!i.cwd&&!isAbsolute(i.project))throw new Error("Relative project override requires an explicit caller cwd");return resolveProject(i.cwd,registered?.root||i.project);}
async function checkService(){
 let health;
 try{
  const response=await fetch('http://127.0.0.1:'+SERVICE_PORT+'/health',{signal:AbortSignal.timeout(1500),redirect:'error'});
  if(response.ok)health=await response.json();
 }catch{}
 if(!health)throw new Error('Codex Teams service unavailable. Run cteam service start and cteam doctor.');
 if(health.version!=='0.1.5-rc.1'||health.protocolVersion!==PROTOCOL_VERSION||!health.capabilities?.includes('team_run'))
  throw new Error('Codex Teams version mismatch. Install matching service and MCP, then restart both.');
}
// Keep legacy tools discoverable even when the service needs attention.
checkService().catch(error=>console.error(error.message));
server.registerTool('team_run',{
 description:'Only on an explicit user request to run a team. Supply absolute caller cwd or explicit project. Choose the smallest team, include lead in roles and give each other role a selected manager. New roles need purpose and instructions. Default to read-only, inherit only for authorized implementation. Reuse key and payload on retry. preview=true validates without dispatch or setup.',
 inputSchema:teamRunSchema
},async input=>{
 await checkService();
 return out(await api('/api/team/run',{method:'POST',body:input}));
});
server.registerTool("team_initialize",{description:"Initialize a persistent team for a project only when the user explicitly requests it",inputSchema:{project:z.string().refine(isAbsolute,'Initialization requires an absolute project path')}},async i=>out(initializeProject(i.project)));
server.registerTool("team_goal",{description:"Have the project team execute a goal. Call only when the user requests team execution.",inputSchema:{...context,prompt:z.string().optional(),spec:z.string().optional(),baseline:z.literal("HEAD").optional(),title:z.string().optional(),lead:z.string().optional(),participants:z.array(z.string()).optional(),idempotencyKey:z.string().optional()}},async i=>{const x=p(i);return out(await api("/api/goals",{method:"POST",body:{...i,project:x.root}}));});
server.registerTool("team_message",{description:"Message one configured agent; without goalId this starts a standalone assignment",inputSchema:{...context,recipient:z.string(),body:z.string(),goalId:z.string().uuid().optional(),actionable:z.boolean().default(true),idempotencyKey:z.string().optional()}},async i=>{const x=p(i);return out(await api("/api/messages",{method:"POST",body:{...i,project:x.root}}));});
server.registerTool("team_status",{description:"Show project team progress",inputSchema:context},async i=>{const x=p(i);return out(await api(`/api/status?project=${encodeURIComponent(x.root)}`));});
server.registerTool("team_control",{description:"Pause, resume, or stop a project's team",inputSchema:{...context,action:z.enum(["pause","resume","stop"]),goalId:z.string().uuid().optional()}},async i=>{const x=p(i);return out(await api("/api/control",{method:"POST",body:{...i,project:x.root}}));});
server.registerTool("team_interrupt",{description:"Interrupt one agent's active turn",inputSchema:{...context,goalId:z.string().uuid(),agent:z.string()}},async i=>{const x=p(i);return out(await api("/api/interrupt",{method:"POST",body:{...i,project:x.root}}));});

function humanTool(name,description,schema,fn){server.registerTool(name,{description,inputSchema:{...context,...schema}},async input=>{const x=p(input);return out(await fn(input,x.root));});}
humanTool('team_config','Read or replace validated canonical team.json',{config:z.record(z.string(),z.unknown()).optional()},(i,project)=>i.config?api('/api/config',{method:'POST',body:{project,config:i.config}}):api(`/api/config?project=${encodeURIComponent(project)}`));
humanTool('team_roster','Set reportsTo to a manager name/ID or null for the goal lead. Add/edit agents; enabled:false disables one',{agent:z.object({id:z.string().optional(),reportsTo:z.string().nullable().optional(),name:z.string().optional(),purpose:z.string().optional(),instructions:z.string().optional(),model:z.string().nullable().optional(),permission:z.enum(['inherit','read-only']).optional(),enabled:z.boolean().optional()})},(i,project)=>api('/api/agents',{method:'POST',body:{project,agent:i.agent}}));
humanTool('team_reopen','Reopen a goal using its original durable participant threads',{goalId:z.string().uuid(),prompt:z.string().optional(),idempotencyKey:z.string().optional()},(i,project)=>api(`/api/goals/${idSegment(i.goalId)}/reopen`,{method:'POST',body:{project,prompt:i.prompt,idempotencyKey:i.idempotencyKey}}));
humanTool('team_add_participant','Add a roster agent to an active goal and initialize its independent thread',{goalId:z.string().uuid(),agent:z.string(),baseline:z.literal('HEAD').optional()},(i,project)=>api(`/api/goals/${idSegment(i.goalId)}/participants`,{method:'POST',body:{project,agent:i.agent,baseline:i.baseline}}));
humanTool('team_tasks','List shared tasks; optionally create, claim, verify or revise',{action:z.enum(['list','create','claim','verify','revise']).default('list'),taskId:z.string().uuid().optional(),goalId:z.string().uuid().optional(),agent:z.string().optional(),task:z.object({title:z.string().min(1).optional(),description:z.string().optional(),owner:z.string().optional(),depends:z.array(z.string()).optional(),criteria:z.string().optional(),evidenceType:z.enum(['test','research','build','typecheck']).optional(),claimKey:z.string().optional(),instructions:z.string().optional()}).strict().optional()},async(i,project)=>i.action==='list'?(await api(`/api/status?project=${encodeURIComponent(project)}`)).tasks:api(i.action==='create'?'/api/tasks':`/api/tasks/${idSegment(i.taskId)}/${i.action}`,{method:'POST',body:{...i.task,project,goalId:i.goalId,agent:i.agent}}));
humanTool('team_notes','List project notes or save a source-goal note',{goalId:z.string().uuid().optional(),title:z.string().trim().min(1).optional(),body:z.string().min(1).refine(s=>s.trim().length>0,'Note body is required').optional()},async(i,project)=>(i.body!==undefined||i.title!==undefined||i.goalId!==undefined)?api('/api/notes',{method:'POST',body:{goalId:i.goalId,title:i.title,body:i.body,project}}):(await api(`/api/status?project=${encodeURIComponent(project)}`)).notes);
humanTool('team_conversations','Search captured conversation history; sync paginated Codex history explicitly',{search:z.string().default(''),sync:z.boolean().default(false)},async(i,project)=>{if(i.sync)await api('/api/history',{method:'POST',body:{project}});return api(`/api/conversations?project=${encodeURIComponent(project)}&search=${encodeURIComponent(i.search)}`);});
humanTool('team_approvals','List human approvals or submit a method-specific response',{approvalId:z.string().uuid().optional(),response:z.record(z.string(),z.unknown()).optional()},async(i,project)=>i.approvalId?api(`/api/approvals/${idSegment(i.approvalId)}/resolve`,{method:'POST',body:{project,response:i.response}}):(await api(`/api/status?project=${encodeURIComponent(project)}`)).approvals);
humanTool('team_recovery','Inspect authoritative history or explicitly acknowledge side effects; never blindly replay',{goalId:z.string().uuid(),action:z.enum(['inspect','acknowledge']),acknowledgeSideEffects:z.boolean().default(false)},(i,project)=>api('/api/recovery',{method:'POST',body:{...i,project}}));
server.registerTool('team_service',{description:'Start, inspect or stop the local background service when explicitly requested',inputSchema:{action:z.enum(['start','status','stop'])}},async i=>{const {stdout}=await promisify(execFile)(process.execPath,[join(import.meta.dirname,'cli.js'),'service',i.action],{timeout:15000,maxBuffer:100000});return out(JSON.parse(stdout));});
server.registerTool('team_dashboard',{description:'Get the private local dashboard URL for the human user; treat the credential fragment as private',inputSchema:{}},async()=>{const {stdout}=await promisify(execFile)(process.execPath,[join(import.meta.dirname,'cli.js'),'dashboard','--no-open'],{timeout:5000,maxBuffer:10000});return out({url:stdout.trim(),private:true});});
server.registerTool('team_projects',{description:'List registered projects without requiring a current project',inputSchema:{}},async()=>out(await api('/api/projects')));
server.registerTool('team_doctor',{description:'Read zero-turn setup diagnostics; never repairs or reads auth files',inputSchema:{project:z.string().optional()}},async i=>out(await api('/api/doctor'+(i.project?'?project='+encodeURIComponent(i.project):''))));
humanTool('team_read','Read a bounded filtered page of persisted records',{collection:z.enum(['goals','tasks','conversations','messages','evidence','events','notes']),goal:z.string().optional(),agent:z.string().optional(),status:z.string().optional(),search:z.string().optional(),cursor:z.string().optional(),limit:z.number().int().min(1).max(200).optional()},(i,project)=>api('/api/read/'+i.collection+'?'+new URLSearchParams(Object.fromEntries(Object.entries({...i,project}).filter(([k,v])=>!['cwd','collection'].includes(k)&&v!==undefined)))));
humanTool('team_goal_summary','Read selected goal progress, budgets and blockers',{goalId:z.string().uuid()},(i,project)=>api('/api/summary?'+new URLSearchParams({project,goal:i.goalId})));
humanTool('team_handoff','Export captured outcomes and reviewed worktree integration guidance',{goalId:z.string().uuid()},(i,project)=>api('/api/handoff?'+new URLSearchParams({project,goal:i.goalId})));
humanTool('team_budget','Extend caps only on an explicit human request; does not resume work',{goalId:z.string().uuid(),turns:z.number().int().positive().optional(),minutes:z.number().positive().optional(),tokens:z.number().int().positive().optional()},(i,project)=>api('/api/goals/'+i.goalId+'/budget',{method:'POST',body:{...i,project}}));
humanTool('team_note_update','Human-controlled note edit/archive/unarchive with retained provenance',{noteId:z.string().uuid(),action:z.enum(['edit','archive','unarchive']),title:z.string().optional(),body:z.string().optional()},(i,project)=>api('/api/notes/'+i.noteId+'/'+i.action,{method:'POST',body:{...i,project}}));
humanTool('team_preview','Resolve a prompt or saved specification without dispatching work',{prompt:z.string().optional(),spec:z.string().optional(),lead:z.string().optional(),participants:z.array(z.string()).optional()},(i,project)=>api('/api/preview',{method:'POST',body:{...i,project}}));
await server.connect(new StdioServerTransport());
