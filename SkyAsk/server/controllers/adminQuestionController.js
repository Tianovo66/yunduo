/**
 * 题目管理控制器（后台）
 *
 * 与 C 端 questionController 的关键差异：
 *   - 返回完整 correct_answer / scoring_rubric（管理员本就需要看答案）
 *   - 所有写操作都会失效题目相关缓存，否则 C 端会读到旧题面
 *   - 删除操作要求显式 confirm，并返回连带影响计数
 */
const {
  adminListQuestions,
  adminGetQuestion,
  adminCreateQuestion,
  adminUpdateQuestion,
  adminDeleteQuestion,
  adminGetDeleteImpact,
  adminBulkCreateQuestions,
  adminCreateSubject,
  adminUpdateSubject,
  adminDeleteSubject,
  adminCreateChapter,
  adminUpdateChapter,
  adminDeleteChapter,
  adminCreateKnowledgePoint,
  adminUpdateKnowledgePoint,
  adminDeleteKnowledgePoint,
  adminGetOverview,
} = require('../db/adminQueries');
const { ok, fail } = require('../config/response');
const { invalidate } = require('../config/cache');
const { gradeAnswer } = require('../utils/scoring');
const { wrapHandlers } = require('../utils/asyncHandler');
const {
  ALL_TYPES,
  TYPE_META,
  hasOptions,
  isValidType,
  FILL,
  ESSAY,
  MULTIPLE,
  SINGLE,
  JUDGE,
} = require('../constants/questionTypes');
const logger = require('../config/logger');

/**
 * 写操作后统一失效缓存。
 * 🔴 题目详情缓存 key 是 `question:${id}`，科目树是 `subject:tree`。
 *    漏掉任何一处，管理员改完题目后 C 端最长 30s / 120s 内还在发旧内容 ——
 *    如果改的是答案，等于把错误答案继续判给学员。
 */
function invalidateQuestionCaches(id) {
  // config/cache.js 的 invalidate 本身就是按前缀匹配（keys().filter(startsWith)），
  // 传 'question:' 会清掉全部题目详情缓存；批量导入等场景传 null 走这条路径。
  if (id != null) {
    invalidate(`question:${id}`);
  } else {
    invalidate('question:');
  }
  invalidate('subject:tree');
}

/**
 * 约束错误分类（SQLite→MySQL 迁移适配）。
 * SQLite 错误串是 "FOREIGN KEY constraint failed" / "CHECK constraint failed"；
 * MySQL 是错误码 + 不同措辞（1452 外键 / 3819 CHECK，消息形如
 * "Check constraint 'chk_x' is violated."），故一律以 err.code 为准、消息匹配兜底。
 * @returns {'fk'|'check'|null}
 */
function classifyConstraintError(e) {
  const code = e && e.code;
  const msg = String((e && e.message) || '');
  if (code === 'ER_NO_REFERENCED_ROW_2' || code === 'ER_ROW_IS_REFERENCED_2'
      || msg.includes('FOREIGN KEY') || msg.includes('foreign key constraint')) return 'fk';
  if (code === 'ER_CHECK_CONSTRAINT_VIOLATED' || msg.includes('Check constraint') || msg.includes('CHECK')) return 'check';
  return null;
}

// ============================================================
// 元信息
// ============================================================

/** 返回题型枚举与元信息，供管理端下拉框渲染，避免前端硬编码题型 */
function meta(req, res) {
  return ok(res, {
    types: ALL_TYPES.map((t) => ({
      value: t,
      label: TYPE_META[t].label,
      has_options: TYPE_META[t].hasOptions,
      free_text: TYPE_META[t].freeText,
      default_score: TYPE_META[t].defaultScore,
    })),
    difficulties: [
      { value: 1, label: '入门' },
      { value: 2, label: '简单' },
      { value: 3, label: '中等' },
      { value: 4, label: '较难' },
      { value: 5, label: '困难' },
    ],
  });
}

async function overview(req, res) {
  return ok(res, await adminGetOverview());
}

// ============================================================
// 题目 CRUD
// ============================================================

async function listQuestions(req, res) {
  const { type, difficulty, kp_id, chapter_id, subject_id, keyword, page, size } = req.query;
  return ok(
    res,
    await adminListQuestions({ type, difficulty, kp_id, chapter_id, subject_id, keyword, page, size })
  );
}

async function getQuestion(req, res) {
  const q = await adminGetQuestion(parseInt(req.params.id, 10));
  if (!q) return fail(res, 404, '题目不存在', 404);
  return ok(res, q);
}

