const str=(description,maxLength=500)=>({type:'string',description,maxLength});
const int=(min,max,description)=>({type:'integer',minimum:min,maximum:max,description});
export const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const uuid={type:'string',format:'uuid',description:'工具真实返回的本人对象ID，不得自造'};
export const code=str('飞问App本次授权产生的短期女娲学习码，有效5分钟，最多40次；不是用户ID或登录JWT',32);
code.minLength=32;code.pattern='^[A-Za-z0-9_-]{32}$';
const filter={subject_id:int(1,2147483647,'飞问题库真实学科ID，可省略表示全部已有学科'),window_days:{...int(1,365,'证据统计窗口，天'),default:30}};
export const types=['single','multiple','judge','fill','numeric','short_answer'];
const props={
  summary:{},trend:{days:{...int(1,30,'统计天数，含重做，不能当作独立样本'),default:7}},
  evidence:filter,
  preview:{...filter,days:{...int(1,14,'计划天数'),default:7},minutes_per_day:{...int(5,120,'每日可用分钟'),default:30},goal:str('学生学习目标；法规问题依据适用条款，不凭教材覆盖条款'),
    exam_date:{type:'string',format:'date',description:'可选考试日期'},base_plan_id:uuid,question_types:{type:'array',items:{type:'string',enum:types},minItems:1,maxItems:6,uniqueItems:true},
    source:{type:'string',enum:['bank','generated'],description:'已有审核题或知识库命题，不静默替换；generated须先完成扣子工作流配置'},request_key:{type:'string',pattern:'^[A-Za-z0-9_-]{8,64}$',description:'同次预览重试复用，不同设置或新计划更换'}},
  plan:{plan_id:uuid},confirm:{plan_id:uuid},task:{plan_id:uuid,task_id:uuid,action:{type:'string',enum:['postpone','skip']}},
  start:{plan_id:uuid,task_id:uuid},exercise:{exercise_id:uuid},
  bind:{topic_id:int(1,2147483647,'飞问标准知识点ID'),exercise_token:str('首次作答前的真实练习令牌',100)},
  sync:{topic_id:int(1,2147483647,'飞问标准知识点ID，必须来自本人证据或飞问题库，不按名称猜测'),exercise_token:str('女娲原创练习工具真实返回的exercise_token，不向学生展示或自行生成',100)},
  respond:{exercise_id:uuid,action:{type:'string',enum:['answer','hint','explain'],default:'answer'},answer_raw:str('学生作答原文；不能代答或改写；不会与提示请求不记为答错',5000),reason_raw:str('学生文字依据原文，可选',2000),used_time:int(0,86400,'实际作答用时，秒')},
};
const required={preview:['goal','question_types','source','request_key'],evidence:[],trend:[],respond:['exercise_id','action'],summary:[]};
const descriptions={summary:'读取本人真实学习概览与已采纳计划',trend:'读取本人真实答题趋势，包含重做',evidence:'读取本人按知识点的首答、提示、待核对及到期复习证据',preview:'根据本人证据预览学习计划，不直接采纳',plan:'恢复本人学习计划与版本记录',confirm:'学生明确采纳后保存计划',task:'按学生要求延期或跳过本人任务',start:'开始或恢复本人任务的一道练习',exercise:'恢复本人练习与已保存反馈',bind:'首次作答前将女娲练习绑定到当前授权学生',sync:'核验女娲原创练习的签名记录并写入本人飞问学习证据',respond:'保存本人作答原文或请求提示与解析'};
export const operations=Object.entries(props).map(([key,properties])=>({key,name:`flyask_${key}`,description:descriptions[key],scope:['preview','confirm','task'].includes(key)?'learning:plan':['start','respond','sync','bind'].includes(key)?'learning:practice':'learning:read',inputSchema:object({learning_code:code,...properties},['learning_code',...(required[key] || Object.keys(properties))])}));
const shaped=properties=>({type:'object',properties,additionalProperties:true});
const list=items=>({type:'array',items});
const evidence=shaped({schema_version:str('learning-evidence-v1'),counting_basis:str('统计口径'),data_source:str('flyask_authenticated_database'),is_demo:{type:'boolean'},generated_at:{type:'string',format:'date-time'},window_days:int(1,365,'统计天数'),truncated:{type:'boolean'},
  topics:list(shaped({topic_id:int(1,2147483647,'真实知识点ID'),topic_name:str('知识点名称'),subject_name:str('所属学科'),independent_correct:int(0,2147483647,'无辅助首次答对数'),review_attempts:int(0,2147483647,'重复复习次数'),independent_attempts:int(0,2147483647,'站内无辅助首次作答'),historical_attempts:int(0,2147483647,'辅助状态未知的历史首答'),assisted_attempts:int(0,2147483647,'使用辅助后的首答'),pending_review:int(0,2147483647,'待核对，不计确定对错'),due_questions:int(0,2147483647,'到期复习'),status:str('推荐规则状态，不是掌握度'),recommendation:str('依据与建议'),accuracy:{type:'number',nullable:true}})),limitations:list(str('数据口径与限制'))});
