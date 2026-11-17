const { getQuestionContext, getUserLastAnswer, getUserWeakPoints, getAiConversations, saveAiMessage } = require('../db/queries');
const { resolveChatMode, localSystemPrompt, chatBehaviorPrompt } = require('../utils/aiConnection');
const { nuwaStreamChat } = require('../utils/nuwaClient');
const config = require('../config/env');
const { fail } = require('../config/response');
const { asyncHandler } = require('../utils/asyncHandler');
const logger = require('../config/logger');
const { readRecords, recordsIntent, reportRecords } = require('../utils/learningRecords');
const { selfCheckContext } = require('../utils/selfCheckContext');
const { startChatEvents } = require('../utils/chatEvents');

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
  const { question_id, message, mode, thread_id } = req.body;
  const qid = Number(question_id) || 0;
  // Bind client threads to the authenticated user, never a model supplied identity.
  const threadKey = typeof thread_id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(thread_id)
    ? `${userId}_thread_${thread_id}` : null;
  if(config.localAgent?.enabled)return require('./localAgentController').localChat(req,res,{thread:threadKey||`${userId}_question_${qid}`,qid});
  // Read personal facts through the independent plugin, bound to this request's login.
  // No userId/credential is sent to a model; reporting facts needs no model inference.
  const checkContext = req.body.self_check_id ? await selfCheckContext(req, require('../db/selfChecks').get) : null;
  if (!config.nuwa.nativeAgentEnabled && !checkContext && !req.body.attachments?.length && recordsIntent(message)) {
    const sessionKey = threadKey || `${userId}_learning_${Date.now()}`;
    const events = startChatEvents(res, sessionKey);
    try {
      events.send({ type: 'status', stage: 'learning_records', message: '正在读取你的学习档案' });
      const records = await readRecords(req);
      if (res.destroyed || res.writableEnded) return;
      const content = reportRecords(records);
      events.send({ type: 'tool_result', tool: 'learning_records', message: '学习档案读取完成', data_source: 'flyask_authenticated_api', is_demo: false });
      events.send({ type: 'chunk', content });
      events.send({ type: 'status', stage: 'saving', message: '正在保存对话' });
      try {
        await saveAiMessage({ userId, questionId: 0, sessionKey, role: 'user', content: message, flagged: 0, mode: resolveChatMode(mode, config.nuwa.defaultMode) });
        await saveAiMessage({ userId, questionId: 0, sessionKey, role: 'assistant', content, flagged: 0, mode: resolveChatMode(mode, config.nuwa.defaultMode) });
      } catch { logger.error({ userId }, '学习档案对话保存失败'); }
      if (res.locals) res.locals.aiSucceeded = true;
      events.send({ type: 'done', full_content: content });
    } catch (error) {
      events.send({ type: 'error', message: error.statusCode && error.statusCode < 500 ? error.message : '学习档案暂时无法读取，请稍后重试' });
    } finally { events.close(); res.end(); }
    return;
  }

  // Route the configured model/agent and apply the corresponding interaction policy.
  const chatMode = resolveChatMode(mode, config.nuwa.defaultMode);
  const agentId = chatMode === 'guide' ? config.nuwa.agentGuideId : config.nuwa.agentSpeedId;

  const jailbreak = detectJailbreak(message);

  // 1. 获取通用上下文（薄弱知识点）
  const weakPoints = checkContext ? [] : await getUserWeakPoints(userId, 5);
  const weakPointsText = weakPoints.length > 0 ? weakPoints.map(w => `${w.kp_name}（历史记录错误${w.wrong_count}次，可能包含重做；不代表当前掌握程度）`).join('、') : '暂无可用的历史错题统计';

  // Only speed mode receives the database answer in this turn's context.
  let userContext;
  let effectiveQuestionId = 0;
  if (checkContext) {
    userContext = `${checkContext}\n学生问题：${message}`;
  } else if (qid > 0) {
    const questionCtx = await getQuestionContext(qid);
    if (!questionCtx) return fail(res, 404, '题目不存在', 404);
    const lastAnswer = await getUserLastAnswer(userId, qid);
    const optionsText = questionCtx.options.map(o => `${o.label}. ${o.content}`).join('\n');
    // 极速模式：注入 DB 正确答案，供云朵权威解析（给答案策略）。
    // 引导模式：【不注入】正确答案，保留苏格拉底式悬念，由 agent 反问引导学生自行思考。
    const answerLine = chatMode === 'speed' ? `正确答案：${questionCtx.correct_answer || '未知'}\n` : '';
    userContext = `【当前题目】\n科目：${questionCtx.subject_name || '未知'}\n章节：${questionCtx.chapter_name || '未知'}\n知识点：${questionCtx.kp_name || '未知'}\n题干：${questionCtx.stem}\n选项：\n${optionsText}\n${answerLine}用户所选答案（可能为空）：${lastAnswer ? lastAnswer.user_answer : '未作答'}\n历史错题统计：${weakPointsText}\n学生问题：${message}`;
    effectiveQuestionId = qid;
  } else {
    userContext = `【通用答疑】\n没有绑定具体题目。\n历史错题统计：${weakPointsText}\n学生问题：${message}`;
  }

  userContext += require('../services/chatAttachments').attachmentContext(req.body.attachments);
  const sessionKey = threadKey || `${userId}_${effectiveQuestionId}_${Date.now()}`;

  // Platform mode keeps its domain configuration; both routes receive the mode contract.
  const messages = [];
  if (!config.nuwa.usePlatformSystemPrompt) {
    messages.push({ role: 'system', content: localSystemPrompt(chatMode) });
  } else {
    messages.push({ role: 'system', content: chatBehaviorPrompt(chatMode) });
  }
  const history = await getAiConversations(userId, effectiveQuestionId > 0 ? effectiveQuestionId : null, 10, chatMode, threadKey);
  for (const h of history) messages.push({ role: h.role, content: h.content });
  messages.push({ role: 'user', content: userContext });

  const admission = await require('../middleware/aiBudget').startTokenBudget(req, res, messages);

  const events = startChatEvents(res, sessionKey);
  events.send({ type: 'status', stage: 'connecting', message: '正在连接模型，等待回答' });

  let fullReply = '';
  let started = false;
  try {
    const streamChat = config.nuwa.nativeAgentEnabled
      ? options => require('../services/publishedAgentChat').publishedAgentChat({ ...options, req, thread: sessionKey, mode: chatMode, message: userContext })
      : nuwaStreamChat;
    await streamChat({
      signal: req.aiAbortSignal,
      messages: admission?.messages || messages,
      maxTokens: admission?.maxTokens || 2048,
      onUsage: usage => {
        const tokens = require('../utils/tokenBudget').providerTokens(usage);
        if (tokens !== null) res.locals.aiTokenCount = tokens;
      },
      model: agentId,
      onActivity: () => { if (!started) events.send({ type: 'status', stage: 'processing', message: '模型正在处理请求，等待回答' }); },
      onChunk: (chunk) => {
        if (req.aiAbortSignal?.aborted || res.destroyed || res.writableEnded) return;
        if (!started) { started = true; events.send({ type: 'status', stage: 'answering', message: '正在生成回答' }); }
        fullReply += chunk;
        events.send({ type: 'chunk', content: chunk });
      },
      onDone: async () => {
        if (req.aiAbortSignal?.aborted) return;
        // Guidance is a model instruction, not a guarantee of answer suppression.
        // The legacy regex detector is not used as a complete teaching safeguard.
        const assistantContent = fullReply;
        events.send({ type: 'status', stage: 'saving', message: '回答已生成，正在保存对话' });
        if (req.settleAiBudget) {
          await req.settleAiBudget(true, res.locals.aiTokenCount);
          res.write(`data: ${JSON.stringify({ type: 'usage', tokens: res.locals.aiTokenCount ?? admission.reserved, source: res.locals.aiTokenCount ? 'provider' : 'conservative_estimate', context_trimmed: admission.contextTrimmed })}\n\n`);
        }
        // Persistence failures must not discard an already generated reply.
        try {
          await saveAiMessage({ userId, questionId: effectiveQuestionId, sessionKey, role: 'user', content: userContext, flagged: jailbreak ? 1 : 0, mode: chatMode });
          await saveAiMessage({ userId, questionId: effectiveQuestionId, sessionKey, role: 'assistant', content: assistantContent, flagged: 0, mode: chatMode });
        } catch (e) {
          logger.error({ err: e.message, userId, sessionKey }, 'AI 对话落库失败（不影响回复下发）');
        }
        // Content was already delivered; done carries a compatibility snapshot only.
        if (res.locals) res.locals.aiSucceeded = true;
        res.write(`data: ${JSON.stringify({ type: 'done', full_content: assistantContent })}\n\n`);
        res.end();
      },
      onError: (err) => {
        logger.error({ err: err.message }, 'AI 流式错误');
      },
    });
  } catch (streamErr) {
    logger.error({ err: streamErr.message }, 'AI 流式异常');
    if (res.writableEnded || res.destroyed) return;
    if (!res.headersSent) return fail(res, 502, 'AI 服务暂时不可用', 502);
    try { events.send({ type: 'error', message: streamErr.publicMessage || (fullReply ? '回答中断，已保留收到的内容。请重试获取完整回答。' : '模型暂未返回回答，请稍后重试。') }); } catch {}
    res.end();
  } finally { events.close(); }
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
