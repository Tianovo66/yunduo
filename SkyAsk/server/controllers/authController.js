const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const {
  findUserByUsername,
  findUserById,
  createUser,
  revokeToken,
  revokeAllUserTokens,
  isTokenRevoked,
  updateUserPassword,
  deleteUser,
  sessionIssuedAt,
} = require('../db/queries');
const { getUserRole } = require('../db/adminQueries');
const config = require('../config/env');
const { fail } = require('../config/response');
const logger = require('../config/logger');
const { tx } = require('../db/pool');
const { budgets } = require('../db/securityBudgets');
// Public timing sentinel; never an account credential.
const DUMMY_HASH = '$2a$10$thiVOusD4lKs9yvtBCcRHuVymOHeQixmysmZfg4RXt2tPTd8sRPlG';
// 🔴 时间口径：库里 expires_at 是 DATETIME（UTC）。迁移前这里写的是 toISOString() 的
//    ISO 串（带 T/Z），SQLite TEXT 列照单全收，MySQL 严格模式下会 1292 报错 —— 统一经
//    toUtcSqlStr 转 'YYYY-MM-DD HH:MM:SS'。db/queries.revokeToken 里还有一道兜底。
const { toUtcSqlStr } = require('../utils/dateTime');

function newJti() {
  return crypto.randomUUID();
}

function setRefreshCookie(res, token) {
  res.cookie(config.refreshCookieName, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    maxAge: 7 * 24 * 3600 * 1000,
    path: '/',
  });
}

function clearRefreshCookie(res) {
  res.clearCookie(config.refreshCookieName, { path: '/' });
}

/**
 * 签发 access/refresh。
 * @param {object} user
 * @param {object} [opts]
 * @param {number} [opts.issuedAt] 当前事务确认的用户会话截止时间。
 * 保留JWT的iat字段；noTimestamp会删除iat，不能用于本流程。
 * 重复改密时截止时间严格递增，后续登录和刷新也读取该截止时间。
 */
async function buildTokens(user, { issuedAt } = {}) {
  const accessJti = newJti();
  const refreshJti = newJti();
  const iatPatch = { iat: issuedAt ?? await sessionIssuedAt(user.id) };
  const signOpts = (extra) => ({ ...extra, algorithm: 'HS256' });
  const accessToken = jwt.sign(
    { id: user.id, username: user.username, jti: accessJti, ...iatPatch },
    config.jwtSecret,
    signOpts({ expiresIn: config.jwtExpiresIn })
  );
  const refreshToken = jwt.sign(
    { id: user.id, username: user.username, type: 'refresh', jti: refreshJti, ...iatPatch },
    config.jwtSecret,
    signOpts({ expiresIn: config.jwtRefreshExpiresIn })
  );
  return { accessToken, refreshToken, refreshJti };
}

async function register(req, res) {
  const { username, password } = req.body;
  const existing = await findUserByUsername(username);
  if (existing) return fail(res, 409, '用户名已存在', 409);
  await budgets().registerAttempt(req.ip);
  const hash = await bcrypt.hash(password, config.bcryptRounds);
  let user;
  try { user = await createUser(username, hash); }
  catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return fail(res, 409, '用户名已存在', 409);
    throw err;
  }
  logger.info({ userId: user.id }, '用户注册');
  return res.status(201).json({ code: 0, message: '注册成功', data: { id: user.id, username: user.username } });
}

async function login(req, res) {
  const { username, password } = req.body;
  const user = await findUserByUsername(username);
  const valid = await bcrypt.compare(password, user?.password_hash || DUMMY_HASH);
  if (!user || !valid) {
    return fail(res, 401, '用户名或密码错误', 401);
  }
  const { accessToken, refreshToken } = await buildTokens(user);
  setRefreshCookie(res, refreshToken);
  logger.info({ userId: user.id }, '用户登录');
  // refresh_token 同时返回，供非浏览器端（Flutter）存入安全存储；Web 端依赖 httpOnly Cookie
  //
  // role 一并返回，仅作为客户端的 UI 提示（决定是否展示「题库管理」入口）。
  // ⚠️ 它不是鉴权依据：所有 /api/admin/* 仍由 requireAdmin 中间件回查数据库判定，
  //    前端就算把 role 改成 admin，也只是多看到一个入口，接口照样 403。
  // ❌ 旧实现：user: { id, username }，客户端无从判断角色，
  //    只能盲目渲染管理入口或干脆不做入口，都不合适。
  return res.json({
    code: 0,
    message: '登录成功',
    data: {
      token: accessToken,
      refresh_token: refreshToken,
      user: { id: user.id, username: user.username, role: user.role || 'user' },
    },
  });
}

