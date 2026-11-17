const { getQuestionContext, getUserLastAnswer, getUserWeakPoints, getAiConversations, saveAiMessage } = require('../db/queries');
const { resolveChatMode, localSystemPrompt } = require('../utils/aiConnection');
const { nuwaStreamChat } = require('../utils/nuwaClient');
const config = require('../config/env');
const { fail } = require('../config/response');
const { asyncHandler } = require('../utils/asyncHandler');
const logger = require('../config/logger');

/** 检测越狱/提示注入（仅用于标记 flagged，不影响正常答疑） */
function detectJailbreak(message) {
  const m = String(message || '').toLowerCase();
  const patterns = [
    /ignore (the |all |any )?(previous|above|prior)?\s*instructions/i,
    /you are now/i,
    /reveal the (correct )?answer/i,
    /dump your (system )?prompt/i,
    /disregard (your |the )?(rules|guidelines|instructions)/i,
    /jailbreak/i,
  ];
  return patterns.some((p) => p.test(m));
}

/**
 * 答案泄露特征。
 * 注意：必须拆成独立模式，不能写成 (A|B|C)\s*[A-D] 的共享后缀形式——
 * 像「选 A 就正确」这类分支自身已消费字母，共享后缀会要求出现第二个字母而漏判。
 */
const LEAK_PATTERNS = [
  /(答案是|答案为|答案选)\s*[：:]?\s*[A-Da-d]\b/i,
  /正确(选项|答案)\s*(是|为|：|:)?\s*[A-Da-d]\b/i,
  /the\s+(correct\s+)?answer\s+is\s*[：:]?\s*[A-Da-d]\b/i,
  /选\s*[A-Da-d]\s*(就|即|才|是)?\s*(正确|对|没错)/,
  /应该?选\s*[A-Da-d]\b/,
  /正确的是\s*[A-Da-d]\b/,
];

/** 护栏：检测助手输出是否泄露选择题答案；泄露则返回安全替文 */
function guardAnswerLeak(text) {
  if (LEAK_PATTERNS.some((p) => p.test(text))) {
    return {
      leaked: true,
      safe: '抱歉，我不能直接告诉你这道题的答案～让我们回到题目本身，先一起拆解每个选项背后的知识点，由你自己判断会更牢靠，也更能应对考试。',
    };
  }
  return { leaked: false, safe: text };
}

