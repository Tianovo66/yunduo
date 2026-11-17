/**
 * 判分引擎题型覆盖测试（纯单元测试，不依赖 HTTP 服务与数据库）
 *
 * 覆盖 single / multiple / judge / fill / essay 五类题型的判分口径、
 * 边界输入、脏数据容错与分值计算。
 */
const s = require('../utils/scoring');
const { ALL_TYPES, TYPE_META } = require('../constants/questionTypes');

let pass = 0;
let failCount = 0;
const failures = [];

function ok(name, cond) {
  if (cond) {
    pass += 1;
  } else {
    failCount += 1;
    failures.push(name);
    console.log('  ✗ FAIL  ' + name);
  }
}

function section(t) {
  console.log('\n' + t);
}

// ------------------------------------------------------------
section('[1] 常量模块自洽');
ok('五类题型齐备', ALL_TYPES.length === 5);
ok('每个题型都有 meta', ALL_TYPES.every((t) => !!TYPE_META[t]));
ok('每个 meta 有正的默认分', ALL_TYPES.every((t) => TYPE_META[t].defaultScore > 0));

// ------------------------------------------------------------
section('[2] 既有题型回归（行为必须不变）');
ok('单选小写等价', s.isAnswerCorrect('single', 'a', 'A') === true);
ok('单选带空格等价', s.isAnswerCorrect('single', ' A ', 'A') === true);
ok('单选不等', s.isAnswerCorrect('single', 'B', 'A') === false);
ok('多选乱序等价', s.isAnswerCorrect('multiple', 'CAB', 'ABC') === true);
ok('多选英文逗号', s.isAnswerCorrect('multiple', 'C,A,B', 'ABC') === true);
ok('多选中文顿号', s.isAnswerCorrect('multiple', 'A、B、C', 'ABC') === true);
ok('多选竖线', s.isAnswerCorrect('multiple', 'B|A|C', 'ABC') === true);
ok('多选缺项判错', s.isAnswerCorrect('multiple', 'AB', 'ABC') === false);
ok('多选多项判错', s.isAnswerCorrect('multiple', 'ABCD', 'ABC') === false);
ok('判断题等价', s.isAnswerCorrect('judge', 'A', 'A') === true);
ok('空答案判错', s.isAnswerCorrect('single', '', 'A') === false);
ok('null 答案判错', s.isAnswerCorrect('single', null, 'A') === false);

// ------------------------------------------------------------
section('[3] 填空题 - 纯文本单空（向后兼容存量数据）');
ok('单空命中', s.isAnswerCorrect('fill', '伯努利', '伯努利') === true);
ok('单空大小写不敏感', s.isAnswerCorrect('fill', 'bernoulli', 'Bernoulli') === true);
ok('单空首尾空白不敏感', s.isAnswerCorrect('fill', '  伯努利  ', '伯努利') === true);
ok('单空不命中', s.isAnswerCorrect('fill', '牛顿', '伯努利') === false);
ok('单空空答案判错', s.isAnswerCorrect('fill', '', '伯努利') === false);

// ------------------------------------------------------------
section('[4] 填空题 - 多空 + 每空多个可接受答案');
const fillQ = {
  question_type: 'fill',
  correct_answer: JSON.stringify(['伯努利', ['升力', '举力']]),
  score: 2,
};
let r = s.gradeAnswer(fillQ, JSON.stringify(['伯努利', '举力']));
ok('两空全对 isCorrect', r.isCorrect === true);
ok('两空全对 ratio=1', r.ratio === 1);
ok('两空全对 score=2', r.score === 2);

r = s.gradeAnswer(fillQ, JSON.stringify(['伯努利', '升力']));
ok('别名答案同样算对', r.isCorrect === true);

r = s.gradeAnswer(fillQ, JSON.stringify(['伯努利', '阻力']));
ok('一空错 isCorrect=false', r.isCorrect === false);
ok('一空错 ratio=0.5', r.ratio === 0.5);
ok('一空错 部分给分 score=1', r.score === 1);
ok('明细标出第0空对', r.detail.blanks[0].correct === true);
ok('明细标出第1空错', r.detail.blanks[1].correct === false);
ok('明细含空位总数', r.detail.totalBlanks === 2);

