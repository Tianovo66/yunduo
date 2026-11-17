# -*- coding: utf-8 -*-
"""题目->知识点 内容匹配调参 v2（临时）：名称词打分 + 高精度提示规则 + 置信度。"""
import os
import re
import sys

KB = r"D:\yun_duo\知识库\管理\工作资料\飞行原理"
KPDIR = os.path.join(KB, "00_管理_仅本地", "知识点目录.md")
QEX2 = os.path.join(KB, "01_保真清洗稿_仅本地", "FXYL", "SRC-QEX-002",
                    "SRC-QEX-002_保真清洗稿.md")

GENERIC = {
    "飞机", "空气", "飞行", "特性", "概念", "原理", "方法", "使用", "介绍", "影响", "因素",
    "分析", "计算", "定义", "性能", "基本", "一般", "相关", "情况", "问题", "特点", "内容",
    "条件", "关系", "曲线", "阶段", "划分", "及其", "产生", "形成", "作用", "变化", "主要",
    "表示", "描述", "基础", "知识", "现象", "处理", "以下", "下列", "关于", "说法", "正确",
    "错误", "包括", "属于", "称为", "以及", "或者", "可以", "为了", "保持", "增加", "减小",
    "增大", "一定", "相同", "不同",
}

# 高精度提示规则（人工核对：仅收窄义、专指词；命中即强加权）
KP_HINTS = [
    ("KP-C01-002", ["流体微团", "微团受到的力", "力平衡方程"]),
    ("KP-C02-005", ["微团的运动分析", "流体微团的运动"]),
    ("KP-C02-001", ["欧拉静平衡", "静平衡微分方程"]),
    ("KP-C02-009", ["空速管", "皮托"]),
    ("KP-C02-008", ["伯努利", "流线谱"]),
    ("KP-C02-007", ["连续性定理", "连续性方程"]),
    ("KP-C02-006", ["旋涡"]),
    ("KP-C03-022", ["诱导阻力", "翼尖涡", "下洗"]),
    ("KP-C03-026", ["地面效应"]),
    ("KP-C03-027", ["前缘缝翼", "缝翼"]),
    ("KP-C03-028", ["后缘襟翼"]),
    ("KP-C03-013", ["库塔", "茹科夫斯基"]),
    ("KP-C03-019", ["升力特性曲线", "阻力特性曲线"]),
    ("KP-C03-025", ["极曲线"]),
    ("KP-C03-024", ["升阻比"]),
    ("KP-C04-004", ["激波", "膨胀波"]),
    ("KP-C04-009", ["临界马赫数", "升力系数随飞行马赫数", "随飞行马赫数", "马赫数的变化曲线", "阻力发散马赫数"]),
    ("KP-C04-012", ["抖振"]),
    ("KP-C04-014", ["后掠翼", "后掠角"]),
    ("KP-C04-011", ["波阻", "高速翼型"]),
    ("KP-C04-002", ["音速", "马赫数", "弱扰动"]),
    ("KP-C05-009", ["进动"]),
    ("KP-C05-010", ["反作用力矩"]),
    ("KP-C05-011", ["滑流"]),
    ("KP-C05-012", ["螺旋桨因素"]),
    ("KP-C06-015", ["荷兰滚", "飘摆", "偏航阻尼器"]),
    ("KP-C06-022", ["配平片", "补偿片"]),
    ("KP-C06-021", ["杆力"]),
    ("KP-C06-027", ["反操纵"]),
    ("KP-C06-012", ["横侧稳定性", "上反角"]),
    ("KP-C06-011", ["方向稳定性"]),
    ("KP-C06-009", ["俯仰稳定性", "焦点"]),
    ("KP-C06-007", ["静稳定性"]),
    ("KP-C06-008", ["阻尼力矩", "动稳定性"]),
    ("KP-C06-001", ["坐标系", "机体轴"]),
    ("KP-C06-023", ["副翼", "方向舵", "驾驶盘", "蹬舵"]),
    ("KP-C06-026", ["最小操纵速度", "VMCA"]),
    ("KP-C06-003", ["俯仰平衡"]),
    ("KP-C06-004", ["方向平衡", "横侧平衡"]),
    ("KP-C07-004", ["平飞性能", "平飞最小速度", "平飞最大速度", "VMD", "VMP"]),
    ("KP-C07-006", ["巡航", "航时", "远航"]),
    ("KP-C07-010", ["上升率", "快升", "陡升", "升限"]),
    ("KP-C07-013", ["下滑", "下降率", "下降角", "滑翔比"]),
    ("KP-C07-014", ["风对飞机上升"]),
    ("KP-C07-017", ["载荷因数", "载荷因素"]),
    ("KP-C07-018", ["标准速率", "盘旋性能"]),
    ("KP-C07-019", ["盘舵协调", "侧滑"]),
    ("KP-C07-023", ["起飞距离", "起飞滑跑", "离地速度", "起飞性能"]),
    ("KP-C07-027", ["起飞性能图表"]),
    ("KP-C07-032", ["着陆性能图表"]),
    ("KP-C07-029", ["着陆距离", "着陆滑跑", "接地速度"]),
    ("KP-C07-034", ["限制载荷", "VNE", "VNO", "VFE", "VLE", "操纵限制速度"]),
    ("KP-C08-006", ["空速减小", "保持高度", "平飞改变速度"]),
    ("KP-C08-024", ["侧风", "偏流", "风分量"]),
    ("KP-C08-021", ["目测"]),
    ("KP-C08-017", ["拉飘", "拉平", "着陆偏差"]),
    ("KP-C09-002", ["失速"]),
    ("KP-C09-007", ["阵风载荷"]),
    ("KP-C09-010", ["风切变"]),
    ("KP-C09-009", ["积冰"]),
    ("KP-C09-011", ["尾流", "尾涡"]),
    ("KP-C09-004", ["一发失效", "关键发动机"]),
    ("KP-C09-006", ["扰动气流", "复杂气象"]),
    ("KP-C09-008", ["机动速度", "使用过载"]),
]