/**
 * 业务级校验（express-validator 只能做字段级校验，跨字段规则放这里）。
 * @returns {string|null} 错误信息，null 表示通过
 */
function validateQuestionPayload(payload, { partial = false } = {}) {
  const type = payload.question_type;

  if (!partial || payload.question_type !== undefined) {
    if (!isValidType(type)) {
      return `题型非法，仅支持：${ALL_TYPES.join(' / ')}`;
    }
  }

  if (!partial || payload.stem !== undefined) {
    const stem = String(payload.stem == null ? '' : payload.stem).trim();
    if (!stem) return '题干不能为空';
    // 🔴 上限与路由层统一为 2000（此前此处 5000，与 routes/admin.js 的 2000 漂移，长题被路由误拒）
    if (stem.length > 2000) return '题干长度不能超过 2000 字';
  }

  if (!partial || payload.correct_answer !== undefined) {
    const ca = payload.correct_answer;
    const caStr = Array.isArray(ca) ? JSON.stringify(ca) : String(ca == null ? '' : ca).trim();
    if (!caStr) return '正确答案不能为空';
    // 🔴 上限与路由层统一为 5000（此前此处 10000，与 routes/admin.js 的 5000 漂移）
    if (caStr.length > 5000) return '正确答案长度不能超过 5000 字';
  }

  // 选项与题型的一致性
  if (payload.options !== undefined) {
    if (!Array.isArray(payload.options)) return 'options 必须是数组';
    if (hasOptions(type)) {
      const valid = payload.options.filter(
        (o) => o && String(o.label || '').trim() && String(o.content || '').trim()
      );
      if (valid.length < 2) return `${TYPE_META[type].label}至少需要 2 个有效选项`;
      if (valid.length > 10) return '选项数量不能超过 10 个';
      const labels = valid.map((o) => String(o.label).trim().toUpperCase());
      if (new Set(labels).size !== labels.length) return '选项标签重复';

      // 正确答案必须落在选项标签集合内，否则该题永远无人能答对
      const ansLabels = String(payload.correct_answer == null ? '' : payload.correct_answer)
        .toUpperCase()
        .replace(/[^0-9A-Z\u4E00-\u9FA5]/g, '')
        .split('');
      const unknown = ansLabels.filter((a) => !labels.includes(a));
      if (ansLabels.length === 0) return '正确答案不能为空';
      if (unknown.length > 0) {
        return `正确答案 ${unknown.join(',')} 不在选项标签中（现有选项：${labels.join(',')}）`;
      }
      if (type === SINGLE && ansLabels.length !== 1) return '单选题的正确答案只能有 1 个选项';
      if (type === JUDGE && ansLabels.length !== 1) return '判断题的正确答案只能有 1 个选项';
      if (type === MULTIPLE && ansLabels.length < 2) return '多选题的正确答案至少需要 2 个选项';
    }
  } else if (!partial && hasOptions(type)) {
    return `${TYPE_META[type].label}必须提供 options`;
  }

  // 填空题：correct_answer 若为 JSON 数组，长度需与 blank_count 一致（若指定）
  if (type === FILL && payload.correct_answer !== undefined) {
    const ca = payload.correct_answer;
    let arr = null;
    if (Array.isArray(ca)) {
      arr = ca;
    } else {
      const str = String(ca == null ? '' : ca).trim();
      if (str.startsWith('[')) {
        try {
          const p = JSON.parse(str);
          if (Array.isArray(p)) arr = p;
          else return '填空题的正确答案 JSON 必须是数组';
        } catch {
          return '填空题的正确答案不是合法 JSON，请使用 ["答案1","答案2"] 格式或纯文本单空';
        }
      }
    }
    if (arr) {
      if (arr.length === 0) return '填空题至少需要 1 个空';
      if (arr.length > 20) return '填空题空位不能超过 20 个';
      const bc = Number(payload.blank_count);
      if (Number.isFinite(bc) && bc > 0 && bc !== arr.length) {
        return `blank_count(${bc}) 与正确答案空位数(${arr.length})不一致`;
      }
      // 每空必须至少有一个非空答案
      for (let i = 0; i < arr.length; i += 1) {
        const item = arr[i];
        const accepts = Array.isArray(item) ? item : [item];
        if (!accepts.some((x) => String(x == null ? '' : x).trim())) {
          return `第 ${i + 1} 个空的答案为空`;
        }
      }
    }
  }

  // 大题：rubric 若提供必须可解析且关键词非空
  if (type === ESSAY && payload.scoring_rubric != null && payload.scoring_rubric !== '') {
    let obj = payload.scoring_rubric;
    if (typeof obj === 'string') {
      try {
        obj = JSON.parse(obj);
      } catch {
        return '大题评分标准不是合法 JSON';
      }
    }
    if (!obj || typeof obj !== 'object') return '大题评分标准必须是对象';
    if (!Array.isArray(obj.keywords) || obj.keywords.length === 0) {
      return '大题评分标准必须包含至少 1 个关键词（keywords）';
    }
    if (obj.keywords.length > 50) return '关键词不能超过 50 个';
    if (obj.passRatio !== undefined) {
      const pr = Number(obj.passRatio);
      if (!Number.isFinite(pr) || pr <= 0 || pr > 1) return 'passRatio 必须是 (0, 1] 区间的数值';
    }
  }

  return null;
}

