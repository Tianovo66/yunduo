import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, ArrowLeft, CalendarDays, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth-context';
import { coachService, type CoachType, type CoachPlan, type CoachExercise, type CoachOverview, type CoachTask } from '@/lib/learning-coach';

const typeNames:Record<CoachType,string>={single:'单选',multiple:'多选',judge:'判断',fill:'填空',numeric:'数值',short_answer:'简答'};
const statusNames:Record<string,string>={pending:'待开始',in_progress:'进行中',completed:'已完成',submitted_review:'已提交，待核对',skipped:'已跳过'};
const label='block text-sm font-medium text-ink';
const select='mt-2 min-h-11 w-full rounded-xl border border-line bg-white px-3 text-sm text-ink focus-visible:outline-primary-500 disabled:opacity-60';
const primary='min-h-11 bg-primary-400 text-ink hover:bg-primary-300';
export default function LearningCoachPanel(){
  const {user}=useAuth();return user?<CoachPanel key={user.id}/>:null;
}
function CoachPanel(){
  const [open,setOpen]=useState(false),[overview,setOverview]=useState<CoachOverview|null>(null);
  const [subject,setSubject]=useState(''),[days,setDays]=useState(7),[minutes,setMinutes]=useState(30),[goal,setGoal]=useState('日常课程学习');
  const [exam,setExam]=useState(''),[base,setBase]=useState('');
  const [types,setTypes]=useState<CoachType[]>(['single','multiple','judge','fill','short_answer']),[source,setSource]=useState('bank');
  const [plan,setPlan]=useState<CoachPlan|null>(null),[exercise,setExercise]=useState<CoachExercise|null>(null);
  const [answer,setAnswer]=useState(''),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false);
  const [error,setError]=useState(''),[notice,setNotice]=useState('');
  const alive=useRef(true),running=useRef(false),started=useRef(Date.now()),questionHeading=useRef<HTMLHeadingElement>(null);
  const requestKey=useRef(''),requestConfig=useRef('');
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{
    if(!open)return;
    let active=true;setLoading(true);setError('');
    void coachService.overview().then(value=>{
      if(!active)return;setOverview(value);
      const preferred=value.evidence.topics.find(t=>t.subjectName==='飞行原理');
      setSubject(current=>current || (preferred?String(preferred.subjectId):''));
    }).catch(e=>{if(active)setError(e instanceof Error?e.message:'学习记录读取失败，请重试');}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[open]);
  async function run(action:()=>Promise<void>){
    if(running.current)return;running.current=true;setBusy(true);setError('');setNotice('');
    try{await action();}catch(e){if(alive.current)setError(e instanceof Error?e.message:'操作未完成，请重试');}
    finally{running.current=false;if(alive.current)setBusy(false);}
  }
  function showExercise(value:CoachExercise){setExercise(value);setAnswer(value.answerRaw ?? '');setReason(value.reasonRaw ?? '');started.current=Date.now();requestAnimationFrame(()=>questionHeading.current?.focus());}
  async function refreshPlan(id:string){try{const value=await coachService.plan(id);if(alive.current)setPlan(value);}catch{if(alive.current)setNotice('操作结果已保存，任务列表暂未刷新。请重新读取计划。');}}
  function preview(event:FormEvent){event.preventDefault();if(!types.length){setError('请至少选择一种题型');return;}
    const config=JSON.stringify({subject,days,minutes,goal,exam,base,types,source});
    if(config!==requestConfig.current){requestConfig.current=config;requestKey.current=globalThis.crypto.randomUUID();}
    void run(async()=>{const value=await coachService.preview({subject:subject?Number(subject):undefined,days,minutes,goal,exam,base,types,source,key:requestKey.current});if(alive.current){setPlan(value);setExercise(null);}});
  }
  function startTask(task:CoachTask){if(!plan)return;void run(async()=>{
    let value=task.exerciseId?await coachService.exercise(task.exerciseId):await coachService.start(plan.id,task.id);
    if(!value.result && new Date(value.expiresAt).getTime()<=Date.now())value=await coachService.start(plan.id,task.id);
    if(alive.current)showExercise(value);await refreshPlan(plan.id);
  });}
  function respond(action:'answer'|'hint'|'explain'){if(!exercise)return;const id=exercise.id,planId=exercise.planId;
    void run(async()=>{const value=await coachService.respond(id,{action,...(action==='answer'?{answer,reason,seconds:Math.min(86400,Math.max(0,Math.round((Date.now()-started.current)/1000)))}:{})});
      if(alive.current){setExercise(value);if(value.result){setAnswer(value.answerRaw ?? answer);setReason(value.reasonRaw ?? reason);}}await refreshPlan(planId);
      if(value.result){try{const latest=await coachService.overview();if(alive.current)setOverview(latest);}catch{if(alive.current)setNotice('作答已保存，推荐依据暂未刷新。下次预览会读取最新记录。');}}});
  }
  const subjects=[...new Map((overview?.evidence.topics ?? []).map(t=>[t.subjectId,t.subjectName])).entries()];
  const topics=(overview?.evidence.topics ?? []).filter(t=>!subject || t.subjectId===Number(subject));
  const bankJudge=exercise?.type==='judge' && exercise.source==='reviewed_bank';
  const options=exercise?.options.length?exercise.options:exercise?.type==='judge'?[{label:bankJudge?'A':'正确',text:'正确'},{label:bankJudge?'B':'错误',text:'错误'}]:[];
  return <section aria-label="我的学习计划" className="mt-5 border-t border-line pt-5 text-ink">
    <button type="button" aria-expanded={open} onClick={()=>setOpen(value=>!value)} className="flex min-h-12 w-full items-center gap-3 text-left focus-visible:outline-primary-500">
      <CalendarDays size={22} className="shrink-0 text-primary-600" aria-hidden="true"/>
      <span className="min-w-0 flex-1"><span className="block text-base font-bold">根据我的记录安排学习</span><span className="mt-1 block text-sm leading-relaxed text-ink/75">查看推荐依据，开始针对性练习</span></span>
      <ArrowRight size={18} aria-hidden="true" className={open?'rotate-90 transition-transform':'transition-transform'}/>
    </button>
    {open && <div className="pt-5">
      {error && <p role="alert" className="mb-4 text-sm leading-relaxed text-red-700">{error}</p>}
      {notice && <p role="status" className="mb-4 text-sm leading-relaxed text-ink/80">{notice}</p>}
      {loading && <p role="status" className="py-4 text-sm">正在读取本人学习记录…</p>}
      {!loading && !overview && <Button variant="outline" className="min-h-11" onClick={()=>{setOpen(false);setTimeout(()=>setOpen(true),0);}}><RefreshCw size={16} className="mr-2"/>重新读取记录</Button>}
      {overview && !exercise && <>
        <form onSubmit={preview} className="space-y-4">
          <label className={label}>学习科目<select aria-label="学习科目" className={select} value={subject} disabled={busy} onChange={e=>setSubject(e.target.value)}><option value="">全部已有科目</option>{subjects.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
          <label className={label}>学习目标<Input className="mt-2 min-h-11" value={goal} disabled={busy} maxLength={500} required onChange={e=>setGoal(e.target.value)}/></label>
          <label className={label}>考试日期（可选）<Input className="mt-2 min-h-11" type="date" value={exam} disabled={busy} onChange={e=>setExam(e.target.value)}/></label>
          {base && <p role="status" className="text-sm leading-relaxed text-ink/80">根据最新记录重新规划，原计划与作答保留。可调整上方目标后预览。</p>}
          <div className="grid grid-cols-2 gap-3"><label className={label}>计划天数<Input className="mt-2 min-h-11" type="number" min={1} max={14} value={days} disabled={busy} required onChange={e=>setDays(Number(e.target.value))}/></label>
            <label className={label}>每天可用分钟<Input className="mt-2 min-h-11" type="number" min={5} max={120} value={minutes} disabled={busy} required onChange={e=>setMinutes(Number(e.target.value))}/></label></div>
          <fieldset><legend className={label}>希望练习的题型</legend><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">{(Object.keys(typeNames) as CoachType[]).map(type=><label key={type} className="inline-flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary-600" disabled={busy} checked={types.includes(type)} onChange={e=>setTypes(current=>e.target.checked?[...current,type]:current.filter(t=>t!==type))}/>{typeNames[type]}</label>)}</div></fieldset>
          <label className={label}>题目来源<select aria-label="题目来源" className={select} value={source} disabled={busy} onChange={e=>setSource(e.target.value)}><option value="bank">现有审核题库</option><option value="generated" disabled={!overview.generation.generationEnabled}>依据知识资料生成{overview.generation.generationEnabled?'':'（待接通）'}</option></select></label>
          {!overview.generation.generationEnabled && <p className="text-xs leading-relaxed text-ink/75">{overview.generation.reason}。当前可以使用已有审核题，原数值自测入口保留。</p>}
          <Button type="submit" className={`w-full ${primary}`} disabled={busy || !topics.length}>{busy?'正在处理…':'预览我的学习计划'}</Button>
        </form>
        <details className="mt-5 border-t border-line pt-4"><summary className="min-h-11 cursor-pointer text-sm font-medium">推荐依据与记录范围</summary>
          <p className="mt-2 text-xs leading-relaxed text-ink/75">近{overview.evidence.windowDays}天；{overview.evidence.countingBasis}</p>
          {!topics.length?<p className="py-3 text-sm">当前范围暂无可用于规划的知识点与审核题。</p>:<ul className="mt-2 divide-y divide-line">{topics.slice(0,12).map(t=><li key={t.topicId} className="py-3 text-sm"><p className="font-medium">{t.topicName}</p><p className="mt-1 leading-relaxed text-ink/80">{t.recommendation}</p><p className="mt-1 text-xs text-ink/75">独立证据 {t.independentAttempts} 次 · 辅助状态未知的历史首答 {t.historicalAttempts} 次 · 待核对 {t.pendingReview} 次</p></li>)}</ul>}
          {topics.length>12 && <p className="mt-2 text-xs text-ink/75">这里只列前12个知识点，规划使用当前学科的完整可用范围。</p>}
          {overview.evidence.limitations.map(item=><p key={item} className="mt-2 text-xs leading-relaxed text-ink/75">{item}</p>)}
        </details>
        {overview.plans.length>0 && <label className={`${label} mt-5`}>读取已有计划<select aria-label="读取已有计划" className={select} disabled={busy} value={plan?.status!=='draft'?plan?.id ?? '':''} onChange={e=>{if(e.target.value)void run(async()=>{const value=await coachService.plan(e.target.value);if(alive.current)setPlan(value);});}}><option value="">选择一个计划</option>{overview.plans.map(p=><option key={p.id} value={p.id}>{p.config.goal} · {p.status==='completed'?'已完成':'已采纳'}</option>)}</select></label>}
      </>}
      {plan && !exercise && <div className="mt-6 border-t border-line pt-5">
        <h3 className="text-base font-bold">{plan.status==='draft'?'计划预览':'我的学习任务'}</h3>
        <p className="mt-2 text-sm leading-relaxed text-ink/80">{plan.explanation}</p>
        <p className="mt-2 text-sm">共{plan.tasks.length}项任务；{plan.tasks.filter(t=>t.status==='completed').length}项已完成。题库供给和时间约束可能使任务少于预算。</p>
        {plan.status==='draft' && <Button className={`mt-4 w-full ${primary}`} disabled={busy} onClick={()=>void run(async()=>{const value=await coachService.confirm(plan.id);if(alive.current){setPlan(value);setBase('');requestConfig.current='';requestKey.current='';setOverview(current=>current?{...current,plans:[value,...current.plans.filter(p=>p.id!==value.id)]}:current);}})}>采纳并保存计划</Button>}
        {plan.status!=='draft' && <Button variant="outline" className="mt-4 min-h-11" disabled={busy} onClick={()=>{setBase(plan.id);setGoal(plan.config.goal);setDays(plan.config.days);setMinutes(plan.config.minutesPerDay);setTypes(plan.config.questionTypes);setSource(plan.config.source);setExam(plan.config.examDate || '');setSubject(plan.config.subjectId?String(plan.config.subjectId):'');requestConfig.current='';setNotice('已带入原计划设置，请在上方预览基于最新记录的新计划。');}}>根据最新记录重新规划</Button>}
        <details className="mt-4 text-sm"><summary className="min-h-11 cursor-pointer">计划版本与调整记录（当前第{plan.version}版）</summary><ul className="space-y-2 text-xs leading-relaxed text-ink/75">{plan.events.map((item,i)=><li key={i}>第{item.version}版 · {new Date(item.at).toLocaleString('zh-CN')} · {({preview:'生成预览',confirm:'采纳计划',start:'开始练习',answer:'保存作答',postpone:'延期任务',skip:'跳过任务'} as Record<string,string>)[item.action] || item.action}{item.scheduledDate?` · ${item.scheduledDate}`:''}</li>)}</ul></details>
        <ol className="mt-4 divide-y divide-line">{plan.tasks.map(task=><li key={task.id} className="py-4"><p className="text-xs text-ink/75">{task.scheduledDate} · 预计{task.estimatedMinutes}分钟 · {statusNames[task.status] || task.status}</p><p className="mt-1 font-medium">{task.topicName}</p><p className="mt-1 text-sm leading-relaxed text-ink/80">{task.reason}</p>
          {plan.status!=='draft' && task.status!=='skipped' && <div className="mt-3 flex flex-wrap gap-2"><Button className={primary} disabled={busy} onClick={()=>startTask(task)}>{task.exerciseId?'继续或查看作答':'开始一道练习'}</Button>
            {['pending','in_progress'].includes(task.status) && <><Button variant="outline" className="min-h-11" disabled={busy} onClick={()=>void run(async()=>{const value=await coachService.changeTask(plan.id,task.id,'postpone');if(alive.current)setPlan(value);})}>延期一天</Button><Button variant="ghost" className="min-h-11" disabled={busy} onClick={()=>void run(async()=>{const value=await coachService.changeTask(plan.id,task.id,'skip');if(alive.current)setPlan(value);})}>跳过</Button></>}
          </div>}
        </li>)}</ol>
      </div>}
      {exercise && <div>
        <Button variant="ghost" className="mb-3 min-h-11 px-0" disabled={busy} onClick={()=>setExercise(null)}><ArrowLeft size={16} className="mr-2"/>返回学习任务</Button>
        <h3 ref={questionHeading} tabIndex={-1} className="text-base font-bold outline-none">{typeNames[exercise.type]}练习</h3>
        <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed">{exercise.stem}</p>
        {options.length>0 && <fieldset className="mt-3 space-y-2"><legend className="sr-only">选择答案</legend>{options.map(o=><label key={o.label} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-line p-3 text-sm"><input type={exercise.type==='multiple'?'checkbox':'radio'} name="coach-answer" className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600" disabled={busy || Boolean(exercise.result)} checked={exercise.type==='multiple'?answer.split(',').includes(o.label):answer===o.label} onChange={e=>setAnswer(current=>exercise.type==='multiple'?(e.target.checked?[...current.split(',').filter(Boolean),o.label]:current.split(',').filter(v=>v!==o.label)).join(','):o.label)}/><span>{o.label}. {o.text}</span></label>)}</fieldset>}
        {!exercise.result && <>
          <label htmlFor="coach-answer-raw" className={`${label} mt-4`}>你的作答{exercise.unit?`（单位${exercise.unit}）`:''}</label><textarea id="coach-answer-raw" className={`${select} min-h-24 py-3`} maxLength={5000} disabled={busy} value={answer} onChange={e=>setAnswer(e.target.value)}/>
          <label htmlFor="coach-reason-raw" className={`${label} mt-4`}>判断依据（可选）</label><textarea id="coach-reason-raw" className={`${select} min-h-20 py-3`} maxLength={2000} disabled={busy} value={reason} onChange={e=>setReason(e.target.value)}/>
          <div className="mt-4 flex flex-wrap gap-2"><Button className={primary} disabled={busy || !answer.trim()} onClick={()=>respond('answer')}>{busy?'正在处理…':'提交并保存作答'}</Button><Button variant="outline" className="min-h-11" disabled={busy} onClick={()=>respond('hint')}>给我提示</Button><Button variant="ghost" className="min-h-11" disabled={busy} onClick={()=>respond('explain')}>查看解析</Button></div>
        </>}
        {exercise.hint && <p role="status" className="mt-4 text-sm leading-relaxed">提示：{exercise.hint}</p>}
        {exercise.solutionSeen && !exercise.result && <p className="mt-4 text-sm text-ink/80">已查看解析，后续作答会保留这一辅助记录。</p>}
        {exercise.result && <div className="mt-5 border-t border-line pt-4" role="status"><p className="font-medium">{exercise.result.status==='needs_review'?'原文已保存，评价待核对':exercise.result.correct?'本次作答正确':'本次作答尚未正确'}</p><p className="mt-2 whitespace-pre-wrap break-words text-sm">你的作答：{exercise.answerRaw}</p>{exercise.reasonRaw && <p className="mt-2 whitespace-pre-wrap break-words text-sm">判断依据：{exercise.reasonRaw}</p>}<p className="mt-2 text-sm leading-relaxed">{exercise.result.feedback}</p>{exercise.result.items?.map(item=><p key={item.id} className="mt-2 text-sm leading-relaxed">{item.criterion}：{item.feedback}</p>)}<p className="mt-2 text-xs text-ink/75">{exercise.personalRecordSaved?'已保存到本人学习记录':'个人记录尚未保存'}</p></div>}
        {exercise.referenceAnswer && <div className="mt-5 space-y-3 border-t border-line pt-4 text-sm leading-relaxed"><p className="font-medium">参考答案与说明</p><p className="whitespace-pre-wrap break-words">{exercise.referenceAnswer}</p><p className="whitespace-pre-wrap break-words">{exercise.explanation}</p>{exercise.sources.map((item,i)=><p key={i} className="text-xs text-ink/75">依据：{item.file} · {item.locator}</p>)}</div>}
      </div>}
    </div>}
  </section>;
}