HINT_W = 100.0


def load_kps():
    rows = []
    with open(KPDIR, encoding="utf-8") as f:
        for line in f:
            m = re.match(r"\|\s*(KP-C\d\d-\d+)\s*\|\s*(C\d\d)\s*\|\s*[^|]*\|\s*([^|]+?)\s*\|", line)
            if m:
                rows.append((m.group(1), m.group(2), m.group(3).strip()))
    return rows


def terms_for(name):
    t = set()
    for part in re.split(r"[-—－/、，,；;：:（）()\s]+", name):
        part = part.strip()
        if len(part) >= 2:
            t.add(part)
    for i in range(len(name)):
        for L in (2, 3, 4, 5):
            if i + L <= len(name):
                sub = name[i:i + L]
                if re.fullmatch(r"[\u4e00-\u9fff]+", sub):
                    t.add(sub)
    return {x for x in t if len(x) >= 2 and x not in GENERIC}


def parse_qex2():
    out = {}
    with open(QEX2, encoding="utf-8") as f:
        blocks = re.split(r"\n### (Q-[A-Z]+-\d+) · 题 \d+（[^）]*）\n", f.read())
    for i in range(1, len(blocks), 2):
        qid, body = blocks[i], blocks[i + 1]
        m = re.search(r"题干：\n\n(.*?)(?=\n选项：|\n参考答案|\n解析：|\Z)", body, re.S)
        if m:
            out[qid] = re.sub(r"\s+", " ", m.group(1)).strip()
    return out


def map_one(stem, kp_terms, kp_ch, kp_name):
    sc = {}
    for kp, words in KP_HINTS:
        hit = sum(1 for w in words if w in stem)
        if hit:
            sc[kp] = sc.get(kp, 0) + hit * HINT_W
    for kp, ts in kp_terms.items():
        s = 0
        for t in ts:
            c = stem.count(t)
            if c:
                s += c * (len(t) ** 1.5)
        if s:
            sc[kp] = sc.get(kp, 0) + s
    rank = sorted(sc.items(), key=lambda x: x[1], reverse=True)
    if not rank:
        return None, "低", []
    top = rank[0]
    second = rank[1][1] if len(rank) > 1 else 0
    if top[0] in {k for k, _ in KP_HINTS if any(w in stem for w in dict(KP_HINTS)[k])}:
        conf = "高"
    elif top[1] >= 8 and top[1] >= 1.5 * second:
        conf = "高"
    elif top[1] >= 8:
        conf = "中"
    else:
        conf = "低"
    cands = [(k, round(v, 1), kp_name[k]) for k, v in rank[:3]]
    return top[0], conf, cands


def main():
    kps = load_kps()
    kp_terms = {k: terms_for(n) for k, c, n in kps}
    kp_ch = {k: c for k, c, n in kps}
    kp_name = {k: n for k, c, n in kps}
    qs = parse_qex2()
    ids = list(qs.keys())
    ids.sort()
    dist = {"高": 0, "中": 0, "低": 0}
    lows = []
    for qid in ids:
        kp, conf, cands = map_one(qs[qid], kp_terms, kp_ch, kp_name)
        dist[conf] += 1
        if conf == "低":
            lows.append((qid, qs[qid][:45], cands))
    print("题目总数:", len(ids), " 置信度:", dist)
    print("\n=== 验收报告点名题目 ===")
    focus = ["Q-HWK-011", "Q-HWK-015", "Q-HWK-033", "Q-HWK-050", "Q-HWK-083",
             "Q-HWK-118", "Q-HWK-188", "Q-HWK-207", "Q-HWK-222", "Q-HWK-223"]
    for qid in focus:
        kp, conf, cands = map_one(qs[qid], kp_terms, kp_ch, kp_name)
        print(f"{qid} [{conf}] -> {kp} {kp_name.get(kp,'')}")
        for k, v, n in cands:
            print(f"      {v:6.1f} {k} {n}")
    print(f"\n=== 低置信度样例（共 {len(lows)}）===")
    for qid, s, cands in lows[:25]:
        print(f"{qid} | {s}")
        for k, v, n in cands[:2]:
            print(f"      {v:6.1f} {k} {n}")


if __name__ == "__main__":
    main()
