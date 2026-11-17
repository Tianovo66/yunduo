# -*- coding: utf-8 -*-
"""提取两份 Word 题目文档（保真），分离学生作答痕迹，导出内嵌图片。

规则（依据计划第二、四节）：
- 按真实文档顺序提取段落与编号；不编造Word页码，来源位置用块序号+题号。
- 题目保真：不改变题干条件、选项、标准答案；仅清理不可见字符与行尾空格。
- 学生痕迹（你选了X、得分X分、正确率统计）保留在保真稿中但明确标记
  “学生作答痕迹-不进入题干知识库”；答案行按官方答案/学生痕迹拆分登记。
- 内嵌图片导出到 05_本地图表附件/<来源ID>/，并登记所属题号。

输出：
  01_保真清洗稿_仅本地/FXYL/<来源ID>/<来源ID>_保真清洗稿.md
  05_本地图表附件/<来源ID>/img-*.png
  00_管理_仅本地/_机器数据_题目结构.json
"""

import json
import os
import re
from datetime import date

from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph

SRC_ROOT = "D:/yun_duo/知识库/原始资料/飞行原理"
KB_ROOT = "D:/yun_duo/知识库/管理/工作资料/飞行原理"
MGMT = os.path.join(KB_ROOT, "00_管理_仅本地")
OUT_ROOT = os.path.join(KB_ROOT, "01_保真清洗稿_仅本地", "FXYL")
ATTACH_ROOT = os.path.join(KB_ROOT, "05_本地图表附件")
ID_TABLE = os.path.join(MGMT, "_机器数据_来源ID表.json")
STRUCT_JSON = os.path.join(MGMT, "_机器数据_题目结构.json")

QNUM_RE = re.compile(r"^(\d+)\s*[.、．]\s*(.*)$")
OPT_RE = re.compile(r"^([A-Da-d])\s*[.、．:：]?\s*(.*)$")
ANS_RE = re.compile(r"^答案\s*[:：]\s*(.*)$")
SCORE_RE = re.compile(r"^得分\s*[:：]\s*(.*)$")
CHAPTER_RE = re.compile(r"^第\s*[0-9一二三四五六七八九十]+\s*章")
STUDENT_PICK_RE = re.compile(r"（?\s*你选了\s*([A-Da-d])\s*）?")
EMOJI_MARK_RE = re.compile(r":(x|white_check_mark|o|heavy_check_mark):")


def clean(s):
    s = s.replace("\x00", "").replace("\u00ad", "").replace("\xa0", " ")
    return s.rstrip()


def iter_blocks(doc):
    for child in doc.element.body.iterchildren():
        if child.tag == qn("w:p"):
            yield ("p", Paragraph(child, doc))
        elif child.tag == qn("w:tbl"):
            yield ("tbl", Table(child, doc))


def para_images(par, doc):
    """返回该段落的内嵌图片 [(partname, ext, blob)]。"""
    out = []
    for blip in par._p.findall(".//" + qn("a:blip")):
        rid = blip.get(qn("r:embed"))
        if not rid:
            continue
        try:
            part = doc.part.related_parts[rid]
        except KeyError:
            continue
        out.append((str(part.partname), part.blob))
    return out


def classify_question(stem, options):
    if options:
        return "选择题"
    if re.search(r"拍照上传|画图|作图|绘出|画出", stem):
        return "作图/综合题"
    if re.search(r"（\s*）|\(\s*\)", stem):
        return "填空题"
    return "待人工确认"


