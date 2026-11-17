const express = require('express');
const multer = require('multer');
const { upload } = require('../controllers/uploadController');
const { uploadLimiter } = require('../middleware/rateLimit');
const { createFileValidator } = require('../middleware/fileValidator');

const ALLOWED_MIME = ['image/jpeg', 'image/png'];
const MAX_SIZE = 5 * 1024 * 1024;

const multerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_SIZE, files:1, fields:5, parts:6, fieldSize:4096 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME.includes(file.mimetype)) return cb(null, true);
    cb(new Error(`不支持的文件类型，仅支持 JPG 和 PNG`));
  },
});

const router = express.Router();

router.post(
  '/',
  [uploadLimiter, multerUpload.single('file'), createFileValidator()],
  (err, req, res, next) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ code: 400, message: '文件大小超过 5MB 限制' });
      return res.status(400).json({ code: 400, message: err.message });
    }
    if (err) return res.status(400).json({ code: 400, message: err.message });
    next();
  },
  upload
);

module.exports = router;