async function createQuestion(req, res) {
  const err = validateQuestionPayload(req.body, { partial: false });
  if (err) return fail(res, 400, err, 400);
  try {
    const created = await adminCreateQuestion(req.body);
    invalidateQuestionCaches(created.id);
    logger.info({ adminId: req.user.id, questionId: created.id, type: created.question_type }, '新建题目');
    return ok(res, created, '创建成功', 201);
  } catch (e) {
    logger.error({ err: e.message, adminId: req.user.id }, '新建题目失败');
    // 外键失败（知识点不存在）等约束错误给出可读提示，不把 SQL 错误直接抛给前端
    const kind = classifyConstraintError(e);
    if (kind === 'fk') {
      return fail(res, 400, '关联的知识点不存在', 400);
    }
    if (kind === 'check') {
      return fail(res, 400, '字段取值不符合约束（题型或难度非法）', 400);
    }
    return fail(res, 500, '创建题目失败', 500);
  }
}

async function updateQuestion(req, res) {
  const id = parseInt(req.params.id, 10);
  const existing = await adminGetQuestion(id);
  if (!existing) return fail(res, 404, '题目不存在', 404);

  // 合并后校验：题型可能只在旧数据里，必须带上才能正确校验跨字段规则
  const merged = { ...existing, ...req.body };
  const err = validateQuestionPayload(merged, { partial: false });
  if (err) return fail(res, 400, err, 400);

  try {
    const updated = await adminUpdateQuestion(id, req.body);
    if (!updated) return fail(res, 404, '题目不存在', 404);
    invalidateQuestionCaches(id);
    logger.info({ adminId: req.user.id, questionId: id }, '更新题目');
    return ok(res, updated, '更新成功');
  } catch (e) {
    logger.error({ err: e.message, adminId: req.user.id, questionId: id }, '更新题目失败');
    const kind = classifyConstraintError(e);
    if (kind === 'fk') {
      return fail(res, 400, '关联的知识点不存在', 400);
    }
    if (kind === 'check') {
      return fail(res, 400, '字段取值不符合约束（题型或难度非法）', 400);
    }
    return fail(res, 500, '更新题目失败', 500);
  }
}

async function deleteQuestion(req, res) {
  const id = parseInt(req.params.id, 10);
  const existing = await adminGetQuestion(id);
  if (!existing) return fail(res, 404, '题目不存在', 404);

  // 🔴 删题会级联抹掉所有学员在该题上的作答历史 / 错题 / 收藏，不可逆。
  //    要求调用方显式带 confirm=true，避免误点删除按钮就丢数据。
  // ❌ 旧实现：只比对字符串 'true'。路由层 express-validator 的 .toBoolean()
  //    已把 req.query.confirm 转成布尔 true，字符串比对必然失败，导致
  //    带了 confirm=true 也永远返回 409、题目根本删不掉。
  // const confirmed = req.query.confirm === 'true' || req.body?.confirm === true;
  const rawConfirm = req.query.confirm !== undefined ? req.query.confirm : req.body?.confirm;
  const confirmed = rawConfirm === true || rawConfirm === 'true' || rawConfirm === '1' || rawConfirm === 1;
  if (!confirmed) {
    const impact = await adminGetDeleteImpact(id);
    // 🔴 影响面此前只写进 message 文案，响应体没有 data，
    //    前端 services.deleteQuestion 的 409 分支读 body.data 恒为 null，
    //    确认弹窗永远退化成"未获取到影响面统计"。
    //    现通过 fail() 新增的 data 通道把结构化统计一并返回，文案保持不变（兼容既有测试）。
    // 🔴 字段命名统一（2026-08-08）：records/mistakes → user_records/mistake_book，
    //    与前端 DeleteImpact(userRecords/mistakeBook) 语义对齐，删除 services 适配层。
    return fail(
      res,
      409,
      `删除将连带清除：作答记录 ${impact.user_records} 条、错题 ${impact.mistake_book} 条、` +
        `收藏 ${impact.favorites} 条、选项 ${impact.options} 个。确认请带 confirm=true 重新调用`,
      409,
      { question_id: id, ...impact }
    );
  }

  const result = await adminDeleteQuestion(id);
  invalidateQuestionCaches(id);
  logger.warn(
    { adminId: req.user.id, questionId: id, impact: result.impact },
    '删除题目（含级联数据）'
  );
  return ok(res, result, '删除成功');
}

