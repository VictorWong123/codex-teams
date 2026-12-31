import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {homedir, tmpdir} from 'node:os';
import {dirname, isAbsolute, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';

const port=47831;
const entry=path=>lstatSync(path,{throwIfNoEntry:false});
const appName='codex-teams-global';

function run(cwd,command,args,{capture=false,env=process.env}={}){
 const result=spawnSync(command,args,{cwd,env,encoding:'utf8',stdio:capture?'pipe':'inherit'});
 if(result.status!==0)throw new Error('Failed to run '+command+' '+args[0]+'. Check the prerequisites in Start Here.txt.');
 return result.stdout;
}

function checkParents(path){
 for(let parent=dirname(path);;parent=dirname(parent)){
  const stat=entry(parent);
  if(stat&&!stat.isDirectory())throw new Error('Expected a real directory at '+parent);
  if(parent===dirname(parent))return;
 }
}

export function checkFresh(home,platform,env,{prepared=false}={}){
 const codex=join(home,'.codex'),destination=join(home,'.local','share',appName);
 if((env.CODEX_HOME&&resolve(env.CODEX_HOME)!==codex)||env.CODEX_BIN||env.CODEX_TEAMS_PORT||env.CODEX_TEAMS_DATA||env.CODEX_TEAMS_MEMBER_CONTEXT)
  throw new Error('This fresh installer requires the default Codex home and no CODEX_BIN or CODEX_TEAMS overrides. See Start Here.txt.');
 const state=platform==='darwin'?join(home,'Library','Application Support'):env.XDG_STATE_HOME||join(home,'.local','state');
 if(!isAbsolute(state))throw new Error('XDG_STATE_HOME must be absolute.');
 const paths=[join(state,'codex-teams'),join(codex,'skills','codex-teams')];
 if(!prepared)paths.push(destination);
 if(platform==='darwin')paths.push(join(home,'Library','LaunchAgents','com.codex-teams.service.plist'));
 for(const name of ['cteam','codex-teams']){
  paths.push(join(home,'.local','bin',name));
  for(const bin of env.PATH.split(':').filter(isAbsolute)){
   const candidate=join(bin,name);
   if(entry(candidate))throw new Error('Existing CLI found at '+candidate+'. This installer is for new users only.');
  }
 }
 for(const path of paths){
  checkParents(path);
  if(entry(path))throw new Error('Existing installation or state at '+path+'. This installer is for new users only.');
 }
 const config=join(codex,'config.toml'),stat=entry(config);
 if(stat&&(!stat.isFile()||stat.nlink!==1))throw new Error('Refusing to replace linked or non-file Codex configuration.');
 return destination;
}

async function checkPort(){
 const probe=createServer();
 await new Promise((ok,fail)=>{
  probe.once('error',()=>fail(new Error('Port '+port+' unavailable. Existing services were left alone.')));
  probe.listen(port,'127.0.0.1',()=>probe.close(ok));
 });
}

export function copyPackage(bundle,target){
 const {files,commit}=JSON.parse(readFileSync(join(bundle,'manifest.json'),'utf8'));
 const source=join(bundle,'package');
 for(const [path,digest] of Object.entries(files)){
  if(isAbsolute(path)||path.split('/').some(part=>!part||part==='.'||part==='..'))throw new Error('Invalid package path.');
  const file=join(source,path),out=join(target,path);
  if(realpathSync(file)!==file||!entry(file).isFile())throw new Error('Unexpected package link at '+path);
  const contents=readFileSync(file);
  if(createHash('sha256').update(contents).digest('hex')!==digest)throw new Error('Package changed at '+path+'. Download a fresh ZIP.');
  mkdirSync(dirname(out),{recursive:true,mode:0o700});
  writeFileSync(out,contents,{flag:'wx',mode:path==='src/cli.js'||path==='src/mcp.js'?0o700:0o600});
 }
 writeFileSync(join(target,'SOURCE_COMMIT'),commit+'\n',{flag:'wx',mode:0o600});
}

function prepare(bundle,target){
 copyPackage(bundle,target);
 console.log('Downloading locked app dependencies and private Codex CLI from npm…');
 for(const folder of [target,join(target,'runtime')]){
  run(folder,'npm',['ci','--ignore-scripts','--omit=dev','--include=optional','--no-audit','--no-fund']);
 }
 const codex=join(target,'runtime','node_modules','.bin','codex');
 if(run(target,codex,['--version'],{capture:true}).trim()!=='codex-cli 0.163.0')
  throw new Error('The private Codex runtime must be version 0.163.0.');
 console.log('Testing CLI, dashboard and MCP in temporary state. No model work will start.');
 const report=JSON.parse(run(target,process.execPath,['src/cli.js','verify-install'],{capture:true}));
 if(report.status!=='PASSED'||!report.cleanedUp||report.modelTurns!==0)throw new Error('Isolated installer checks failed.');
 return codex;
}

async function main(args){
 if(args.length>1||args.length===1&&args[0]!=='--verify-only')throw new Error('Usage: sh Install.command [--verify-only]');
 const {platform,arch,env}=process;
 if(!['linux','darwin'].includes(platform)||!['x64','arm64'].includes(arch))throw new Error('Use macOS or Linux on x64 or arm64.');
 const bundle=realpathSync(import.meta.dirname);
 if(args.length){
  const temp=mkdtempSync(join(tmpdir(),'cteam-global-test-'));
  try{
   prepare(bundle,temp);
   console.log('Verification passed. No global installation performed.');
  }finally{rmSync(temp,{recursive:true,force:true});}
  return;
 }
 if(process.getuid()===0)throw new Error('Install as your regular user without sudo.');
 const home=homedir();
 if(!isAbsolute(home)||home!==realpathSync(home))throw new Error('Use a canonical absolute home directory.');
 const target=checkFresh(home,platform,env);
 await checkPort();
 mkdirSync(dirname(target),{recursive:true,mode:0o700});
 mkdirSync(target,{mode:0o700});
 const cli=(...args)=>run(target,process.execPath,['src/cli.js',...args],{capture:true});
 try{
  const codex=prepare(bundle,target);
  const servers=JSON.parse(run(target,codex,['mcp','list','--json'],{capture:true}));
  if(servers.some(s=>s.name==='codex-teams'))throw new Error('An existing codex-teams MCP entry was found. Installation cancelled.');
  // Dependency downloads can take minutes. Recheck state before registration.
  await checkPort();
  checkFresh(home,platform,env,{prepared:true});
 }catch(error){
  rmSync(target,{recursive:true,force:true});
  throw error;
 }
 // After registration begins, preserve the stable path even if launchd fails.
 // An owned CLI or MCP entry may already reference it.
 try{
  console.log('Registering Codex Teams and starting the local service…');
  cli('install',...(platform==='darwin'?['--launchagent']:[]));
  if(platform==='linux')cli('service','start');
  for(let n=0;n<50;n++){
   try{
    const response=await fetch('http://127.0.0.1:'+port+'/health',{signal:AbortSignal.timeout(500),redirect:'error'});
    if(response.ok&&(await response.json()).capabilities?.includes('team_run'))break;
   }catch{}
   await wait(200);
  }
  const report=JSON.parse(cli('doctor'));
  if(!report.checks.every(check=>check.ok))throw new Error('Doctor reported an installation problem.');
 }catch(error){
  console.error('Installation may be partial. Files kept at '+target+'. See Start Here.txt for recovery.');
  throw error;
 }
 console.log('Codex Teams installed. Restart Codex, open a project and ask “Preview a Codex Teams review without starting it.”');
 console.log('For status run ~/.local/bin/cteam service status. For removal see Start Here.txt.');
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
}