def parse_doc(src, path, prefix):
    doc = Document(path)
    questions = []
    cur = None
    chapter = ""
    block_idx = -1
    image_log = []
    misc_lines = []

    def flush():
        nonlocal cur
        if cur:
            questions.append(cur)
            cur = None

    for kind, block in iter_blocks(doc):
        block_idx += 1
        if kind == "tbl":
            flush()
            misc_lines.append({"块序号": block_idx, "类型": "表格",
                               "内容": f"{len(block.rows)}行x{len(block.columns)}列，待人工转写"})
            continue
        par = block
        text = clean(par.text.strip())
        imgs = para_images(par, doc)
        if imgs:
            for pn, blob in imgs:
                image_log.append({"块序号": block_idx, "partname": pn, "bytes": len(blob),
                                  "blob": blob, "当前章节": chapter})
        if not text:
            continue

        # 章节标题优先于题目续行逻辑：避免标题被上一题吸收导致章节追踪失效
        if CHAPTER_RE.match(text) and len(text) <= 40:
            flush()
            chapter = text
            misc_lines.append({"块序号": block_idx, "类型": "章节标题", "内容": text})
            continue

        m = QNUM_RE.match(text)
        if m and not OPT_RE.match(text):
            flush()
            cur = {
                "题目ID": f"{prefix}-{len(questions) + 1:03d}",
                "题号": int(m.group(1)), "章节": chapter, "块序号": block_idx,
                "题干": m.group(2).strip(), "选项": [], "答案行": [],
                "学生痕迹": [], "状态": "提取完成", "图片块序号": [],
            }
            if imgs:
                cur["图片块序号"] = [block_idx]
            continue
        if cur is not None:
            m = OPT_RE.match(text)
            if m and len(m.group(2)) > 0 and not text.startswith("答案"):
                cur["选项"].append({"标识": m.group(1).upper(), "内容": m.group(2).strip()})
                if imgs:
                    cur["图片块序号"].append(block_idx)
                continue
            m = ANS_RE.match(text)
            if m:
                ans_text = m.group(1).strip()
                pick = STUDENT_PICK_RE.search(ans_text)
                official = EMOJI_MARK_RE.sub("", ans_text)
                official = STUDENT_PICK_RE.sub("", official).strip()
                cur["答案行"].append({"原文": text, "官方答案": official})
                if pick:
                    cur["学生痕迹"].append(f"你选了{pick.group(1).upper()}")
                em = EMOJI_MARK_RE.search(text)
                if em:
                    mark = em.group(1)
                    if mark == "x":
                        cur["学生痕迹"].append("选答标记:x:（答错）")
                    elif mark in ("white_check_mark", "heavy_check_mark"):
                        cur["学生痕迹"].append("选答标记:white_check_mark:（答对）")
                    else:
                        cur["学生痕迹"].append(f"选答标记:{mark}")
                continue
            m = SCORE_RE.match(text)
            if m:
                cur["学生痕迹"].append(f"得分：{m.group(1).strip()}")
                continue
            if "解析" in text:
                cur["解析"] = text if len(text) > 6 else "（空占位，原资料无解析内容）"
                continue
            # 题干续行（长题干换行）或未识别行
            if len(text) > 30 and not cur["选项"] and not cur["答案行"]:
                cur["题干"] += text
            else:
                cur.setdefault("其他行", []).append(text)
        else:
            misc_lines.append({"块序号": block_idx, "类型": "文档级行", "内容": text[:80]})
    flush()

    for q in questions:
        if not q["答案行"]:
            q["状态"] = "答案未提供"
        q["题型"] = classify_question(q["题干"], q["选项"])

    return {"questions": questions, "image_log": image_log, "misc": misc_lines,
            "total_blocks": block_idx + 1}


