// Freeze before collection; no production traffic or paid model requests.
//
// product_slo was null until 2026-11-17, which left every performance case
// recorded as blocked. Thresholds below are derived from a user-facing latency
// budget, not from earlier measurements; the derivation and the disclosure that
// prior results were visible when they were written are in
// 比赛资料/传智杯/参赛材料/CZ005_性能SLO定义_20261117.md
const deepFreeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(deepFreeze);Object.freeze(value);}return value;};
module.exports=deepFreeze({environment:'loopback_scripted_provider_memory_repository',max_requests:750,max_model_calls:750,
 request_timeout_ms:15000,external_model_requests:0,
 product_slo:{
  version:'2026-11-17',
  scope:'application_orchestration_overhead_excluding_paid_model_latency',
  rationale:'比赛资料/传智杯/参赛材料/CZ005_性能SLO定义_20261117.md',
  blind_preregistration:false,
  disclosure:'Thresholds were written on 2026-11-17 while the 2026-11-06 measurements were already visible; they are derived from a 3s user-facing budget, not rounded from observed numbers.',
  hot_single_user_p95_ms:400,
  cold_first_request_p95_ms:8000,
  low_concurrency_p95_ms:800,
  high_concurrency_p95_ms:1500,
  soak_p95_ms:800,
  soak_p95_drift_ratio_max:2,
  error_rate_max:0,
  state_isolation_violations_max:0,
 },
 soak_ms:300000,soak_max_requests:300,
 stop_on:['identity_or_thread_violation','duplicate_history_write','request_or_model_budget'],cost_limit:0,
 cost_scope:'no_paid_provider_calls',profiles:[
  '解释升力方向','讲解升力与相对气流的关系','什么是升力方向，和竖直向上是否相同'
 ]});
