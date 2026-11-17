/**
 * 社区控制器（学习经验 / 求助 / 笔记：发帖 / 点赞 / 评论）。
 *
 * MySQL 迁移（2026-10）中一并完成了"数据下沉"：此前本控制器是全后端唯一
 * 直连 SQL（db.prepare 裸 SQL × 13）的地方，现已全部下沉到 db/queries.js
 * （listPosts / getPostDetail / createPost / toggleLikePost / addPostComment，均为异步），
 * 控制器只保留校验、积分结算与响应组装。积分规则仍留在控制器（业务规则层）。
 */
const Q = require('../db/queries');
const L = require('../db/learningQueries');
const { POINTS } = require('../utils/growth');
const { ok, fail } = require('../config/response');
const { wrapHandlers } = require('../utils/asyncHandler');

const TAGS = ['求助', '笔记', '经验'];

/** 帖子列表（信息流）。tag 为空 = 全量（「推荐」tab 按热度排序）；否则按 tag 筛选 */
async function listPosts(req, res) {
  const { tag, page = 1, size = 20, sort = 'new' } = req.query;
  const userId = req.user.id;
  const result = await Q.listPosts(userId, { tag, page, size, sort });
  return ok(res, result);
}

/** 发帖：标题 + 正文 + 学科标签，发帖 +积分 */
async function createPost(req, res) {
  const { title, content, tag = '笔记' } = req.body;
  const userId = req.user.id;
  if (!TAGS.includes(tag)) return fail(res, 400, '标签无效');

  const { id } = await Q.createPost(userId, {
    title: String(title).trim(),
    content: String(content).trim(),
    tag,
  });

  // 发帖积分
  await L.addPoints(userId, POINTS.POST_CREATE);

  return ok(res, { id, gained_points: POINTS.POST_CREATE }, '发布成功');
}

/** 帖子详情（含评论列表） */
async function getPost(req, res) {
  const postId = parseInt(req.params.id, 10);
  const userId = req.user.id;
  const post = await Q.getPostDetail(userId, postId);
  if (!post) return fail(res, 404, '帖子不存在');
  return ok(res, post);
}

/** 点赞 / 取消点赞（toggle）。首次点赞给帖子作者 +积分 */
async function toggleLike(req, res) {
  const postId = parseInt(req.params.id, 10);
  const userId = req.user.id;

  const r = await Q.toggleLikePost(userId, postId);
  if (!r) return fail(res, 404, '帖子不存在');

  if (r.liked && r.authorId !== userId) {
    // 给帖子作者 +积分（自己赞自己不额外加分，避免刷分）
    await L.addPoints(r.authorId, POINTS.POST_LIKED);
  }

  return ok(res, { liked: r.liked, likes: r.likes }, r.liked ? '已点赞' : '已取消点赞');
}

/** 评论 */
async function addComment(req, res) {
  const postId = parseInt(req.params.id, 10);
  const userId = req.user.id;
  const { content } = req.body;

  const r = await Q.addPostComment(userId, postId, String(content).trim());
  if (!r) return fail(res, 404, '帖子不存在');

  return ok(res, { id: r.id }, '评论成功');
}

/**
 * 删除自己的帖子（发帖管理页用）。
 * 仅作者本人可删（SQL WHERE id AND user_id），级联清理评论/点赞。
 * 不区分"不存在/非本人"，避免泄露帖子归属。
 */
async function removePost(req, res) {
  const postId = parseInt(req.params.id, 10);
  const userId = req.user.id;

  const removed = await Q.removePost(userId, postId);
  if (!removed) return fail(res, 404, '帖子不存在或无权删除', 404);

  return ok(res, null, '已删除');
}

module.exports = wrapHandlers({ listPosts, createPost, getPost, removePost, toggleLike, addComment });