def write_draft(src, parsed, scan_entry):
    sid = src["id"]
    lines = []
    lines.append("---")
    lines.append(f"来源ID: {sid}")
    lines.append("内容类型: 保真清洗稿（题目文档，仅本地）")
    lines.append("学科ID: FXYL")
    lines.append(f"资料名称: {src['名称']}")
    lines.append(f"提供方: {src['提供方']}")
    lines.append(f"资料类型: {src['类型']}")
    lines.append(f"来源位置: {src['rel']}")
    lines.append(f"文件指纹SHA256: {scan_entry['sha256'] if scan_entry else ''}")
    lines.append(f"提取方式: python-docx 按文档顺序（段落+编号；无原生页码，以块序号定位）")
    lines.append("清洗规则版本: clean-v1（2026-10-13）")
    lines.append("修订号: 1")
    lines.append("审核状态: 未审核")
    lines.append("上传范围: 待确认（见00_管理_仅本地/上传范围登记.md）")
    lines.append(f"生成日期: {date.today().isoformat()}")
    lines.append("---")
    lines.append("")
    n_q = len(parsed["questions"])
    n_ans = sum(1 for q in parsed["questions"] if q["答案行"])
    n_img = len(parsed["image_log"])
    lines.append(f"本稿为 {sid}（{src['名称']}）的本地保真清洗稿，共提取 {n_q} 题，"
                 f"其中含答案行 {n_ans} 题、答案未提供 {n_q - n_ans} 题；内嵌图片 {n_img} 张。"
                 f"学生作答痕迹（选答记录、得分、正确率）保留于稿内并明确标记，"
                 f"按计划不进入题干知识库。审核状态：未审核；上传范围：待确认。")
    lines.append("")
    lines.append("## 处理说明")
    lines.append("")
    lines.append("- 题目按原文档顺序保真提取，未改动题干条件、选项与标准答案。")
    lines.append("- “学生作答痕迹”小节内容为学生个人记录，仅存本地保真稿，禁止进入题干库与任何上传包。")
    lines.append("- “答案未提供”题不得进入可发题清单，需补齐依据（计划第四节）。")
    lines.append("- 内嵌图片已导出至 05_本地图表附件/" + sid + "/，图片使用限制随原资料，未上传。")
    lines.append("")

    if parsed["misc"]:
        lines.append("## 文档级信息（原文档结构行，未静默丢弃）")
        lines.append("")
        for m in parsed["misc"]:
            tag = ""
            if re.search(r"正确|错误|得分|你选|正确率", m["内容"]):
                tag = " —— 学生学习记录，不进入题干知识库"
            lines.append(f"- [块序号 {m['块序号']}] {m['内容']}{tag}")
        lines.append("")

    for q in parsed["questions"]:
        lines.append(f"### {q['题目ID']} · 题 {q['题号']}（{q['章节'] or '未分章'}）")
        lines.append("")
        lines.append(f"- 题型（初判）: {q['题型']}")
        lines.append(f"- 来源位置: 块序号 {q['块序号']}（原文档无原生页码）")
        lines.append(f"- 内容状态: {q['状态']}")
        lines.append("")
        lines.append("题干：")
        lines.append("")
        lines.append(q["题干"])
        lines.append("")
        if q["选项"]:
            lines.append("选项：")
            lines.append("")
            for o in q["选项"]:
                lines.append(f"- {o['标识']}. {o['内容']}")
            lines.append("")
        if q["答案行"]:
            lines.append("参考答案（原资料答案行）：")
            lines.append("")
            for a in q["答案行"]:
                lines.append(f"- {a['官方答案']}")
            lines.append("")
        else:
            lines.append("参考答案：依据未提供（原资料本题无答案行）")
            lines.append("")
        if q.get("解析"):
            lines.append(f"解析：{q['解析']}")
            lines.append("")
        if q.get("图片块序号"):
            lines.append(f"图表：本题引用内嵌图片（块序号 {q['图片块序号']}，见 05_本地图表附件/{sid}/）")
            lines.append("")
        if q["学生痕迹"]:
            lines.append("学生作答痕迹（不进入题干知识库）：")
            lines.append("")
            for t in q["学生痕迹"]:
                lines.append(f"- {t}")
            lines.append("")

    out_dir = os.path.join(OUT_ROOT, sid)
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, f"{sid}_保真清洗稿.md")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    return out_path


def main():
    with open(ID_TABLE, encoding="utf-8") as f:
        id_table = json.load(f)

    result = {}
    prefixes = {"SRC-QEX-001": "Q-EXAM", "SRC-QEX-002": "Q-HWK"}
    for src in id_table["sources"]:
        if src["类型"] != "题目文档":
            continue
        sid = src["id"]
        path = os.path.join(SRC_ROOT, src["rel"])
        print("DOCX", sid, src["rel"], flush=True)
        parsed = parse_doc(src, path, prefixes.get(sid, "Q"))
        out_path = write_draft(src, parsed, None)

        attach_dir = os.path.join(ATTACH_ROOT, sid)
        os.makedirs(attach_dir, exist_ok=True)
        saved_imgs = []
        for i, item in enumerate(parsed["image_log"], 1):
            ext = os.path.splitext(item["partname"])[1] or ".png"
            fn = os.path.join(attach_dir, f"img-{i:02d}{ext}")
            with open(fn, "wb") as f:
                f.write(item["blob"])
            saved_imgs.append({"文件": os.path.relpath(fn, KB_ROOT).replace("\\", "/"),
                               "块序号": item["块序号"], "字节": item["bytes"],
                               "所属章节": item["当前章节"]})

        q_summary = []
        for q in parsed["questions"]:
            q_summary.append({
                "题目ID": q["题目ID"], "题号": q["题号"], "章节": q["章节"], "题型": q["题型"],
                "状态": q["状态"], "选项数": len(q["选项"]),
                "有学生痕迹": bool(q["学生痕迹"]),
                "引用图片块": q.get("图片块序号", []),
                "题干头": q["题干"][:40],
            })
        result[sid] = {
            "输出": os.path.relpath(out_path, KB_ROOT).replace("\\", "/"),
            "题数": len(parsed["questions"]),
            "含答案题数": sum(1 for q in parsed["questions"] if q["答案行"]),
            "答案未提供题号": [q["题号"] for q in parsed["questions"] if not q["答案行"]],
            "学生痕迹题数": sum(1 for q in parsed["questions"] if q["学生痕迹"]),
            "图片": saved_imgs,
            "文档级行": parsed["misc"],
            "题目": q_summary,
        }
        print("  questions", result[sid]["题数"], "with-answer", result[sid]["含答案题数"],
              "images", len(saved_imgs), flush=True)

    with open(STRUCT_JSON, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
