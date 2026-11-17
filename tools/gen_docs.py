# -*- coding: utf-8 -*-
"""生成 00_管理_仅本地 下的目录类文档：学科目录、知识点目录、来源登记、处理进度、
冲突与缺失记录、变更记录。数据来源：来源ID表.json、扫描JSON、提取状态JSON、
题目结构JSON、README.md。"""

import json
import os
import re
from datetime import date

KB_ROOT = "D:/yun_duo/知识库/管理/工作资料/飞行原理"
MGMT = os.path.join(KB_ROOT, "00_管理_仅本地")
README = "D:/yun_duo/知识库/原始资料/飞行原理/README.md"
TODAY = date.today().isoformat()

CHAPTERS = {
    "C00": "绪论与跨章节资料",
    "C01": "流体的基本属性",
    "C02": "流体静力学与动力学",
    "C03": "飞机的低速空气动力",
    "C04": "飞机的高速空气动力",
    "C05": "螺旋桨的空气动力",
    "C06": "飞机的平衡、稳定性和操纵性",
    "C07": "小型飞机飞行性能",
    "C08": "基本飞行",
    "C09": "特殊飞行",
    "C10": "飞行训练科目",
    "C11": "交通运输专业-空气动力学与飞行原理课件",
}


def load(p):
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def parse_readme():
    entries = []
    text = open(README, encoding="utf-8").read()
    for line in text.splitlines():
        m = re.match(r"^\s*\d+\.\s*(\d+(?:\.\d+)*)(.+?)已完成\s*$", line)
        if m:
            entries.append({"编号": m.group(1), "名称": m.group(2).strip()})
    return entries


def norm_name(name):
    n = re.sub(r"[\s\-—－()（）:：]", "", name)
    for pre in ("飞机的", "飞机", "空气流动描述", "思政小课堂"):
        if n.startswith(pre) and len(n) > len(pre) + 3:
            n = n[len(pre):]
            break
    return n


def gen_kp_catalog(entries):
    """分配稳定知识点ID，检测候选重复组。"""
    seq = {}
    kps = []
    for e in entries:
        ch = e["编号"].split(".")[0]
        seq[ch] = seq.get(ch, 0) + 1
        kps.append({
            "KP": f"KP-C{int(ch):02d}-{seq[ch]:03d}",
            "章节": f"C{int(ch):02d}",
            "原编号": e["编号"],
            "名称": e["名称"],
            "规范化名": norm_name(e["名称"]),
        })
    # 候选重复组：同章内规范化名相同或互相包含（长度>=4）
    groups = []
    used = set()
    for i, a in enumerate(kps):
        if a["KP"] in used or len(a["规范化名"]) < 4:
            continue
        grp = [a["KP"]]
        for b in kps[i + 1:]:
            if b["章节"] != a["章节"] or b["KP"] in used or len(b["规范化名"]) < 4:
                continue
            na, nb = a["规范化名"], b["规范化名"]
            if na == nb or na in nb or nb in na:
                grp.append(b["KP"])
                used.add(b["KP"])
        if len(grp) > 1:
            used.update(grp)
            groups.append(grp)
    return kps, groups