r = s.gradeAnswer(fillQ, JSON.stringify(['', '']));
ok('全空判错且0分', r.isCorrect === false && r.score === 0);

r = s.gradeAnswer(fillQ, JSON.stringify([' 伯努利 ', '升力']));
ok('空白不敏感', r.isCorrect === true);

r = s.gradeAnswer(fillQ, JSON.stringify(['伯努利']));
ok('少答一空判错', r.isCorrect === false);

r = s.gradeAnswer(fillQ, JSON.stringify(['伯努利', '升力', '多余']));
ok('多答一空不影响前两空判定', r.isCorrect === true);

r = s.gradeAnswer(fillQ, '这不是JSON');
ok('脏输入不抛异常', r.isCorrect === false);

r = s.gradeAnswer({ question_type: 'fill', correct_answer: '{坏JSON', score: 2 }, 'x');
ok('标准答案脏JSON不抛异常', r.isCorrect === false);

// 全角标点归一
r = s.gradeAnswer(
  { question_type: 'fill', correct_answer: JSON.stringify(['A,B']), score: 1 },
  JSON.stringify(['A，B'])
);
ok('填空全角逗号归一后命中', r.isCorrect === true);

// ------------------------------------------------------------
// 回归：单空题里，答案文本本身是合法 JSON 数组时不得被误拆成多空。
// 缺陷现象（修复前）：标准答案 [["[0,1]"]]，学生原样作答 "[0,1]"，
//   parseFillUserAnswer 把它 JSON.parse 成 [0,1]，取第 0 个 "0" 比对 → 判错。
// 修复口径：parseFillUserAnswer 接收期望空位数，单空一律按纯文本。
section('[4b] 填空题 - 单空 × 合法 JSON 数组文本（误判回归）');
const intervalQ = { question_type: 'fill', correct_answer: JSON.stringify([['[0,1]']]), score: 2 };
r = s.gradeAnswer(intervalQ, '[0,1]');
ok('单空数学区间 [0,1] 原样作答判对', r.isCorrect === true);
ok('单空数学区间明细未被拆空', r.detail.totalBlanks === 1 && r.detail.blanks[0].userAnswer === '[0,1]');

r = s.gradeAnswer({ question_type: 'fill', correct_answer: JSON.stringify([['[1,2,3]']]), score: 2 }, '[1,2,3]');
ok('单空集合 [1,2,3] 原样作答判对', r.isCorrect === true);

r = s.gradeAnswer(intervalQ, '[0,2]');
ok('单空数学区间答错仍判错（未过度放宽）', r.isCorrect === false);

// 多空场景必须保持数组解析，不得被上面的修复带偏
r = s.gradeAnswer(fillQ, JSON.stringify(['伯努利', '举力']));
ok('多空仍按 JSON 数组逐空判分', r.isCorrect === true && r.detail.totalBlanks === 2);

// 兼容候选：单空题提交单元素数组 ["x"] 仍需判对（存量数据 / 非 Web 客户端）
r = s.gradeAnswer({ question_type: 'fill', correct_answer: JSON.stringify(['伯努利']), score: 2 }, JSON.stringify(['伯努利']));
ok('单空提交单元素数组仍判对（兼容候选）', r.isCorrect === true);

r = s.gradeAnswer({ question_type: 'fill', correct_answer: JSON.stringify(['伯努利']), score: 2 }, JSON.stringify(['牛顿']));
ok('单空单元素数组答错仍判错', r.isCorrect === false);

// 关键区分：2 元素数组不构成单空候选，必须按原文比对
r = s.gradeAnswer({ question_type: 'fill', correct_answer: JSON.stringify([['0']]), score: 2 }, '[0,1]');
ok('单空题 [0,1] 不得被解包成 "0" 而误判对', r.isCorrect === false);

