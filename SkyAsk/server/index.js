const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const compression = require('compression');
const helmet = require('helmet');
const { initDatabase } = require('./db/init');
const { close: closePool } = require('./db/pool');
const { getSubjectTree } = require('./db/queries');
const { warm } = require('./config/cache');
const authMiddleware = require('./middleware/auth');
const { globalLimiter } = require('./middleware/rateLimit');
const cookieParser = require('./middleware/cookieParser');
const config = require('./config/env');
const logger = require('./config/logger');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);

// ============================================================
// API 版本别名：/api/v1/* 等价于 /api/*（Web 沿用 /api，APP/小程序用 /api/v1）
// ============================================================
// 🔴 不用 app.use(['/api','/api/v1'], router) 双挂：那样每个请求的
//    限流 / serviceAuth / JWT 校验会跑两遍（第一遍匹配后 next 到第二遍重跑）。
//    URL 重写放在最前面，只做一次等价化，零重复。
app.use((req, _res, next) => {
  if (req.url === '/api/v1') {
    req.url = '/api';
  } else if (req.url.startsWith('/api/v1/') || req.url.startsWith('/api/v1?')) {
    req.url = '/api' + req.url.slice('/api/v1'.length);
  }
  next();
});

// ============================================================
// 安全 & 性能中间件
// ============================================================
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'], fontSrc: ["'self'", 'data:'],
      mediaSrc: ["'self'", 'blob:'],
      connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"],
      frameSrc: ["'self'", 'https://agent.nuwax.com'],
      baseUri: ["'self'"], formAction: ["'self'"], upgradeInsecureRequests: config.isProd ? [] : null,
    },
  },
}));
app.use(compression({ level: 4, threshold: 1024, filter: (req,res) => !req.path.endsWith('/chat') && compression.filter(req,res) }));
app.use('/api', globalLimiter);
app.use(cors({ origin: config.corsOrigin, credentials: true }));
app.use('/api', require('./middleware/browserSecurity').createBrowserSecurity(config));
app.use(cookieParser); // 解析 refresh token 的 httpOnly Cookie

// 请求体解析
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '64kb', parameterLimit: 100 }));

// ============================================================
// pino HTTP 请求日志
// ============================================================
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    logger.info({
      method: req.method,
      url: req.path,
      status: res.statusCode,
      ms: Date.now() - start,
      userId: req.user?.id,
    }, '%s %s %d', req.method, req.path, res.statusCode);
  });
  next();
});

// 静态文件
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ============================================================
// 路由注册
// ============================================================
// 公开路由
app.use('/api/auth', require('./routes/auth'));
// 健康检查（公开）；/api/v1/health 经上方重写等价可达
app.get('/api/health', (req, res) => {
  res.json({ code: 0, message: 'ok', data: { status: 'running', timestamp: new Date().toISOString() } });
});
// 受保护路由
// 服务级鉴权（agent / 女娲出站调用）插入在 JWT 之前：命中服务凭证即短路，否则放行给 JWT
app.use('/api', require('./middleware/serviceAuth'));
app.use('/api', authMiddleware);
// 注：控制器模块出口已统一包 asyncHandler（见 utils/asyncHandler.js），此处直接挂载即可
app.get('/api/subjects', (req, res) => require('./controllers/questionController').subjects(req, res));
app.use('/api/questions', require('./routes/questions'));
app.use('/api/exam', require('./routes/exam'));
app.use('/api/mistakes', require('./routes/mistakes'));
app.use('/api/favorites', require('./routes/favorites'));
app.use('/api/ai', require('./routes/ai'));
app.use('/api/upload', require('./routes/upload'));
app.use('/api/stats', require('./routes/stats'));
// 学习域：首页对话总览 / 每日题（预设题库采样，无 AI）/ 成长体系 / 每日题量设置
app.use('/api/learning/self-checks', require('./routes/selfChecks'));
app.use('/api/learning', require('./routes/learningCoach'));
app.use('/api/learning', require('./routes/learning'));
// 云朵 agent 工具接口（知识点讲解 / 变式题判分；错题重做在 mistakes 路由内）
app.use('/api/knowledge', require('./routes/knowledge'));
app.use('/api/grading', require('./routes/grading'));
// 社区（学习经验 / 求助 / 笔记，发帖/被赞得积分）
app.use('/api/community/posts', require('./routes/community'));
// 留言反馈（登录态；内容落 user_feedback 表）
app.use('/api/feedback', require('./routes/feedback'));
// 天气代理（Open-Meteo；登录态；失败降级不报错）
app.use('/api/weather', require('./routes/weather'));
// 后台题目管理（路由内部已挂 requireAdmin，非 admin 角色一律 403）
app.use('/api/admin', require('./routes/admin'));

// ============================================================
// 前端静态资源（前后端单服务自包含部署）
// 若 dist/ 构建产物存在，则由本服务同时提供前端页面与 SPA 路由
// ============================================================
const frontendDist = path.join(__dirname, '..', 'dist');
if (fs.existsSync(frontendDist)) {
  app.use(express.static(frontendDist));
  app.get('*', (req, res, next) => {
    // API / 上传等路径放行，交由上方路由与下方 404 处理
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
}

// ============================================================
// 404
// ============================================================
app.use((req, res) => {
  res.status(404).json({ code: 404, message: `路由 ${req.method} ${req.originalUrl} 未找到` });
});

// ============================================================
// 全局错误处理（区分环境）
// ============================================================
app.use((err, req, res, _next) => {
  // multer 错误已在上游处理
  logger.error({ err, method: req.method, path: req.path }, '未捕获错误');
  const status = err.statusCode || err.status || 500;
  res.status(status).json({
    code: status,
    message: config.isProd && status === 500 ? '服务器内部错误' : err.message || '服务器内部错误',
    ...(config.isDev && status === 500 ? { stack: err.stack } : {}),
  });
});

// ============================================================
// 启动（异步引导：MySQL 连通 + 建表校验 + 缓存预热 → 监听）
// ============================================================
let server = null;

async function bootstrap() {
  // 🔴 迁移后必须先 await：数据库不可达时直接失败退出，
  //    避免服务"假装启动成功"然后每个请求 500。
  await initDatabase();

  // 预热缓存（getSubjectTree 已是 async；warm 本身是同步写内存缓存）
  const tree = await getSubjectTree();
  warm('subject:tree', tree, 120);
  logger.info('科目树缓存已预热');

  server = app.listen(config.port, process.env.HOST || '127.0.0.1', () => {
    logger.info('✈️ 民航刷题系统 API 服务已启动');
    logger.info('   Local: http://localhost:%d', config.port);
    logger.info('   统一前缀：/api（Web 沿用）≡ /api/v1（APP/小程序）');
  });
  server.headersTimeout = 15000;
  server.requestTimeout = 30000;
  server.keepAliveTimeout = 5000;
}

// 优雅关闭：等待已有连接结束并关闭连接池
function gracefulShutdown(signal) {
  logger.info('收到 %s，正在关闭服务…', signal);
  const done = () => {
    closePool().catch(() => { /* 池已关等情况忽略 */ }).finally(() => {
      logger.info('服务已停止');
      process.exit(0);
    });
  };
  if (server) {
    server.close(done);
  } else {
    done();
  }
  // 超时强制退出
  setTimeout(() => {
    closePool().catch(() => { /* ignore */ }).finally(() => process.exit(1));
  }, 10000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

if (require.main === module) bootstrap().catch((e) => {
  logger.error({ err: e.message }, '服务启动失败');
  console.error('❌ 服务启动失败:\n' + e.message);
  process.exit(1);
});

module.exports = app; // 便于测试