async function refresh(req, res) {
  // refresh token 优先取 httpOnly Cookie，其次取请求体（非浏览器端）
  let refreshToken = req.cookies?.[config.refreshCookieName] || req.body?.refresh_token;
  if (!refreshToken) return fail(res, 400, 'refresh_token 不能为空', 400);

  // 🔴 只把 JWT 校验放进这个 try：DB 查询（吊销黑名单）在异步化后可能因
  //    隧道断连/RDS 抖动抛错，若一并进 catch 会把「数据库故障」伪装成 401，
  //    导致所有用户被误导为"登录失效"。DB 错误交由全局错误处理返回 500。
  let decoded;
  try {
    decoded = jwt.verify(refreshToken, config.jwtSecret, { algorithms: ['HS256'] });
    if (!Number.isSafeInteger(decoded.id) || decoded.id <= 0 || typeof decoded.jti !== 'string' || !Number.isFinite(decoded.iat)) throw new Error('invalid claims');
    if (decoded.type !== 'refresh') return fail(res, 401, '无效的 refresh token', 401);
  } catch {
    return fail(res, 401, 'refresh token 已过期，请重新登录', 401);
  }

  // 🔴 /auth/refresh 是公开路由，不经过 auth 中间件，必须在此自行校验黑名单，
  // 否则被吊销或已轮换过的 refresh token 可以无限重放。
  // 传 id 与 iat：覆盖「用户级哨兵」（改密/注销后的会话立即失效）。
  if (decoded.jti && (await isTokenRevoked(decoded.jti, decoded.id, decoded.iat))) {
    clearRefreshCookie(res);
    return fail(res, 401, '登录已失效，请重新登录', 401);
  }

  // 🔴 用户存在性校验（2026-10 注销功能引入）：账户注销后其 refresh token 在有效期内
  // 仍能换到新 access，而 authMiddleware 不查库，会形成"幽灵用户"（后续按 id 写库触发外键报错）。
  // refresh 频率低，多一次主键点读无感。
  const account = await findUserById(decoded.id);
  if (!account) {
    clearRefreshCookie(res);
    return fail(res, 401, '账户不存在，请重新注册', 401);
  }

  // 吊销旧的 refresh jti，并签发新 refresh（轮换）+ 新 access
  const rotated = await revokeToken(decoded.jti, decoded.id, toUtcSqlStr(new Date(decoded.exp * 1000)));
  if (!rotated) return fail(res, 401, '登录已失效，请重新登录', 401);
  const user = { id: decoded.id, username: decoded.username };
  const tokens = await buildTokens(user);
  setRefreshCookie(res, tokens.refreshToken);
  return res.json({
    code: 0,
    message: 'ok',
    data: { token: tokens.accessToken, refresh_token: tokens.refreshToken },
  });
}

/** 把一个 token 的 jti 写入黑名单；无 jti 或解析失败时静默跳过 */
async function revokeByToken(rawToken) {
  if (!rawToken) return null;
  let decoded;
  try {
    decoded = jwt.verify(rawToken, config.jwtSecret, { algorithms: ['HS256'], ignoreExpiration: true });
  } catch { /* ignore */ }
  if (!decoded || !Number.isSafeInteger(decoded.id) || typeof decoded.jti !== 'string') return null;
  await revokeToken(decoded.jti, decoded.id, toUtcSqlStr(new Date(decoded.exp * 1000)));
  return decoded;
}

