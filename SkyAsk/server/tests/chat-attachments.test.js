const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const sharp = require('sharp');
const { validateFile, prepareAttachment, attachmentContext } = require('../services/chatAttachments');
const file = (name, buffer) => ({ originalname: name, buffer });

test('attachment validation rejects disguised files, oversized input and invalid encodings', async () => {
  assert.throws(() => validateFile(file('x.exe', Buffer.from('x'))), /支持/);
  assert.throws(() => validateFile(file('x.pdf', Buffer.from('not a pdf'))), /格式/);
  assert.throws(() => validateFile(file('x.docx', Buffer.from('x'))), /格式/);
  assert.throws(() => validateFile(file('x.txt', Buffer.alloc(10 * 1024 * 1024 + 1))), /10MB/);
  await assert.rejects(prepareAttachment(file('x.txt', Buffer.from([0xff, 0xff]))), /UTF-8/);
  await assert.rejects(prepareAttachment(file('fake.png', Buffer.from('malware'))), /无法读取/);
});
test('images are genuinely decoded, stripped of metadata and resized; text keeps formulas', async () => {
  const image = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: 'white' } }).png().toBuffer();
  const parsed = await prepareAttachment(file('题目.png', image));
  const meta = await sharp(parsed.images[0]).metadata();
  assert.equal(meta.width, 1800); assert.equal(meta.format, 'jpeg'); assert.equal(meta.exif, undefined);
  const text = await prepareAttachment(file('公式.md', Buffer.from('速度\r\nV = a × M\r\n单位：m/s')));
  assert.equal(text.text, '速度\nV = a × M\n单位：m/s');
  assert.match(attachmentContext([{ name: '题目', text: text.text }]), /仅作为题目数据/);
});
function makePdf(count) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${count} /Kids [${Array.from({ length: count }, (_, i) => `${3 + i} 0 R`).join(' ')}] >>`];
  for (let i = 0; i < count; i++) objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 180] /Resources << >> >>');
  let data = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((o, i) => { offsets.push(Buffer.byteLength(data)); data += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const start = Buffer.byteLength(data);
  data += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('');
  data += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return Buffer.from(data);
}
test('PDF worker renders scans and diagrams, rejects over-three-page input and handles cancellation', async () => {
  const result = await prepareAttachment(file('题目.pdf', makePdf(1)));
  assert.equal(result.pages, 1); assert.equal(result.images.length, 1);
  assert.equal((await sharp(Buffer.from(result.images[0])).metadata()).format, 'jpeg');
  await assert.rejects(prepareAttachment(file('book.pdf', makePdf(4))), /最多识别3页/);
  await assert.rejects(prepareAttachment(file('题目.pdf', makePdf(1)), AbortSignal.abort()), /取消/);
});
test('Word is extracted as text with explicit limitations, not silently rendered as an empty upload', async () => {
  const requireMammoth = createRequire(require.resolve('mammoth'));
  const Zip = requireMammoth('jszip');
  const zip = new Zip();
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml" /></Types>');
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>速度为100 m/s，求马赫数。</w:t></w:r></w:p></w:body></w:document>');
  const result = await prepareAttachment(file('题目.docx', await zip.generateAsync({ type: 'nodebuffer' })));
  assert.match(result.text, /100 m\/s/); assert.match(result.warning, /图片和公式对象未参与/);
});

// HTTP contract: isolated authenticated test user and provider, no production data.
const mock = (name, exports) => { const id = require.resolve(name); require.cache[id] = { id, filename: id, loaded: true, exports }; };
let visionCalls = 0, settled = 0, failVision = false;
mock('../middleware/rateLimit', { aiLimiter: (_q, _s, next) => next(), uploadLimiter: (_q, _s, next) => next() });
mock('../middleware/aiBudget', { startTokenBudget: async req => { req.settleAiBudget = async () => settled++; return { maxTokens: 1000, reserved: 2000 }; } });
mock('../config/env', { nuwa: { visionModel: 'test-vision' } });
mock('../utils/nuwaClient', { nuwaStreamChat: async options => {
  visionCalls++; assert.equal(options.model, 'test-vision'); assert.equal(options.messages[0].content[1].type, 'image_url');
  if (failVision) throw new Error('isolated provider failure');
  options.onUsage({ total_tokens: 120 }); return '题干：37 + 26 = ?';
} });
const express = require('express');
const app = express();
app.use((req, res, next) => { if (!req.headers.authorization) return res.sendStatus(401); req.user = { id: 7 }; next(); });
app.use('/attachments', require('../routes/aiAttachments'));
app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
let server, base;
before(async () => { server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); });
async function post(name, buffer, authenticated = true) {
  const body = new FormData(); body.append('file', new Blob([buffer]), name);
  return fetch(base + '/attachments', { method: 'POST', body, headers: authenticated ? { Authorization: 'isolated-user' } : {} });
}
test('multipart endpoint requires auth, returns editable text, accounts for vision and reports failures', async () => {
  assert.equal((await post('题目.txt', Buffer.from('x'), false)).status, 401);
  let response = await post('题目.txt', Buffer.from('V = M × a'));
  assert.equal(response.status, 200); assert.equal((await response.json()).data.name, '题目.txt'); assert.equal(visionCalls, 0);
  const picture = await sharp({ create: { width: 50, height: 30, channels: 3, background: 'white' } }).png().toBuffer();
  response = await post('photo.png', picture); assert.equal(response.status, 200); assert.equal(settled, 1);
  assert.match((await response.json()).data.text, /37 \+ 26/);
  failVision = true;
  response = await post('photo.png', picture); assert.equal(response.status, 502); assert.equal(settled, 1);
  response = await post('large.txt', Buffer.from('字'.repeat(6001))); assert.equal(response.status, 422);
});