ok('parseFillUserAnswer 单空不拆数组', s.parseFillUserAnswer('[0,1]', 1).length === 1);
ok('parseFillUserAnswer 单空保留原文', s.parseFillUserAnswer('[0,1]', 1)[0] === '[0,1]');
ok('parseFillUserAnswer 多空正常拆分', s.parseFillUserAnswer(JSON.stringify(['a', 'b']), 2).length === 2);
ok('parseFillUserAnswer 缺省空位数维持旧行为', s.parseFillUserAnswer(JSON.stringify(['a', 'b'])).length === 2);

// ------------------------------------------------------------
section('[5] 大题 - 关键词加权判分');
const essayRubric = {
  keywords: [
    { text: '迎角', aliases: ['攻角', 'AOA'], weight: 2 },
    { text: '临界', weight: 1 },
    { text: '失速', weight: 1 },
  ],
  passRatio: 0.6,
};
const essayQ = {
  question_type: 'essay',
  correct_answer: '当迎角增大到临界迎角时，机翼上表面气流分离，升力骤降，即为失速。',
  scoring_rubric: JSON.stringify(essayRubric),
  score: 5,
};

r = s.gradeAnswer(essayQ, '当迎角超过临界迎角时飞机会失速');
ok('全命中 isCorrect', r.isCorrect === true);
ok('全命中 ratio=1', r.ratio === 1);
ok('全命中 score=5', r.score === 5);
ok('全命中 missed 为空', r.detail.missed.length === 0);

r = s.gradeAnswer(essayQ, '当攻角过大就会失速');
ok('别名 AOA/攻角 命中', r.detail.matched.includes('迎角'));
ok('部分命中 ratio=0.75', r.ratio === 0.75);
ok('部分命中过线判对', r.isCorrect === true);
ok('部分命中 missed 含临界', r.detail.missed.includes('临界'));

r = s.gradeAnswer(essayQ, '飞机会掉下来');
ok('全未命中 isCorrect=false', r.isCorrect === false);
ok('全未命中 ratio=0', r.ratio === 0);
ok('全未命中 missed 三项', r.detail.missed.length === 3);

r = s.gradeAnswer(essayQ, '临界状态很危险');
ok('仅命中权重1 ratio=0.25', r.ratio === 0.25);
ok('未过线判错', r.isCorrect === false);
ok('未过线按比例给分 1.25', r.score === 1.25);

r = s.gradeAnswer(essayQ, '');
ok('空答案 0 分', r.score === 0);
ok('空答案不需人工复核', r.needsManualReview === false);

r = s.gradeAnswer(essayQ, null);
ok('null 答案不抛异常', r.isCorrect === false);

// 无 rubric
r = s.gradeAnswer({ question_type: 'essay', correct_answer: '参考答案', score: 5 }, '随便写点');
ok('无 rubric 标记需人工复核', r.needsManualReview === true);
ok('无 rubric 不擅自判对', r.isCorrect === false);

r = s.gradeAnswer(
  { question_type: 'essay', correct_answer: 'x', scoring_rubric: '{坏JSON', score: 5 },
  'x'
);
ok('坏 rubric JSON 不抛异常', r.needsManualReview === true);

// 简写 keywords（字符串数组）
r = s.gradeAnswer(
  {
    question_type: 'essay',
    correct_answer: 'x',
    scoring_rubric: JSON.stringify({ keywords: ['升力', '阻力'] }),
    score: 4,
  },
  '升力和阻力是一对'
);
ok('keywords 字符串数组简写可用', r.isCorrect === true && r.score === 4);

// 非法权重容错
const badWeight = s.parseRubric(
  JSON.stringify({ keywords: [{ text: 'A', weight: -3 }, { text: 'B', weight: 'x' }] })
);
ok('负权重回退为1', badWeight.keywords[0].weight === 1);
ok('NaN 权重回退为1', badWeight.keywords[1].weight === 1);