/**
 * 批量导入。整批事务，失败全回滚。
 * 导入前逐条做业务校验，把行号回报给调用方，方便定位问题数据。
 */
async function bulkImport(req, res) {
  const items = req.body?.items;
  if (!Array.isArray(items) || items.length === 0) {
    return fail(res, 400, 'items 必须是非空数组', 400);
  }
  if (items.length > 500) {
    return fail(res, 400, '单批导入不能超过 500 条', 400);
  }
  const errors = [];
  items.forEach((item, idx) => {
    const err = validateQuestionPayload(item, { partial: false });
    if (err) errors.push({ index: idx, stem: String(item?.stem || '').slice(0, 30), error: err });
  });
  if (errors.length > 0) {
    return fail(res, 400, `${errors.length} 条数据校验未通过：第 ${errors[0].index} 条「${errors[0].error}」`, 400);
  }
  try {
    const result = await adminBulkCreateQuestions(items);
    invalidateQuestionCaches(null);
    logger.info({ adminId: req.user.id, inserted: result.inserted }, '批量导入题目');
    return ok(res, result, `成功导入 ${result.inserted} 条`, 201);
  } catch (e) {
    logger.error({ err: e.message, adminId: req.user.id }, '批量导入失败');
    return fail(res, 500, `批量导入失败并已全部回滚：${e.message}`, 500);
  }
}

/**
 * 判分预演：管理员填一个模拟答案，立刻看到该题会被判成什么。
 * 用于验证填空多空 / 大题关键词是否配置正确，避免上线后才发现"这题永远判错"。
 */
/**
 * 判分预览 —— 出题人自测工具。
 *
 * ❌ 旧实现只支持 req.params.id，要求题目必须已入库。
 *    但预览的核心价值恰恰是「保存前」验证评分标准（尤其大题关键词权重）是否合理，
 *    强制先入库等于让脏题先污染题库再回头修，本末倒置。
 *
 * 现支持两种模式：
 *   A. 已入库题目：POST /api/admin/questions/:id/preview-grade
 *      Body: { user_answer }
 *   B. 未保存草稿：POST /api/admin/questions/preview-grade
 *      Body: { question_type, correct_answer, score?, scoring_rubric?, blank_count?, user_answer }
 */
async function previewGrade(req, res) {
  const userAnswer = req.body?.user_answer;
  if (userAnswer === undefined || userAnswer === null) {
    return fail(res, 400, 'user_answer 必填', 400);
  }
  const answerStr = Array.isArray(userAnswer) ? JSON.stringify(userAnswer) : String(userAnswer);

  const rawId = req.params?.id;
  let q;
  let questionId = null;

  if (rawId !== undefined) {
    // 模式 A：按 ID 取已入库题目
    const id = parseInt(rawId, 10);
    q = await adminGetQuestion(id);
    if (!q) return fail(res, 404, '题目不存在', 404);
    questionId = id;
  } else {
    // 模式 B：用请求体构造一个「虚拟题目」，不落库
    const payload = req.body || {};
    if (!payload.question_type || !TYPE_META[payload.question_type]) {
      return fail(res, 400, 'question_type 必填且需为合法题型', 400);
    }
    if (payload.correct_answer === undefined || payload.correct_answer === null
      || !String(payload.correct_answer).trim()) {
      return fail(res, 400, 'correct_answer 必填', 400);
    }
    // scoring_rubric 允许对象，gradeAnswer 内部按 TEXT 解析，故统一序列化
    const rubric = payload.scoring_rubric == null
      ? null
      : (typeof payload.scoring_rubric === 'object'
        ? JSON.stringify(payload.scoring_rubric)
        : String(payload.scoring_rubric));
    q = {
      id: null,
      question_type: payload.question_type,
      correct_answer: String(payload.correct_answer),
      scoring_rubric: rubric,
      blank_count: payload.blank_count != null ? Number(payload.blank_count) : 0,
      score: payload.score != null ? Number(payload.score) : undefined,
    };
  }

  const result = gradeAnswer(q, answerStr);
  return ok(res, {
    question_id: questionId,
    question_type: q.question_type,
    user_answer: answerStr,
    correct_answer: q.correct_answer,
    ...result,
  });
}

