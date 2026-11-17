/**
 * 文件上传校验中间件
 * 在 multer 之后执行，检查文件魔数（Magic Bytes）防止 MIME 伪造攻击。
 */
const path = require('path');

// 常见图片格式魔数字节前缀
const MAGIC_BYTES = {
  jpg: [
    [0xff, 0xd8, 0xff],
  ],
  jpeg: [
    [0xff, 0xd8, 0xff],
  ],
  png: [
    [0x89, 0x50, 0x4e, 0x47],
  ],
};

function checkMagicBytes(buffer, ext) {
  const signatures = MAGIC_BYTES[ext];
  if (!signatures) return false;
  return signatures.some((sig) =>
    sig.every((byte, i) => buffer[i] === byte)
  );
}

/**
 * 文件魔数校验中间件
 * 必须在 multer 中间件之后使用
 */
function fileMagicCheck(_req, _res, next) {
  // 跳过没有文件的请求（会在路由中处理）
  next();
}

/**
 * 创建魔数校验中间件（用于 upload.single 后）
 */
function createFileValidator() {
  return (req, res, next) => {
    if (!req.file) return next();

    const ext = path.extname(req.file.originalname).toLowerCase().replace('.', '');
    const buffer = req.file.buffer;
    const expectedMime = ext === 'png' ? 'image/png' : 'image/jpeg';
    let dimensions = false;
    if (ext === 'png' && buffer.length >= 33 && buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && buffer.toString('ascii',12,16)==='IHDR') {
      const w=buffer.readUInt32BE(16), h=buffer.readUInt32BE(20);
      dimensions = w>0 && h>0 && w<=4096 && h<=4096;
    } else if (['jpg','jpeg'].includes(ext) && buffer.length >= 12 && buffer[buffer.length-2]===255 && buffer[buffer.length-1]===217) {
      let offset=2;
      while(offset+9<buffer.length) {
        if(buffer[offset]!==255) break;
        const marker=buffer[offset+1], length=buffer.readUInt16BE(offset+2);
        if(length<2 || offset+2+length>buffer.length) break;
        if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)) {
          const h=buffer.readUInt16BE(offset+5), w=buffer.readUInt16BE(offset+7);
          dimensions=w>0 && h>0 && w<=4096 && h<=4096; break;
        }
        offset+=2+length;
      }
    }
    if (!checkMagicBytes(buffer, ext) || req.file.mimetype !== expectedMime || !dimensions) {
      const err = new Error('请上传格式一致且宽高不超过4096像素的有效JPG或PNG图片');
      err.statusCode = 400;
      return next(err);
    }
    next();
  };
}

module.exports = { fileMagicCheck, createFileValidator };
