#!/usr/bin/env node
/**
 * SkyAsk MCP 公共层（stdio 与 http 两种传输共用）
 *
 * 把「云朵」工具能力以 MCP 协议暴露。业务逻辑全部复用 services/agentTools，
 * 与本仓库的女娲 HTTP 插件是同一套实现，绝不双写。
 *
 * 导出：
 *   TOOLS        —— MCP tools/list 返回的清单（含 inputSchema）
 *   DISPATCH     —— name -> 处理函数(args)
 *   processMessage(msg, send) —— 处理单条 JSON-RPC，send(reply) 回写
 */

// 数据库连接：MySQL 迁移后连接池在 require 时即建（惰性连接），
// 此处不再在模块加载期跑 DDL（MCP 进程不该建表；建表由主服务启动引导负责）。
// ensureDb() 只在首次 tools/call 前做一次 ping（幂等、memoized），连不上则给出带隧道提示的明确报错。
const { ping } = require('../db/pool');
const tools = require('../services/agentTools');

let dbReady = null;
function ensureDb() {
  if (!dbReady) dbReady = ping();
  return dbReady;
}

// ------------------------------------------------------------
// 工具清单（MCP tools/list 返回）
// ------------------------------------------------------------

const TOOLS = [
  {
    name: 'searchQuestions',
    description: '按科目/章节/知识点/题型/难度/关键词查询民航专业题库，返回题目列表（不含答案）。',
    inputSchema: {
      type: 'object',
      properties: {
        subject_id: { type: 'number' },
        chapter_id: { type: 'number' },
        kp_id: { type: 'number', description: '知识点 ID' },
        difficulty: { type: 'number', description: '1~5' },
        type: { type: 'string', description: 'single/multiple/judge/fill/essay' },
        keyword: { type: 'string' },
        page: { type: 'number', default: 1 },
        size: { type: 'number', default: 20 },
      },
    },
  },
  {
    name: 'getLearningOverview',
    description: '获取用户学习进度概览：今日刷题数、连续打卡、正确率趋势、等级积分、各科目掌握度。',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'number', description: '历史兼容字段，仅允许与服务端已认证本人身份相同，不能选择其他学生' },
      },
    },
  },
  {
    name: 'getMistakes',
    description: '查询用户错题本，默认仅返回 SM-2 到期需复习的错题，支持按知识点筛选。',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'number' },
        kp_id: { type: 'number' },
        dueOnly: { type: 'boolean', default: true },
        page: { type: 'number', default: 1 },
        size: { type: 'number', default: 20 },
      },
    },
  },
  {
    name: 'getDailyQuiz',
    description: '获取或生成当日刷题集，返回题目列表及作答状态（已作答的题回显答案）。',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'number' },
        amount: { type: 'number', default: 10, description: '提示性题量，实际以用户设置为准' },
      },
    },
  },
  {
    name: 'submitDailyQuiz',
    description: '提交每日题集答案，批量判分并更新学习记录、错题本与成长积分。',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'number' },
        answers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              question_id: { type: 'number' },
              answer: { type: 'string' },
              used_time: { type: 'number' },
              client_uuid: { type: 'string' },
            },
            required: ['question_id', 'answer'],
          },
        },
      },
      required: ['answers'],
    },
  },
  {
    name: 'getKnowledgePoint',
    description: '获取知识点讲解（库 description 列，空则由 prompt 生成）与关联题目、前后置知识点。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'number', description: '知识点 ID' },
        includeQuestions: { type: 'boolean', default: true },
      },
      required: ['id'],
    },
  },
  {
    name: 'retryMistake',
    description: '错题重做提交：判分并应用 SM-2 间隔重复调度（答对推进、答错重置）。',
    inputSchema: {
      type: 'object',
      properties: {
        userId: { type: 'number' },
        question_id: { type: 'number' },
        user_answer: { type: 'string' },
        used_time: { type: 'number' },
        client_uuid: { type: 'string' },
      },
      required: ['question_id', 'user_answer'],
    },
  },
  {
    name: 'gradeFreeAnswer',
    description: '变式题/自由文本判分：无 DB id，凭标准答案做关键词命中率判分，不落库。',
    inputSchema: {
      type: 'object',
      properties: {
        question_text: { type: 'string' },
        user_answer: { type: 'string' },
        correct_answer: { type: 'string' },
        threshold: { type: 'number', description: '命中率阈值 0~1，默认 0.6' },
      },
      required: ['user_answer'],
    },
  },
];