def main():
    id_table = load(os.path.join(MGMT, "_机器数据_来源ID表.json"))
    scan = load(os.path.join(MGMT, "_机器数据_来源指纹与页面分类.json"))
    scan_by_rel = {e["rel_path"]: e for e in scan["files"]}
    extract = load(os.path.join(MGMT, "_机器数据_提取状态.json"))
    extract_by_id = {s["来源ID"]: s for s in extract["sources"]}
    try:
        qstruct = load(os.path.join(MGMT, "_机器数据_题目结构.json"))
    except FileNotFoundError:
        qstruct = {}

    entries = parse_readme()
    kps, groups = gen_kp_catalog(entries)

    # ---------- 学科目录.md ----------
    L = []
    L.append("# 学科目录（飞行原理）")
    L.append("")
    L.append(f"生成日期：{TODAY}；依据：知识库/原始资料/飞行原理/README.md（第十六期课程目录）。")
    L.append("")
    L.append("- 学科ID：**FXYL**（飞行原理）。章节ID一经分配保持稳定。")
    L.append("- README 中“已完成”标注仅为课程建设进度，不表示清洗、审核或上传许可已完成。")
    L.append("- 旧年份课件/教材的原章节号与课程章节不同（如2021版课件第3章实为螺旋桨的空气动力），"
             "对应关系见《来源登记.md》“主题归类”列，编排时不改标题、不并入最新结论。")
    L.append("")
    L.append("| 章节ID | 章节名称 | README知识点条目数 | 已登记来源 |")
    L.append("| --- | --- | ---: | --- |")
    src_by_theme = {}
    for s in id_table["sources"]:
        m = re.match(r"(C\d+)", s["主题"])
        if m:
            src_by_theme.setdefault(m.group(1), []).append(s["id"])
    for cid, cname in CHAPTERS.items():
        n = sum(1 for k in kps if k["章节"] == cid)
        srcs = src_by_theme.get(cid, [])
        L.append(f"| {cid} | {cname} | {n} | {('、'.join(srcs)) if srcs else '—'} |")
    L.append("")
    L.append("## 章节与来源对照说明")
    L.append("")
    L.append("- C00 收录各年份绪论课件与跨章节参考资料（规章、大纲、FAA手册、术语表）。")
    L.append("- C04 高速空气动力：本批无2022版课件原件，2024版第5章（高速空气流动的基本特性）"
             "按主题归入 C11 并注明内容对应 C04；2021版课件缺高速章（原件待定位）。")
    L.append("- C10 飞行训练科目：README 有条目，本批无对应课件原件（待定位）。")
    L.append("- 法规（SRC-REG-*）、考试大纲（SRC-SYL-*）、FAA手册（SRC-MAN-001）、术语表（SRC-GLS-*）"
             "为独立保真资料，不并入课程章节结论。")
    L.append("")
    with open(os.path.join(MGMTMT := MGMT, "学科目录.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(L))

    # ---------- 知识点目录.md ----------
    L = []
    L.append("# 知识点目录（候选底稿）")
    L.append("")
    L.append(f"生成日期：{TODAY}；条目来源：README 知识点列表 {len(entries)} 条。")
    L.append("")
    L.append("- 每个 README 条目分配一个稳定知识点ID（KP-C章-序号），一经分配不因重跑清洗而改变。")
    L.append("- **候选重复组**为按名称相似度的机器初判，须按概念与条件人工核对后才能合并；"
             "未确认合并不删除任何条目（计划第七节）。")
    L.append("- 本目录是编排底稿，不等于已完成知识点文档（02_知识点/ 尚未生成内容）。")
    L.append("")
    L.append("| 知识点ID | 章节 | 原编号 | 名称 | 状态 |")
    L.append("| --- | --- | --- | --- | --- |")
    for k in kps:
        L.append(f"| {k['KP']} | {k['章节']} | {k['原编号']} | {k['名称']} | 待编排 |")
    L.append("")
    L.append("## 候选重复组（待人工确认）")
    L.append("")
    if groups:
        L.append("| 组 | 知识点ID | 原编号与名称 |")
        L.append("| --- | --- | --- |")
        for gi, grp in enumerate(groups, 1):
            by_id = {k["KP"]: k for k in kps}
            names = "；".join(f"{by_id[g]['原编号']} {by_id[g]['名称']}" for g in grp)
            L.append(f"| G{gi:02d} | {'、'.join(grp)} | {names} |")
        L.append("")
        L.append(f"共 {len(groups)} 组候选重复，涉及 {sum(len(g) for g in groups)} 个条目。"
                 "合并规则：实质相同的重复小节映射到同一稳定知识点ID，教学版本在文档中保留；"
                 "条件或版本不一致的保留分支，不作为重复删除。")
    else:
        L.append("未检测到候选重复组。")
    L.append("")
    with open(os.path.join(MGMT, "知识点目录.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(L))

    # ---------- 来源登记.md ----------
    L = []
    L.append("# 来源登记")
    L.append("")
    L.append(f"生成日期：{TODAY}。登记范围：D:/yun_duo/知识库/原始资料/飞行原理 全部文件。")
    L.append("")
    L.append("- 唯一来源ID一经分配保持稳定；修改内容只增加修订号，不改变ID（计划第五节）。")
    L.append("- 上传范围不在本表用单一字段概括，逐项见《上传范围登记.md》。")
    L.append("- 隐藏配置不进入知识处理范围（见文末排除项）。")
    L.append("- 原文件为只读来源，未修改、未上传；完整本地路径仅存本表。")
    L.append("")
    L.append("## 总表")
    L.append("")
    L.append("| 来源ID | 资料名称 | 类型 | 提供方 | 版本 | 语言 | 页数 | 处理状态 |")
    L.append("| --- | --- | --- | --- | --- | --- | ---: | --- |")
    for s in id_table["sources"]:
        rel = s["rel"] if isinstance(s["rel"], str) else s["rel"][0]
        se = scan_by_rel.get(rel, {})
        ex = extract_by_id.get(s["id"])
        if ex:
            pages = ex["页数"]
            if s["id"] == "SRC-GLS-001":
                status = "OCR完成（待校对）"
            elif ex["待OCR页数"] == ex["页数"]:
                status = f"全页待OCR（{ex['页数']}页，稿内保留占位）"
            elif ex["待OCR页数"]:
                status = f"文字页已提取；{ex['待OCR页数']}页待OCR"
            else:
                status = "文字页已提取"
        elif s["类型"] == "题目文档":
            pages = "—"
            status = "已提取（保真稿v1）"
        else:
            pages = "—"
            status = "已登记"
        L.append(f"| {s['id']} | {s['名称']} | {s['类型']} | {s['提供方']} | {s['版本']} | "
                 f"{s['语言']} | {pages} | {status} |")
    L.append("")
    L.append("## 明细（含指纹与路径）")
    L.append("")
    for s in id_table["sources"]:
        rels = s["rel"] if isinstance(s["rel"], list) else [s["rel"]]
        rel = rels[0]
        se = scan_by_rel.get(rel, {})
        ex = extract_by_id.get(s["id"])
        L.append(f"### {s['id']} {s['名称']}")
        L.append("")
        L.append(f"- 资料类型：{s['类型']}；提供方：{s['提供方']}")
        L.append(f"- 版本：{s['版本']}；语言：{s['语言']}；学科：飞行原理（FXYL）")
        L.append(f"- 主题归类：{s['主题']}" + (f"；原章节号：{s['原章节']}" if s.get("原章节") else ""))
        L.append(f"- 原始位置：`D:/yun_duo/知识库/原始资料/飞行原理/{rel}`")
        if len(rels) > 1:
            L.append(f"- 完全重复路径（SHA-256一致，提取一次）：`D:/yun_duo/知识库/原始资料/飞行原理/{rels[1]}`")
        L.append(f"- 文件指纹SHA-256：`{se.get('sha256', '')}`")
        if se.get("pages"):
            L.append(f"- 页数：{se['pages']}；文字页：{se.get('text_pages', '—')}；"
                     f"待OCR/核查页：{se.get('ocr_or_review_pages', '—')}")
        if ex:
            L.append(f"- 保真清洗稿：`{ex['输出']}`（修订号1，审核状态：未审核）")
            if ex.get("待核查页"):
                L.append(f"- 提取异常待核查页：{len(ex['待核查页'])} 页（详见《冲突与缺失记录.md》）")
        if s["类型"] == "题目文档":
            q = qstruct.get(s["id"], {})
            if q:
                L.append(f"- 题目提取：{q['题数']} 题；含答案 {q['含答案题数']} 题；"
                         f"答案未提供 {len(q['答案未提供题号'])} 题；内嵌图片 {len(q['图片'])} 张")
                L.append(f"- 保真清洗稿：`{q['输出']}`")
        if s.get("备注"):
            L.append(f"- 备注：{s['备注']}")
        L.append("- 上传范围：待确认（逐项见《上传范围登记.md》）")
        L.append("")
    L.append("## 排除项（不进入知识处理范围）")
    L.append("")
    for e in id_table["excluded"]:
        L.append(f"- `D:/yun_duo/知识库/原始资料/飞行原理/{e['rel']}`：{e['原因']}。")
    L.append("")
    L.append("## 旧知识库来源（原文待定位）")
    L.append("")
    L.append("- `D:/yun_duo/知识库/管理/工作资料/结构化底库` 的 SQLite/JSONL（三科 111 个来源、6092 知识块）"
             "为旧成果，其原始 PDF/HTML 位于另一台机器，本机无原件。按计划第二节，"
             "旧数据只作清洗底稿，回查原件前不用于修复公式、答案或图表；"
             "相关记录在定位原件后另行登记，不与本批 4909 页相加。")
    L.append("")
    with open(os.path.join(MGMT, "来源登记.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(L))

    # ---------- 处理进度.md ----------
    tot_text = sum(s["文字页"] for s in extract["sources"])
    tot_ocr = sum(s["待OCR页数"] for s in extract["sources"])
    L = []
    L.append("# 处理进度")
    L.append("")
    L.append(f"更新日期：{TODAY}。口径：本地清洗批次，未涉及任何上传。")
    L.append("")
    L.append("## 本批已完成（2026-10-13）")
    L.append("")
    L.append(f"1. 来源盘点与指纹：33 份 PDF（去重后 32 个来源）、2 份 Word、README 全部登记；"
             f"确认术语表双路径完全重复（SHA-256 93016f2b…）。")
    L.append(f"2. PDF 文字页提取：{tot_text} 页生成保真清洗稿（32 个来源），"
             f"{tot_ocr} 页登记为待OCR（保留占位，未删除）。")
    L.append(f"3. 术语表 OCR 验证：SRC-GLS-001 共 9 页完成端到端 OCR（渲染→Windows OCR→合并），"
             f"标记为待校对。")
    L.append(f"4. Word 题目提取：exam_paper 60 题（含学生痕迹分离）、"
             f"homework_answers 262 题（246 题有答案行、16 题依据未提供）、6 张内嵌图片导出。")
    L.append("5. ID 规范与目录骨架：学科/章节/知识点/题目 ID 已分配；知识点目录 182 条 + 候选重复组已生成。")
    L.append("")
    L.append("## 待办（按计划第十一节顺序）")
    L.append("")
    L.append("| 阶段 | 内容 | 状态 |")
    L.append("| --- | --- | --- |")
    L.append("| 一 | 来源登记与上传范围登记 | 本批完成；上传范围待用户逐项确认 |")
    L.append("| 二 | ID 规范固定 | 本批完成（ID规范.md） |")
    L.append("| 三 | 全量提取与清洗 | 文字页完成；**1956页OCR未做**（术语表9页已验证管线） |")
    L.append("| 四 | 知识点/题干/评分依据编排 | 未开始（02/03/04 目录待生成内容） |")
    L.append("| 五 | 专业审核与检索验收 | 未开始 |")
    L.append("| 六 | 按目的地导出 | 未开始（上传范围未确认，不生成导出包） |")
    L.append("| 七 | 插件数据流对齐与女娲接入 | 未开始（前置条件：上传范围确认） |")
    L.append("")
    L.append("## OCR 批次注意事项（下一批次）")
    L.append("")
    L.append("- 规模：1956 页（13 个来源）；按计划预算单独 OCR 约 2.7–10.9 机器小时，需运行前测定。")
    L.append("- 已验证管线：pymupdf 300dpi 渲染 → ocr_images.ps1（Windows 内置 OCR）→ JSONL → 清洗合并。")
    L.append("- **已知限制**：双栏页（如术语表）逐行跨栏交错，中英对照列串行；"
             "批量 OCR 时对双栏页面需先左右分栏再识别，或在稿内标记“跨栏交错待重排”。")
    L.append("- OCR 文本一律标记“待校对”，不作为专业审核通过。")
    L.append("")
    L.append("## 机器数据文件（00_管理_仅本地/_机器数据_）")
    L.append("")
    L.append("- 来源指纹与页面分类.json：全文件 SHA-256 与逐页字符数。")
    L.append("- 来源ID表.json：人工核定的来源ID分配。")
    L.append("- 提取状态.json：PDF 提取结果与待核查页清单。")
    L.append("- 题目结构.json：两份 Word 的题目级结构（题号/章节/题型/状态/学生痕迹标记）。")
    L.append("")
    with open(os.path.join(MGMT, "处理进度.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(L))

    # ---------- 冲突与缺失记录.md ----------
    L = []
    L.append("# 冲突与缺失记录")
    L.append("")
    L.append(f"更新日期：{TODAY}。登记去重、版本差异、缺失项与提取异常；"
             "未解决冲突不进入可自动命题、确定判分或现行规则回答的导出清单（计划第七节）。")
    L.append("")
    L.append("## 一、完全重复（指纹一致，已处理）")
    L.append("")
    L.append("| 项 | 路径A | 路径B | 处理 |")
    L.append("| --- | --- | --- | --- |")
    L.append("| 术语表N | `知识库/原始资料/飞行原理/飞行原理 专业词汇对照表N.pdf` | `知识库/原始资料/飞行原理/规章/飞行原理 专业词汇对照表N.pdf` | "
             "SHA-256 93016f2b15c37a08… 完全一致；登记为同一来源 SRC-GLS-001，OCR 提取一次，两处原文件保留 |")
    L.append("")
    L.append("## 二、版本与结构差异（保留分支，不合并）")
    L.append("")
    L.append("| 项 | 差异 | 处理 |")
    L.append("| --- | --- | --- |")
    L.append("| 2021版课件章节结构 | 第3章=螺旋桨的空气动力、第4章=平衡稳定性操纵性、第6章=盘旋、第8章=失速与螺旋，与 README（2022/第十六期）章节号不同 | 原章节号与主题归类分别登记；编排时保留年份分支，不改标题 |")
    L.append("| 2024版课件 | 交通运输专业课程，面向管制/签派/情报专业；第5章内容对应 C04 高速、第7章对应 C06 | 归入 C11 并注明内容对应章节 |")
    L.append("| 地面专业课件 | 章节为“飞行环境及主要组成部件”“上升与下降”，与 README 不完全对应 | 跨章节主题登记，编排时按知识点拆分归属 |")
    L.append("| 旧版教材 | 《飞行原理》第2版等 4 份， scanned，版本信息待核对 | 待 OCR 后按知识点对照，旧版内容不升格为现行结论 |")
    L.append("| README“已完成”标注 | 指课程建设进度，非清洗/审核/上传许可 | 不作为任何完成度证明 |")
    L.append("")
    L.append("## 三、候选重复小节（机器初判，待人工核对）")
    L.append("")
    L.append(f"- 共 {len(groups)} 组，见《知识点目录.md》“候选重复组”表。"
             "按概念与条件人工核对后决定是否映射到同一知识点ID；未确认前不合并、不删除。")
    L.append("")
    L.append("## 四、缺失项（不得静默丢弃）")
    L.append("")
    noans = qstruct.get("SRC-QEX-002", {}).get("答案未提供题号", [])
    noans_q = qstruct.get("SRC-QEX-002", {}).get("题目", [])
    noans_detail = "；".join(
        f"{q['章节'] or '未分章'} 题{q['题号']}" for q in noans_q if q["状态"] == "答案未提供")
    L.append(f"1. homework_answers.docx 有 {len(noans)} 题无答案行（填空/作图/拍照上传题，部分带“得分”学生痕迹）："
             f"{noans_detail}。状态=依据未提供，补齐前不得进入可发题清单。")
    L.append("2. exam_paper.docx 全部 60 题的“解析内容”均为空占位：无解析文本可用；"
             "如教学需要解析，按计划作为单独原创编写工作并由教员核对，不伪称源文件已有。")
    L.append("3. 2021版课件缺高速空气动力章原件（C04 无 2021 对应件）；C10 飞行训练科目无课件原件：标记原件待定位。")
    L.append("4. 1956 页待 OCR（13 个来源）：纯图页/公式页/图表页占比需 OCR 后逐页登记，未识别页保留占位。")
    L.append("5. homework_answers.docx 内 img-01 与 img-02 为同一图片（MD5 a1284887…），重复插入；登记保留，不删原文件。")
    L.append("")
    L.append("## 五、提取异常待核查页（文字页）")
    L.append("")
    any_flag = False
    for s in extract["sources"]:
        if s["待核查页"]:
            any_flag = True
            pages = "、".join(str(x["页"]) for x in s["待核查页"])
            L.append(f"- {s['来源ID']}：{len(s['待核查页'])} 页（第 {pages} 页）——"
                     f"{s['待核查页'][0]['原因']}等，需对照原件核对公式符号。")
    if not any_flag:
        L.append("- 无。")
    L.append("")
    L.append("## 六、OCR 已知限制")
    L.append("")
    L.append("- Windows OCR 对双栏页面逐行跨栏读取，中英对照术语表出现英文列与中文列串行；"
             "批量 OCR 需分栏处理或标记重排。")
    L.append("- OCR 文本为待校对文本，不等于专业审核通过。")
    L.append("")
    with open(os.path.join(MGMT, "冲突与缺失记录.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(L))

    # ---------- 变更记录.md ----------
    L = []
    L.append("# 变更记录")
    L.append("")
    L.append(f"更新日期：{TODAY}。知识内容更新采用稳定ID与修订记录增量处理（计划第十一节）。")
    L.append("")
    L.append("| 日期 | 变更 | 涉及对象 |")
    L.append("| --- | --- | --- |")
    L.append(f"| {TODAY} | 首次来源盘点与指纹登记；来源ID一次性分配（35 个知识来源） | 全部来源 |")
    L.append(f"| {TODAY} | PDF 文字页提取，保真清洗稿 v1（修订号1） | 32 个 PDF 来源 |")
    L.append(f"| {TODAY} | 术语表 OCR（9 页），待校对 | SRC-GLS-001 |")
    L.append(f"| {TODAY} | Word 题目提取，学生痕迹分离 | SRC-QEX-001/002 |")
    L.append(f"| {TODAY} | 知识点目录底稿（182 条）与候选重复组生成 | 全部 KP |")
    L.append("")
    with open(os.path.join(MGMT, "变更记录.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(L))

    print("KP entries:", len(kps), "candidate groups:", len(groups))
    print("docs written to", MGMT)


if __name__ == "__main__":
    main()
