const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const {root,plan,snapshot,compose,markdown}=require('./cz005-unified.cjs');
assert.equal(process.env.CZ005_MODEL_PROVIDER,'configured','Explicit configured model opt-in required');
assert.equal(process.env.CZ005_PERFORMANCE,'isolated','Explicit isolated performance opt-in required');
const p=plan(),started=new Date(),stamp=started.toISOString().replace(/[:.]/g,'-');
const folder='比赛资料/传智杯/验收与证据/';
const manifest={record_type:'unified_execution_manifest',run_id:'CZ005-all-'+stamp,started_at:started.toISOString(),
 source_base_commit:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),source_sha256:snapshot(),
 phases:{isolated:p.isolated,live:p.live,performance:p.performance},required_cases:100,required_repetitions:214};
const manifestPath=folder+'CZ005_all_manifest_'+stamp+'.json',checkpointPath=folder+'CZ005_all_checkpoint_'+stamp+'.json';
fs.writeFileSync(path.join(root,manifestPath),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
const phases=[];
function execute(name,script,args=[]){return new Promise((resolve,reject)=>{
 const child=spawn(process.execPath,[script,...args],{cwd:root,env:process.env,stdio:['ignore','pipe','pipe'],windowsHide:true});
 let buffer='',report=null;
 child.stdout.on('data',chunk=>{buffer+=chunk.toString();let end;while((end=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);process.stdout.write(name+': '+line+'\n');try{const v=JSON.parse(line);if(v.report)report=v.report;}catch{}}});
 child.stderr.on('data',()=>{process.stderr.write(name+': child diagnostic; inspect its final report if available.\n');});
 child.once('error',reject);child.once('close',(code,signal)=>resolve({name,report,exit_code:code,signal:signal||null,script,argv:args}));
});}
async function main(){
 for(const [name,script,args] of [['isolated','tools/run_cz005.cjs',[]],['live','tools/run_cz005_live.cjs',[p.live.join(',')]],['performance','tools/run_cz005_performance.cjs',[]]]){
  fs.writeFileSync(path.join(root,checkpointPath),JSON.stringify({manifest:manifestPath,active_phase:name,phases},null,2)+'\n');
  const phase=await execute(name,script,args);phases.push(phase);
  fs.writeFileSync(path.join(root,checkpointPath),JSON.stringify({manifest:manifestPath,active_phase:null,phases},null,2)+'\n');
 }
 const report=compose(manifest,phases);report.manifest={path:manifestPath};
 const dest=folder+'CZ005_all_'+stamp+'.json',md=folder+'CZ005_百例执行总报告_'+stamp+'.md';report.markdown_report=md;
 fs.writeFileSync(path.join(root,dest),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 fs.writeFileSync(path.join(root,md),markdown(report,dest),{flag:'wx'});
 console.log(JSON.stringify({report:dest,markdown:md,execution_complete:report.execution_complete,...report.summary}));
 if(!report.execution_complete||!report.quality_all_passed)process.exitCode=1;
}
main().catch(()=>{console.error('Unified execution stopped; inspect its checkpoint and child processes before resuming.');process.exitCode=1;});
