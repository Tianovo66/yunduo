/**
 * 通用响应封装
 */
function ok(res, data, message = 'ok', status = 200) {
  return res.status(status).json({ code: 0, message, data });
}

/**
 * 失败响应。
 *
 * 🔴 新增可选的 data 通道（第 5 参）。
 *    原实现只吐 { code, message }，导致「需要携带结构化上下文的错误」无法表达，
 *    典型受害者是 DELETE /admin/questions/:id 的 409：
 *    后端算好了影响面（作答记录/错题/收藏/选项数）却只能塞进 message 文案里，
 *    前端 services.deleteQuestion 读 body.data 恒为 null，
 *    删除确认弹窗永远走 "未获取到影响面统计" 降级分支。
 *
 *    此处为纯增量：不传 data 时响应体与旧实现逐字节一致，
 *    既有调用方（含全部测试）行为不变。
 */
function fail(res, code, message, status, data) {
  const body = { code, message };
  if (data !== undefined) body.data = data;
  return res.status(status || code).json(body);
}

/**
 * express-validator 结果处理中间件
 * @deprecated 🔴 当前未被任何路由采纳（各路由仍手写 validationResult 样板），
 * 与"统一响应封装"意图不符；待路由全部迁移后删除本助手，或删除各路由样板二选一。
 */
function validate(req, res, next) {
  const { validationResult } = require('express-validator');
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return fail(res, 400, errors.array()[0].msg, 400);
  }
  next();
}

module.exports = { ok, fail, validate };
