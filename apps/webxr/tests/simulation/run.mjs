// Serves the tutor from the built Trail API with mock providers and runs every simulated headset scenario.
// Usage: pnpm test:simulation [name...]
import {spawn} from 'node:child_process';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const here=import.meta.dirname,root=join(here,'../../../..'),WORKERS=3,LIMIT_MS=300_000;
const wanted=process.argv.slice(2);
const queue=(await readdir(here)).filter(f=>f.endsWith('.sim.cjs')&&(!wanted.length||wanted.some(w=>f.startsWith(w)))).sort();
if(!queue.length)throw Error(`No scenario matches ${wanted.join(', ')}`);

const port=await new Promise((resolve,reject)=>{const probe=createServer().once('error',reject).listen(0,'127.0.0.1',()=>{const {port}=probe.address();probe.close(()=>resolve(port));});});
const origin=`http://127.0.0.1:${port}`,data=await mkdtemp(join(tmpdir(),'trail-simulation-'));
const server=spawn(process.execPath,['apps/server/dist/main.js'],{cwd:root,stdio:['ignore','pipe','pipe'],env:{...process.env,HOST:'127.0.0.1',PORT:String(port),DATA_DIR:data,PAIRING_ORIGINS:origin,ALLOW_USB_LOOPBACK:'true',AI_PROVIDER:'mock',OPENAI_API_KEY:'',SENTRY_ENABLED:'false'}});
let log='';for(const stream of [server.stdout,server.stderr])stream.on('data',chunk=>{log=(log+chunk).slice(-6000);});
const stopped=new Promise(resolve=>server.once('exit',resolve));

const run=file=>new Promise(resolve=>{
  const started=Date.now(),child=spawn(process.execPath,[join(here,file)],{timeout:LIMIT_MS,env:{...process.env,TRAIL_TEST_ORIGIN:origin,SIM_DATA_DIR:data}});
  let output='';for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{output+=chunk;});
  child.once('exit',code=>{console.log(`\n${code===0?'ok':'FAILED'} ${file} (${Math.round((Date.now()-started)/1000)}s)\n${output.trimEnd()}`);resolve(code===0);});
});
try{
  for(let i=0;;i++){
    if(server.exitCode!==null||i===100)throw Error(`The Trail API did not start; run pnpm build first.\n${log}`);
    if(await fetch(`${origin}/api/health`).then(r=>r.ok,()=>false))break;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  const results=[];await Promise.all(Array.from({length:WORKERS},async()=>{while(queue.length)results.push(await run(queue.shift()));}));
  if(results.includes(false))process.exitCode=1;
  else console.log('\nEvery simulated headset scenario passed. This is emulation, not hardware acceptance.');
}finally{server.kill();await stopped;await rm(data,{recursive:true,force:true});}
