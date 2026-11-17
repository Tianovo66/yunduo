const express=require('express');
const {ok}=require('../config/response');
const {asyncHandler}=require('../utils/asyncHandler');
const {createLearningCoach}=require('../services/learningCoach');
const {createCozeLearningWorkflow}=require('../services/cozeLearningWorkflow');
const {exact,fail}=require('../services/learningEvidence');
function createRouter(service){
  const router=express.Router();
  router.use((req,_res,next)=>{
    if(!Number.isSafeInteger(req.user?.id) || req.user?.service || req.authMode==='service' || req.headers['x-skyask-service-token'])return next(fail(403,'个人学习计划需要当前学生本人登录'));
    next();
  });
  for(const key of ['id','taskId'])router.param(key,(_req,_res,next,value)=>next(/^[a-f0-9-]{36}$/i.test(value)?undefined:fail(400,'标识格式无效')));
  const scopeInput=req=>{exact(req.query,['subject_id','window_days']);
    for(const value of Object.values(req.query))if(typeof value!=='string' || !/^\d+$/.test(value))throw fail(400,'筛选参数必须为单个整数');
    return {subject_id:req.query.subject_id==null?null:Number(req.query.subject_id),window_days:req.query.window_days==null?30:Number(req.query.window_days)};};
  const run=fn=>asyncHandler(async(req,res)=>{if(!['/coach','/evidence'].includes(req.path))exact(req.query,[]);return ok(res,await fn(req));});
  router.get('/coach',run(req=>service.overview(req.user.id,scopeInput(req))));
  router.get('/evidence',run(req=>service.evidence(req.user.id,scopeInput(req))));
  router.post('/plans/preview',run(req=>service.preview(req.user.id,req.body)));
  router.get('/plans/:id',run(req=>service.get(req.user.id,req.params.id)));
  router.post('/plans/:id/confirm',run(req=>{exact(req.body,[]);return service.confirm(req.user.id,req.params.id);}));
  router.post('/plans/:id/tasks/:taskId',run(req=>service.changeTask(req.user.id,req.params.id,req.params.taskId,req.body)));
  router.post('/plans/:id/tasks/:taskId/start',run(req=>{exact(req.body,[]);return service.start(req.user.id,req.params.id,req.params.taskId);}));
  router.post('/external-practice/bind',run(req=>service.bindExternal(req.user.id,req.body)));
  router.post('/external-practice/sync',run(req=>service.syncExternal(req.user.id,req.body)));
  router.get('/exercises/:id',run(req=>service.session(req.user.id,req.params.id)));
  router.post('/exercises/:id/respond',run(async req=>{
    let result;
    try {
      result=await service.respond(req.user.id,req.params.id,req.body);
    } catch (error) {
      if (error.statusCode || error.status || (req.body?.action ?? 'answer') !== 'answer') throw error;
      throw Object.assign(fail(503,'作答未能保存，请保留原答案并重试。'), {cause:error});
    }
    const {invalidate}=require('../config/cache');invalidate(`stats:${req.user.id}`);invalidate(`mistakes:${req.user.id}`);return result;
  }));
  return router;
}
let cached;
// Lazy construction keeps importing routes from opening or initializing a database.
const lazy=new Proxy({}, {get(_target,key){cached ||= createLearningCoach({repo:require('../db/personalLearning'),generator:require('../config/env').localAgent.enabled?require('../services/localGenerator').createLocalGenerator():createCozeLearningWorkflow(),practiceVerifier:require('../services/nuwaPracticeSync').createNuwaPracticeVerifier()});return cached[key];}});
module.exports=createRouter(lazy);
module.exports.createRouter=createRouter;
