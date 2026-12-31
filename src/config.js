import { z } from 'zod';
import { linkSync, lstatSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { id } from './util.js';
import { DEFAULT_LIMITS, DEFAULT_MODEL } from './constants.js';
const text=z.string().max(100000);
export const agentSchema=z.object({id:z.string().uuid().optional(),reportsTo:z.string().trim().min(1).max(100).nullable().optional(),name:z.string().trim().min(1).max(100),purpose:text.default(''),instructions:text.default(''),model:z.string().min(1).max(200).nullable().optional(),enabled:z.boolean().default(true),permission:z.enum(['inherit','read-only']).default('inherit')}).strict();
export const configSchema=z.object({version:z.literal(1),name:z.string().min(1).max(200),defaultModel:z.string().min(1).default(DEFAULT_MODEL),paused:z.boolean().default(false),limits:z.object({globalConcurrency:z.number().int().min(1).max(16).default(2),projectConcurrency:z.number().int().min(1).max(16).default(2),turns:z.number().int().min(1).max(10000).default(30),minutes:z.number().positive().max(10000).default(30),tokens:z.number().int().positive().nullable().default(null),stallMinutes:z.number().positive().max(60).default(5)}).strict().default(DEFAULT_LIMITS),specifications:z.array(z.object({name:z.string().min(1),prompt:text.min(1),criteria:text.default('')})).default([]),agents:z.array(agentSchema).max(100)}).strict();
export function validateConfig(input){
 const c=configSchema.parse(input),names=new Map(),ids=new Map();
 for(const a of c.agents){
  a.id ||= id();
  if(names.has(a.name)||ids.has(a.id))throw new Error('Duplicate agent name or ID');
  names.set(a.name,a);ids.set(a.id,a);
 }
 for(const a of c.agents)if(a.reportsTo){
  const manager=ids.get(a.reportsTo)||names.get(a.reportsTo);
  if(!manager)throw new Error(`Unknown manager for ${a.name}. Reassign reports before removing a manager.`);
  a.reportsTo=manager.id;
 }
 for(const a of c.agents){
  const seen=new Set();
  for(let current=a;current;current=ids.get(current.reportsTo)){
   if(seen.has(current.id))throw new Error(`Reporting cycle involving ${current.name}`);
   seen.add(current.id);
  }
 }
 return c;
}
export function configSource(root){
 const dir=join(root,'.codex-teams'),file=join(dir,'team.json');
 const parent=lstatSync(dir,{throwIfNoEntry:false});
 if(!parent)return null;
 if(!parent.isDirectory())throw new Error('Team configuration requires a regular directory, no symlinks');
 const entry=lstatSync(file,{throwIfNoEntry:false});
 if(!entry)return null;
 if(!entry.isFile())throw new Error('Team configuration requires a regular file');
 if(entry.nlink!==1){
  // A crash between publishing a new file and removing its staging link
  // can leave exactly two names for the same inode. Never unlink on read.
  const staged=entry.nlink===2&&readdirSync(dir).some(name=>{
   if(!/^team\.json\.[a-f0-9-]{36}\.tmp$/.test(name))return false;
   const temp=lstatSync(join(dir,name),{throwIfNoEntry:false});
   return temp?.dev===entry.dev&&temp.ino===entry.ino;
  });
  if(!staged)throw new Error('Unexpected hard link to team configuration');
 }
 return readFileSync(file,'utf8');
}
export function loadConfig(root){
 const source=configSource(root);
 if(source===null)throw new Error('Team configuration missing at '+root);
 const raw=JSON.parse(source),config=validateConfig(raw);
 if(raw.agents.some((a,i)=>!a.id||a.reportsTo!==config.agents[i].reportsTo))return saveConfig(root,config,{expected:source});
 return config;
}
export function saveConfig(root,input,{expected}={}){
 const c=validateConfig(input),file=join(root,'.codex-teams','team.json'),tmp=file+'.'+id()+'.tmp';
 const check=()=>{
  const source=configSource(root);
  if(expected!==undefined&&source!==expected)throw new Error('Team configuration changed while saving; review the edit before retrying');
 };
 check();
 writeFileSync(tmp,JSON.stringify(c,null,2)+'\n',{flag:'wx',mode:0o600,flush:true});
 try{
  check();
  if(expected===null)linkSync(tmp,file);
  else renameSync(tmp,file);
 }finally{try{unlinkSync(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}
 return c;
}