// ------------------------------------------------------------
// 工具分发
// ------------------------------------------------------------

const DISPATCH = {
  searchQuestions: (a) => tools.searchQuestions(a),
  getLearningOverview: (a, context) => tools.getLearningOverview(resolveUserId(a, context)),
  getMistakes: (a, context) => tools.getMistakes(resolveUserId(a, context), a),
  getDailyQuiz: (a, context) => tools.getDailyQuiz(resolveUserId(a, context), a.amount),
  submitDailyQuiz: (a, context) => tools.submitDailyQuiz(resolveUserId(a, context), a.answers || []),
  getKnowledgePoint: (a) => tools.getKnowledgePoint(a.id, a),
  retryMistake: (a, context) => tools.retryMistake(resolveUserId(a, context), a.question_id, a.user_answer, a),
  gradeFreeAnswer: (a) => tools.gradeFreeAnswer(a),
};

function resolveUserId(a, context = {}) {
  const id = context.userId;
  if (!Number.isSafeInteger(id) || id <= 0 || (a?.userId != null && a.userId !== id)) {
    throw new Error('个人学习工具需要服务端认证的本人身份，不能通过userId选择学生');
  }
  return id;
}
const PERSONAL_TOOLS = new Set(['getLearningOverview', 'getMistakes', 'getDailyQuiz', 'submitDailyQuiz', 'retryMistake']);

// ------------------------------------------------------------
// JSON-RPC 2.0 处理（传输无关）
//   send(reply) 由具体传输注入：stdio 写 stdout、http 写响应/SSE 流
//   无 id 的消息（通知）不回复。
//
// MySQL 迁移（2026-10）：改为 async，返回 Promise<boolean>
//   —— true = 已调用 send 回复；false = 通知类，无回复。
//   调用方（stdio / sse-server）必须 await 后再决定是否结束响应
//   （旧同步实现下"写完即结束"的判断在异步后会在回复前抢先执行）。
// ------------------------------------------------------------

async function processMessage(msg, send, context = {}) {
  if (!msg || typeof msg !== 'object') return false;
  // 通知（无 id）不回复
  if (msg.id === undefined || msg.id === null) return false;

  const { id, method, params } = msg;

  try {
    if (method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'skyask-mcp', version: '1.0.0' },
        },
      });
      return true;
    }
    if (method === 'ping') {
      send({ jsonrpc: '2.0', id, result: {} });
      return true;
    }
    if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return true;
    }
    if (method === 'tools/call') {
      const fn = DISPATCH[params.name];
      if (!fn) {
        send({ jsonrpc: '2.0', id, error: { code: -32601, message: `未知工具: ${params.name}` } });
        return true;
      }
      // Reject identity overrides before touching the database, including service-key callers.
      if (PERSONAL_TOOLS.has(params.name)) resolveUserId(params.arguments, context);
      await ensureDb(); // 首次工具调用前确认 DB 可达（幂等）
      const result = await fn(params.arguments || {}, context);
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          isError: false,
        },
      });
      return true;
    }
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `不支持的方法: ${method}` } });
    return true;
  } catch (err) {
    send({ jsonrpc: '2.0', id, error: { code: -32000, message: err.message || '内部错误' } });
    return true;
  }
}

module.exports = { TOOLS, DISPATCH, resolveUserId, processMessage };