// 非法 passRatio 容错
ok('passRatio 越界回退 0.6', s.parseRubric(JSON.stringify({ keywords: ['a'], passRatio: 9 })).passRatio === 0.6);
ok('passRatio 缺省 0.6', s.parseRubric(JSON.stringify({ keywords: ['a'] })).passRatio === 0.6);
ok('空 rubric 关键词为空', s.parseRubric('').keywords.length === 0);
ok('null rubric 不抛异常', s.parseRubric(null).keywords.length === 0);

// 人工复核边界：命中率贴近及格线
r = s.gradeAnswer(
  {
    question_type: 'essay',
    correct_answer: 'x',
    scoring_rubric: JSON.stringify({ keywords: ['A', 'B'], passRatio: 0.5 }),
    score: 2,
  },
  'A'
);
ok('命中率恰在及格线上判对', r.isCorrect === true);
ok('命中率贴近及格线建议人工复核', r.needsManualReview === true);

// ------------------------------------------------------------
section('[6] 分值计算边界');
ok('single 缺省满分 1', s.gradeAnswer({ question_type: 'single', correct_answer: 'A' }, 'A').maxScore === 1);
ok('multiple 缺省满分 2', s.gradeAnswer({ question_type: 'multiple', correct_answer: 'AB' }, 'AB').maxScore === 2);
ok('fill 缺省满分 2', s.gradeAnswer({ question_type: 'fill', correct_answer: 'x' }, 'x').maxScore === 2);
ok('essay 缺省满分 5', s.gradeAnswer({ question_type: 'essay', correct_answer: 'x' }, 'y').maxScore === 5);
ok('score=0 回退题型默认', s.gradeAnswer({ question_type: 'multiple', correct_answer: 'AB', score: 0 }, 'AB').maxScore === 2);
ok('score 为负回退默认', s.gradeAnswer({ question_type: 'single', correct_answer: 'A', score: -5 }, 'A').maxScore === 1);
ok('score 为字符串数字可用', s.gradeAnswer({ question_type: 'single', correct_answer: 'A', score: '3' }, 'A').score === 3);
ok('未知题型不抛异常', s.gradeAnswer({ question_type: 'unknown_type', correct_answer: 'A' }, 'A').isCorrect === true);
ok('question 为空对象不抛异常', s.gradeAnswer({}, 'A').isCorrect === false);

// ------------------------------------------------------------
section('[7] 全角/中文标点归一');
ok('全角逗号归一', s.normalizeAnswer('fill', 'A，B') === s.normalizeAnswer('fill', 'A,B'));
ok('全角空格归一', s.normalizeAnswer('fill', 'A\u3000B') === 'A B');
ok('中文顿号归一', s.normalizeAnswer('fill', 'A、B') === s.normalizeAnswer('fill', 'A,B'));
ok('全角字母归一', s.toHalfWidth('ＡＢＣ') === 'ABC');
ok('全角数字归一', s.toHalfWidth('１２３') === '123');
ok('中文分号归一', s.normalizeAnswer('fill', 'A；B') === s.normalizeAnswer('fill', 'A;B'));
ok('单选不做全角归一（保持原口径）', s.normalizeAnswer('single', 'Ａ') === 'Ａ');

// ------------------------------------------------------------
section('[8] parseFillAnswer 结构');
ok('纯文本 -> 单空', s.parseFillAnswer('伯努利').length === 1);
ok('JSON 字符串数组 -> N 空', s.parseFillAnswer(JSON.stringify(['a', 'b', 'c'])).length === 3);
ok('嵌套数组 -> 每空多答案', s.parseFillAnswer(JSON.stringify([['a', 'b']]))[0].length === 2);
ok('null -> 单空空串', s.parseFillAnswer(null)[0][0] === '');
ok('用户答案纯文本 -> 单元素', s.parseFillUserAnswer('x').length === 1);
ok('用户答案 JSON -> N 元素', s.parseFillUserAnswer(JSON.stringify(['x', 'y'])).length === 2);

// ------------------------------------------------------------
console.log('\n============================================');
console.log(`判分题型覆盖测试：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) {
  console.log('失败项：' + failures.join(' | '));
  process.exit(1);
}
console.log('✅ 全部通过');
process.exit(0);
