/**
 * pino 日志器
 * 开发环境使用 pino-pretty 彩色输出，生产环境输出 JSON 便于采集。
 */
const pino = require('pino');
const config = require('./env');
const redact = { paths: ['req.headers.authorization','req.headers.cookie','req.body.password','req.body.old_password','req.body.new_password','req.body.refresh_token','token','refresh_token','learning_code','authorization','cookie'], censor: '[REDACTED]' };

const logger = pino(
  config.isProd
    ? { level: process.env.LOG_LEVEL || 'info', redact }
    : {
        level: process.env.LOG_LEVEL || 'debug', redact,
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:yyyy-mm-dd HH:MM:ss',
            ignore: 'pid,hostname',
          },
        },
      }
);

module.exports = logger;
