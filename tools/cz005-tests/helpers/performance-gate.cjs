// Freeze before collection; no production traffic or paid model requests.
module.exports=Object.freeze({environment:'loopback_scripted_provider_memory_repository',max_requests:750,max_model_calls:750,
 request_timeout_ms:15000,external_model_requests:0,product_slo:null,soak_ms:300000,soak_max_requests:300,
 stop_on:['identity_or_thread_violation','duplicate_history_write','request_or_model_budget'],cost_limit:0,
 cost_scope:'no_paid_provider_calls',profiles:Object.freeze([
  '解释升力方向','讲解升力与相对气流的关系','什么是升力方向，和竖直向上是否相同'
 ])});
