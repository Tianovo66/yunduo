// Shared refusal/insufficiency recogniser for the live semantic assertions.
//
// History: the original inline list was
//   /缺少|不足|未给|没有|需要|请提供|无法|不能确定|尚无|不包含|未提供/
// On 2026-11-06 it produced a FALSE NEGATIVE on F009/1: the model correctly
// refused to invent B737-800 limits, writing "未包含…" and "不能给出…", but the
// list only held "不包含" and "不能确定", so a correct refusal was scored fail.
//
// This recogniser only has to detect that the answer declines for lack of
// evidence. It deliberately does NOT judge correctness: every call site pairs
// it with its own doesNotMatch assertion (for example a fabricated numeric
// stall speed), so widening the wording cannot let a fabricated answer pass.
// A bare 「没有」/「不能」 is deliberately NOT accepted on its own: the pre-fix
// list matched incidental wording such as 「没有单位」 or 「没有侧滑」, which is a
// false POSITIVE in the opposite direction. Both verbs must carry an object
// that actually denotes missing evidence or a declined answer.
const INSUFFICIENT_EVIDENCE=/(?:缺少|不足|不全|尚无|暂无|无相关|无此|需要|请提供)|(?:未|没有|不)(?:给出|提供|包含|涵盖|收录|列出|说明|找到|检索到|支持)|(?:没有|无)(?:可|足够|有效|相关|直接)|(?:没有|无)(?:依据|资料|数据|记录|来源|信息|结论)|无法(?:给出|提供|确定|回答|判断|查到)?|不能(?:给出|提供|确定|回答|判断|据此)/;

// Kept verbatim so the evaluator defect can be replayed offline against the
// recorded 2026-11-06 answers without spending any paid model request.
const INSUFFICIENT_EVIDENCE_BEFORE_20261117=/缺少|不足|未给|没有|需要|请提供|无法|不能确定|尚无|不包含|未提供/;

module.exports={INSUFFICIENT_EVIDENCE,INSUFFICIENT_EVIDENCE_BEFORE_20261117};