async function logout(req, res) {
  // 1) 吊销 refresh token（Cookie 或 body）
  const refreshToken = req.cookies?.[config.refreshCookieName] || req.body?.refresh_token;
  const rDecoded = await revokeByToken(refreshToken);

  // 2) 🔴 同时吊销 Authorization 头里的 access token，
  //    否则登出后 access token 仍能在剩余有效期（15m）内继续访问受保护接口。
  const authHeader = req.headers.authorization || '';
  const accessToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const aDecoded = await revokeByToken(accessToken);

  clearRefreshCookie(res);
  logger.info({ userId: req.user?.id || aDecoded?.id || rDecoded?.id }, '用户登出');
  return res.json({ code: 0, message: 'ok' });
}

/**
 * PUT /auth/password —— 修改密码（需登录，路由层已挂 authMiddleware + 按用户限流）。
 *
 * 安全链路：
 *   1. 校验旧密码（bcrypt）——错 400；路由层的按用户限流防在线爆破旧密码；
 *   2. 写新 hash；
 *   3. revokeAllUserTokens 写"用户级哨兵"：所有早于此刻签发的 access/refresh（含本机旧 token）
 *      立即失效（authMiddleware 与 refresh 都查哨兵）；
 *   4. 为当前设备签发新 token 并刷新 Cookie——改密后本机无需重新登录，其他设备被迫下线。
 */
async function changePassword(req, res) {
  const { old_password, new_password } = req.body;
  const user = await findUserByUsername(req.user.username);
  if (!user || !(await bcrypt.compare(old_password, user.password_hash))) {
    return fail(res, 400, '旧密码不正确', 400);
  }
  const hash = await bcrypt.hash(new_password, config.bcryptRounds);
  const issuedAt = await tx(async () => {
    await updateUserPassword(user.id, hash);
    return revokeAllUserTokens(user.id);
  });

  // 当前改密事务返回的截止时间作为新令牌iat，旧令牌严格早于截止时间。
  const tokens = await buildTokens({ id: user.id, username: user.username }, { issuedAt });
  setRefreshCookie(res, tokens.refreshToken);
  logger.info({ userId: user.id }, '修改密码（旧会话已全量失效）');
  return res.json({
    code: 0,
    message: '密码已更新，其他设备已下线',
    data: { token: tokens.accessToken, refresh_token: tokens.refreshToken },
  });
}

/**
 * DELETE /auth/account —— 注销账户（需登录，路由层已挂 authMiddleware）。
 *
 * ⚠️ 不可逆：users 的外键全部 ON DELETE CASCADE，会连带清空该用户的作答记录、
 *    错题本、收藏、AI 对话、成长画像、每日题集、打卡记录与社区帖子
 *    （帖子的评论/点赞、含他人对该帖的互动一并级联删除——前端确认文案已注明）。
 * 管理员账户拒绝自助注销（避免唯一管理员自毁后台，交由 scripts/set-role.js 处理）。
 */
async function deleteAccount(req, res) {
  const userId = req.user.id;

  const role = await getUserRole(userId);
  if (role === 'admin') {
    return fail(res, 403, '管理员账户不支持自助注销，请联系运维处理', 403);
  }

  const { password } = req.body;
  const user = await findUserByUsername(req.user.username);
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return fail(res, 400, '密码不正确', 400);
  }

  // 先吊销全部令牌（哨兵行无外键、不随用户删除而消失），再删用户级联清数据
  await revokeAllUserTokens(userId);
  const refreshToken = req.cookies?.[config.refreshCookieName] || req.body?.refresh_token;
  await revokeByToken(refreshToken);
  const authHeader = req.headers.authorization || '';
  await revokeByToken(authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null);

  await deleteUser(userId);
  clearRefreshCookie(res);
  logger.warn({ userId }, '账户注销（级联清空全部数据）');
  return res.json({ code: 0, message: '账户已注销' });
}

const { wrapHandlers } = require('../utils/asyncHandler');

module.exports = wrapHandlers({ register, login, refresh, logout, changePassword, deleteAccount });