// ============================================================
// 科目 / 章节 / 知识点
// ============================================================

async function createSubject(req, res) {
  const name = String(req.body?.name || '').trim();
  if (!name) return fail(res, 400, '科目名称不能为空', 400);
  const row = await adminCreateSubject({ name, icon: req.body?.icon });
  invalidate('subject:tree');
  return ok(res, row, '创建成功', 201);
}

async function updateSubject(req, res) {
  const row = await adminUpdateSubject(parseInt(req.params.id, 10), req.body || {});
  if (!row) return fail(res, 404, '科目不存在', 404);
  invalidate('subject:tree');
  return ok(res, row, '更新成功');
}

async function deleteSubject(req, res) {
  const result = await adminDeleteSubject(parseInt(req.params.id, 10));
  if (!result.deleted) return fail(res, 404, '科目不存在', 404);
  invalidate('subject:tree');
  logger.warn({ adminId: req.user.id, subjectId: req.params.id }, '删除科目（级联章节与知识点）');
  return ok(res, result, '删除成功');
}

async function createChapter(req, res) {
  const { subject_id, name } = req.body || {};
  if (!subject_id) return fail(res, 400, 'subject_id 必填', 400);
  if (!String(name || '').trim()) return fail(res, 400, '章节名称不能为空', 400);
  try {
    const row = await adminCreateChapter(req.body);
    invalidate('subject:tree');
    return ok(res, row, '创建成功', 201);
  } catch (e) {
    if (classifyConstraintError(e) === 'fk') return fail(res, 400, '所属科目不存在', 400);
    return fail(res, 500, '创建章节失败', 500);
  }
}

async function updateChapter(req, res) {
  try {
    const row = await adminUpdateChapter(parseInt(req.params.id, 10), req.body || {});
    if (!row) return fail(res, 404, '章节不存在', 404);
    invalidate('subject:tree');
    return ok(res, row, '更新成功');
  } catch (e) {
    // 自环校验等业务错误走 e.message；FK 约束（父章节不存在）给可读文案
    if (classifyConstraintError(e) === 'fk') return fail(res, 400, '父章节不存在', 400);
    return fail(res, 400, e.message, 400);
  }
}

async function deleteChapter(req, res) {
  const result = await adminDeleteChapter(parseInt(req.params.id, 10));
  if (!result.deleted) return fail(res, 404, '章节不存在', 404);
  invalidate('subject:tree');
  return ok(res, result, '删除成功');
}

async function createKnowledgePoint(req, res) {
  const { chapter_id, name } = req.body || {};
  if (!chapter_id) return fail(res, 400, 'chapter_id 必填', 400);
  if (!String(name || '').trim()) return fail(res, 400, '知识点名称不能为空', 400);
  try {
    const row = await adminCreateKnowledgePoint(req.body);
    invalidate('subject:tree');
    return ok(res, row, '创建成功', 201);
  } catch (e) {
    if (classifyConstraintError(e) === 'fk') return fail(res, 400, '所属章节不存在', 400);
    return fail(res, 500, '创建知识点失败', 500);
  }
}

async function updateKnowledgePoint(req, res) {
  const row = await adminUpdateKnowledgePoint(parseInt(req.params.id, 10), req.body || {});
  if (!row) return fail(res, 404, '知识点不存在', 404);
  invalidate('subject:tree');
  return ok(res, row, '更新成功');
}

async function deleteKnowledgePoint(req, res) {
  const result = await adminDeleteKnowledgePoint(parseInt(req.params.id, 10));
  if (!result.deleted) return fail(res, 404, '知识点不存在', 404);
  invalidate('subject:tree');
  return ok(res, result, '删除成功');
}

// 全部 HTTP 处理器统一包 asyncHandler；validateQuestionPayload 是供测试直接调用的纯函数，不包装。
module.exports = {
  ...wrapHandlers({
    meta,
    overview,
    listQuestions,
    getQuestion,
    createQuestion,
    updateQuestion,
    deleteQuestion,
    bulkImport,
    previewGrade,
    createSubject,
    updateSubject,
    deleteSubject,
    createChapter,
    updateChapter,
    deleteChapter,
    createKnowledgePoint,
    updateKnowledgePoint,
    deleteKnowledgePoint,
  }),
  // 导出供测试直接调用
  validateQuestionPayload,
};
