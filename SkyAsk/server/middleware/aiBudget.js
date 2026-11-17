const { budgets } = require('../db/securityBudgets');
const logger = require('../config/logger');
const { prepareRequest } = require('../utils/tokenBudget');
async function startTokenBudget(req, res, messages) {
    const current = await budgets().usage(req.user.id);
    const request = prepareRequest(messages, current.remaining, 2048, req.body?.attachments?.length || req.file ? 40000 : 12000);
    const reservation = await budgets().reserve(req.user.id, req.ip, request.reserved);
    const controller = new AbortController();
    req.aiAbortSignal = controller.signal;
    res.locals.aiSucceeded = false;
    req.settleAiBudget = (success, actual) => reservation.settle(success, actual);
    const settle = () => reservation.settle(res.locals.aiSucceeded === true, res.locals.aiTokenCount)
      .catch(() => logger.error({ userId: req.user.id }, 'AI额度结算失败，保守保留已占额度'));
    res.once('finish', settle);
    res.once('close', () => { controller.abort(); settle(); });
    return request;
}
async function getUsage(req, res, next) {
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ code: 0, message: 'ok', data: await budgets().usage(req.user.id) });
  } catch (err) { next(err); }
}
module.exports = { startTokenBudget, getUsage };