const plan=shaped({id:uuid,status:str('draft/active/completed'),version:int(1,2147483647,'版本'),config:shaped({goal:str('目标'),days:int(1,14,'计划天数'),minutes_per_day:int(5,120,'每日分钟')}),evidence,
  tasks:list(shaped({id:uuid,topic_id:int(1,2147483647,'知识点ID'),topic_name:str('知识点'),scheduled_date:{type:'string',format:'date'},status:str('pending/in_progress/completed/submitted_review/skipped'),reason:str('推荐依据'),exercise_id:uuid})),events:list(shaped({version:int(1,2147483647,'版本'),action:str('变更动作'),at:{type:'string',format:'date-time'}})),explanation:str('推荐规则说明')});
const exercise=shaped({id:uuid,plan_id:uuid,task_id:uuid,type:{type:'string',enum:types},stem:str('题干',5000),options:list(shaped({label:str('选项字母'),text:str('选项正文',3000)})),unit:str('单位'),hint:str('提示'),hint_level:int(0,3,'提示级别'),answer_raw:{type:'string',nullable:true},reason_raw:{type:'string',nullable:true},
  personal_record_saved:{type:'boolean'},reference_answer:str('提交或主动查看解析后才返回',6000),explanation:str('解析',6000),result:{...shaped({status:str('graded/needs_review'),correct:{type:'boolean',nullable:true},score:{type:'number',nullable:true},max_score:{type:'number'},feedback:str('反馈',3000)}),nullable:true},sources:list(shaped({file:str('真实资料名'),locator:str('条款或真实位置'),quote:str('原文片段',8000)}))});
const outputs={summary:shaped({evidence,plans:list(plan),generation:shaped({generation_enabled:{type:'boolean'},reason:str('配置状态')})}),trend:shaped({data_source:str('flyask_authenticated_api'),is_demo:{type:'boolean'},days:int(1,30,'统计天数'),counting_basis:str('answer_attempts_including_retries'),trend:list(shaped({date:{type:'string',format:'date'},total:int(0,2147483647,'作答次数，含重做'),correct:int(0,2147483647,'答对次数'),accuracy_percent:{type:'number',nullable:true}})),limitations:list(str('口径限制'))}),evidence,preview:plan,plan,confirm:plan,task:plan,start:exercise,exercise,bind:exercise,sync:exercise,respond:exercise};
export function openApi(base='https://flyaskagent.cn'){
    return {openapi:'3.0.3',info:{title:'云朵女娲本人学习闭环',version:'1.1.0',description:'飞问App真实登录授权的学习码连接本人知识点证据、学习计划、女娲练习写回与后续诊断；不接收任意userId。'},servers:[{url:base+'/plugins/nuwa-learning'}],security:[],paths:Object.fromEntries(operations.map(op=>['/'+op.key,{post:{operationId:op.name,summary:op.description,description:`所需授权范围：${op.scope}。身份只由learning_code绑定，不采信对话中的用户ID。`,requestBody:{required:true,content:{'application/json':{schema:op.inputSchema}}},responses:{200:{description:'已核验的真实结果',content:{'application/json':{schema:outputs[op.key]}}},400:{description:'参数不合法'},401:{description:'本人授权缺失、过期或原登录已失效'},403:{description:'授权范围不足或来源不允许'},404:{description:'未找到本人对象'},409:{description:'状态冲突、练习未完成或首次答案不能覆盖'},410:{description:'练习过期'},422:{description:'题库、资料依据或知识点映射不足'},429:{description:'限流或额度已达上限'},503:{description:'真实后端未部署或暂不可用；不能伪装成功'}}}}]))};
}
