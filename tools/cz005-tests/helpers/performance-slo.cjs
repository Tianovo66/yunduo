// Product SLO evaluation for the controlled performance layer.
//
// Thresholds and their derivation live in
//   比赛资料/传智杯/参赛材料/CZ005_性能SLO定义_20261117.md
// and are frozen into每个 CZ005_performance_gate_*.json before measurement.
//
// This module is deliberately shared by the measuring test and by the
// independent verifier, so the verifier can recompute a verdict from the raw
// per-request records and compare it against what the run reported.
'use strict';

const quantile=(values,p)=>values.length?[...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]:null;

const successP95=group=>quantile((group.records||[]).filter(r=>r.status==='success').map(r=>r.elapsed_ms),0.95);

// Only these stop reasons are correctness violations; a budget stop is the
// declared behaviour of P004 and must not be scored as an SLO breach.
const ISOLATION_STOPS=new Set(['identity_or_thread_violation','duplicate_history_write','state_validation_failed']);

function check(name,target,observed,pass,note){
 return {name,target,observed,pass,...(note?{note}:{})};
}

// Which latency budget applies to which measured group of a case.
function latencyTargets(caseId,slo){
 if(caseId==='P001')return [{group:'measured',limit:slo.hot_single_user_p95_ms},{group:'cold',limit:slo.cold_first_request_p95_ms}];
 if(caseId==='P002'||caseId==='P003')return [{group:'measured',limit:slo.low_concurrency_p95_ms}];
 if(caseId==='P004')return [{group:'measured',limit:slo.high_concurrency_p95_ms}];
 return [{group:'measured',limit:slo.soak_p95_ms}];
}

function groupsOf(caseId,measurement){
 return caseId==='P001'
  ?{cold:measurement.cold,warmup:measurement.warmup,measured:measurement.measured}
  :{measured:measurement.measured};
}

function evaluateSlo(caseId,measurement,slo){
 if(!slo)return {verdict:'blocked',block_reason:'product_slo_not_frozen',checks:[]};
 const groups=groupsOf(caseId,measurement),checks=[];

 for(const {group,limit} of latencyTargets(caseId,slo)){
  const g=groups[group];
  if(!g){checks.push(check('p95_ms:'+group,limit,null,false,'group missing from measurement'));continue;}
  const observed=successP95(g);
  checks.push(check('p95_ms:'+group,limit,observed,observed!==null&&observed<=limit));
 }

 // Errors: the isolated layer has no external dependency, so any non-success
 // request is an application defect rather than environment noise.
 for(const [name,g] of Object.entries(groups)){
  if(!g)continue;
  checks.push(check('error_rate:'+name,slo.error_rate_max,g.error_rate,
   g.error_rate!==null&&g.error_rate<=slo.error_rate_max));
 }

 // Identity and state isolation are correctness properties; they are never
 // traded away for throughput.
 for(const [name,g] of Object.entries(groups)){
  if(!g)continue;
  checks.push(check('state_validation:'+name,'pass',g.state_validation,g.state_validation==='pass'));
 }
 const stop=measurement.measured&&measurement.measured.stop_reason||null;
 checks.push(check('isolation_stop_reason',slo.state_isolation_violations_max,
  ISOLATION_STOPS.has(stop)?stop:null,!ISOLATION_STOPS.has(stop)));

 // Sustained run must not degrade materially inside the soak window.
 if(caseId==='P005'){
  const windows=Array.isArray(measurement.windows)?measurement.windows:[];
  const first=windows.length?successP95(windows[0]):null;
  const last=windows.length?successP95(windows[windows.length-1]):null;
  if(first===null||last===null||first===0){
   checks.push(check('soak_p95_drift_ratio',slo.soak_p95_drift_ratio_max,null,true,
    'not applicable: a soak window has no successful request to compare'));
  }else{
   const ratio=last/first;
   checks.push(check('soak_p95_drift_ratio',slo.soak_p95_drift_ratio_max,+ratio.toFixed(4),
    ratio<=slo.soak_p95_drift_ratio_max));
  }
 }

 return {verdict:checks.every(c=>c.pass)?'pass':'fail',checks};
}

module.exports={evaluateSlo,successP95,quantile};
