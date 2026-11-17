const path = require('path');
const crypto = require('crypto');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const config = require('../config/env');
const { ok, fail } = require('../config/response');
const logger = require('../config/logger');

let s3Client = null;
function getS3Client() {
  if (s3Client) return s3Client;
  const { r2 } = config;
  if (!r2.accountId || !r2.accessKeyId || !r2.secretAccessKey || !r2.bucketName) return null;
  s3Client = new S3Client({
    region: 'auto',
    endpoint: `https://${r2.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: r2.accessKeyId, secretAccessKey: r2.secretAccessKey },
    forcePathStyle: true,
  });
  return s3Client;
}

async function upload(req, res) {
  if (!req.file) return fail(res, 400, '请选择要上传的文件', 400);
  const client = getS3Client();
  if (!client) return fail(res, 500, 'R2 存储未配置', 500);
  try {
    const ext = path.extname(req.file.originalname).toLowerCase() || '.jpg';
    const key = `uploads/${Date.now()}_${crypto.randomBytes(8).toString('hex')}${ext}`;
    await client.send(new PutObjectCommand({
      Bucket: config.r2.bucketName,
      Key: key,
      Body: req.file.buffer,
      ContentType: req.file.mimetype,
      CacheControl: 'public, max-age=31536000',
    }));
    const publicUrl = config.r2.publicUrl ? `${config.r2.publicUrl}/${key}` : `https://${config.r2.bucketName}.${config.r2.accountId}.r2.dev/${key}`;
    logger.info({ key, size: req.file.size }, '文件上传成功');
    return ok(res, { url: publicUrl, key, originalName: req.file.originalname, size: req.file.size, mimetype: req.file.mimetype }, '上传成功');
  } catch (err) {
    logger.error({ err }, 'R2 上传失败');
    return fail(res, 500, '文件上传失败，请稍后重试', 500);
  }
}

module.exports = { upload };