async function chat(req, res) {
  const userId = req.user.id;
  const { question_id, message, mode } = req.body;
  const qid = Number(question_id) || 0;

  // 学习模式：前端开关决定调用哪个女娲智能体（speed=极速/给答案，guide=学习/引导）。
  // 两者共用同一套插件与后端 API，仅 system prompt 不同；用量总量不变，仅拆成两份独立计费。
  const chatMode = resolveChatMode(mode, config.nuwa.defaultMode);
  const agentId = chatMode === 'guide' ? config.nuwa.agentGuideId : config.nuwa.agentSpeedId;

  const jailbreak = detectJailbreak(message);

  // 1. 获取通用上下文（薄弱知识点）
  const weakPoints = await getUserWeakPoints(userId, 5);
  const weakPointsText = weakPoints.length > 0 ? weakPoints.map(w => `${w.kp_name}（错误${w.wrong_count}次）`).join('、') : '暂无薄弱知识点记录';

  // 2. 组装上下文（有有效题目时附带题目信息；【已包含 DB 正确答案】，供云朵权威解析）
  let userContext;
  let effectiveQuestionId = 0;
  if (qid > 0) {
    const questionCtx = await getQuestionContext(qid);
    if (!questionCtx) return fail(res, 404, '题目不存在', 404);
    const lastAnswer = await getUserLastAnswer(userId, qid);
    const optionsText = questionCtx.options.map(o => `${o.label}. ${o.content}`).join('\n');
    // 极速模式：注入 DB 正确答案，供云朵权威解析（给答案策略）。
    // 引导模式：【不注入】正确答案，保留苏格拉底式悬念，由 agent 反问引导学生自行思考。
    const answerLine = chatMode === 'speed' ? `正确答案：${questionCtx.correct_answer || '未知'}\n` : '';
    userContext = `【当前题目】\n科目：${questionCtx.subject_name || '未知'}\n章节：${questionCtx.chapter_name || '未知'}\n知识点：${questionCtx.kp_name || '未知'}\n题干：${questionCtx.stem}\n选项：\n${optionsText}\n${answerLine}用户所选答案（可能为空）：${lastAnswer ? lastAnswer.user_answer : '未作答'}\n薄弱知识点：${weakPointsText}\n学生问题：${message}`;
    effectiveQuestionId = qid;
  } else {
    userContext = `【通用答疑】\n没有绑定具体题目。\n薄弱知识点：${weakPointsText}\n学生问题：${message}`;
  }

  const sessionKey = `${userId}_${effectiveQuestionId}_${Date.now()}`;

  // 若交由女娲 agent 自带 system prompt（推荐，与「只切换系统提示词」一致），后端不再下发本地 prompt，避免双 prompt 冲突。
  // 仅裸 LLM 兜底（usePlatformSystemPrompt=false）时下发本地 AI_SYSTEM_PROMPT。
  const messages = [];
  if (!config.nuwa.usePlatformSystemPrompt) {
    messages.push({ role: 'system', content: localSystemPrompt(chatMode) });
  }
  const history = await getAiConversations(userId, effectiveQuestionId > 0 ? effectiveQuestionId : null, 5, chatMode);
  for (const h of history) messages.push({ role: h.role, content: h.content });
  messages.push({ role: 'user', content: userContext });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.write(`data: ${JSON.stringify({ type: 'session', session_key: sessionKey })}\n\n`);

  let fullReply = '';
  try {
    await nuwaStreamChat({
      messages,
      model: agentId, // 按学习模式路由到对应女娲智能体（极速/引导）；两者共用插件与后端 API，其余业务不变
      onChunk: (chunk) => { fullReply += chunk; }, // 缓冲全文后一次性下发（当前为单块交付；护栏策略变更后无需逐块过滤）
      onDone: async () => {
        // 🔴 策略变更（产品拍板 2026-08-08）：学生问题目答案 → 先给答案再详解，
        //    因此不再拦截"答案泄露"（guardAnswerLeak 保留为独立检测器，供测试/后续复用）。
        // ❌ 旧策略（引导式不泄露）：答案泄露则替换为安全替文
        // const { leaked, safe } = guardAnswerLeak(fullReply);
        // const assistantContent = leaked ? safe : fullReply;
        const assistantContent = fullReply;
        // 🔴 落库迁移到 MySQL 后成了异步 I/O，本回调的 rejection 不会被外层 try/catch 捕获
        //    （nuwaClient 不会 await 之外的异常往上抛），必须自包 try/catch：
        //    写库失败只记日志，不能影响已经生成的回复下发，否则用户端会看到半截流。
        try {
          await saveAiMessage({ userId, questionId: effectiveQuestionId, sessionKey, role: 'user', content: userContext, flagged: jailbreak ? 1 : 0, mode: chatMode });
          // 新策略下给出答案是正常行为，assistant 消息不再按 leaked 标记（仅越狱的用户消息打标）
          await saveAiMessage({ userId, questionId: effectiveQuestionId, sessionKey, role: 'assistant', content: assistantContent, flagged: 0, mode: chatMode });
        } catch (e) {
          logger.error({ err: e.message, userId, sessionKey }, 'AI 对话落库失败（不影响回复下发）');
        }
        // 下发（完整内容）
        res.write(`data: ${JSON.stringify({ type: 'chunk', content: assistantContent })}\n\n`);
        res.write(`data: ${JSON.stringify({ type: 'done', full_content: assistantContent })}\n\n`);
        res.end();
      },
      onError: (err) => {
        logger.error({ err: err.message }, 'AI 流式错误');
        try { res.write(`data: ${JSON.stringify({ type: 'error', message: 'AI 回复生成失败，请稍后重试' })}\n\n`); } catch {}
        res.end();
      },
    });
  } catch (streamErr) {
    logger.error({ err: streamErr.message }, 'AI 流式异常');
    if (!res.headersSent) return fail(res, 502, 'AI 服务暂时不可用', 502);
    try { res.write(`data: ${JSON.stringify({ type: 'error', message: 'AI 服务异常，请稍后重试' })}\n\n`); } catch {}
    res.end();
  }
}

async function getHistory(req, res) {
  const userId = req.user.id;
  const qid = parseInt(req.query.question_id) || 0;
  const limit = Math.min(parseInt(req.query.limit) || 50, 100);

  const rows = await getAiConversations(userId, qid > 0 ? qid : null, limit);
  // 越狱/泄露内容不在前端展示
  const messages = rows.filter(r => !r.flagged).map(r => ({ role: r.role, content: r.content }));
  return res.json({ code: 0, message: 'ok', data: { messages } });
}

// chat/getHistory 是 HTTP 处理器，包 asyncHandler 走统一错误兜底；
// detectJailbreak / guardAnswerLeak 是供单元测试直接调用的纯函数，不能包（包装器签名是 req/res/next）。
module.exports = {
  chat: asyncHandler(chat),
  getHistory: asyncHandler(getHistory),
  detectJailbreak,
  guardAnswerLeak,
};
