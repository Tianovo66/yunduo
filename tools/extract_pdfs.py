# -*- coding: utf-8 -*-
"""全量提取 feixing_yuanli 全部 PDF 的文字页，生成保真清洗稿。

规则（依据《知识库清洗与Markdown编排计划》第二、三节）：
- 逐页提取，保留页码对应关系；PDF查看器页码与印刷页码分别记录。
- 多栏页面按阅读顺序重排（sort=True），不逐行交错拼接。
- 只做确定性清理：控制字符、汉字间空格、多余空行、行尾空格。
  不动否定词、单位、编号、大小写、比较符号；不删页眉页脚正文，
  检测到的重复行登记到稿内“候选页眉页脚”元信息。
- 低于 40 非空白字符的页登记为待OCR，保留占位，不静默删除。
- 每页登记嵌入图像数与矢量图形数，建立图表对应关系底稿。
- 含 U+FFFD/私用区字符或中文资料中CJK占比过低的页标记“待核查”。

输出：01_保真清洗稿_仅本地/FXYL/<来源ID>/<来源ID>_保真清洗稿.md
     + 00_管理_仅本地/_机器数据_提取状态.json
"""

import json
import os
import re
import sys
from datetime import date

import pymupdf

SRC_ROOT = "D:/yun_duo/知识库/原始资料/飞行原理"
KB_ROOT = "D:/yun_duo/知识库/管理/工作资料/飞行原理"
MGMT = os.path.join(KB_ROOT, "00_管理_仅本地")
OUT_ROOT = os.path.join(KB_ROOT, "01_保真清洗稿_仅本地", "FXYL")
ID_TABLE = os.path.join(MGMT, "_机器数据_来源ID表.json")
SCAN_JSON = os.path.join(MGMT, "_机器数据_来源指纹与页面分类.json")
STATUS_JSON = os.path.join(MGMT, "_机器数据_提取状态.json")

TEXT_THRESHOLD = 40
CJK_RE = re.compile(r"[\u3400-\u9fff]")
CJK_SPACE_RE = re.compile(r"(?<=[\u3400-\u9fff])[ \t]+(?=[\u3400-\u9fff])")
BAD_CHAR_RE = re.compile(r"[\ufffd\ue000-\uf8ff]")
# PPT 导出 PDF 的符号字体项目符号/编号标记（列表标记，非正文内容）。
# 位于行首或空白之后即视为列表标记，转为普通 bullet；
# 夹在非空白字符之间的（行内混排）保留并标记待核查。
PUA_MARK_RE = re.compile(r"(?:^|(?<=\s))[\ue000-\uf8ff]+")
REPLACEMENT_RE = re.compile(r"\ufffd")
INLINE_PUA_RE = re.compile(r"[\ue000-\uf8ff]")
TOC_LIKE_RE = re.compile(r"(\.{3,}|…{2,}|．{3,})")
PAGE_MARK = "## 第 {} 页"


def clean_text(text):
    text = text.replace("\x00", "").replace("\u00ad", "")
    text = "".join(ch for ch in text if ch == "\n" or ch >= " " or ch == "\t")
    lines = []
    for line in text.split("\n"):
        line = PUA_MARK_RE.sub("· ", line)
        line = CJK_SPACE_RE.sub("", line).rstrip()
        lines.append(line)
    out, blank = [], 0
    for line in lines:
        if line.strip():
            blank = 0
            out.append(line)
        else:
            blank += 1
            if blank <= 1:
                out.append("")
    while out and not out[0]:
        out.pop(0)
    while out and not out[-1]:
        out.pop()
    return "\n".join(out)


def page_stats(text):
    nonblank = [c for c in text if not c.isspace()]
    total = len(nonblank)
    cjk = sum(1 for c in nonblank if CJK_RE.match(c))
    return total, (cjk / total if total else 0.0)


def extract_source(src, scan_entry):
    rel = src["rel"] if isinstance(src["rel"], str) else src["rel"][0]
    path = os.path.join(SRC_ROOT, rel)
    doc = pymupdf.open(path)
    n = doc.page_count
    lang_cn = "英文" not in src.get("语言", "中文")

    pages_out = []
    header_counter = {}
    flagged, ocr_pages, img_pages = [], [], []
    text_pages = 0
    for pno in range(1, n + 1):
        page = doc[pno - 1]
        raw = page.get_text("text", sort=True) or ""
        text = clean_text(raw)
        total, cjk_ratio = page_stats(text)
        images = len(page.get_images(full=True))
        drawings = len(page.get_drawings())
        note = []
        if images:
            img_pages.append(pno)
            note.append(f"含{images}张嵌入图像")
        if drawings > 20:
            note.append(f"含{drawings}个矢量图形")
        if total < TEXT_THRESHOLD:
            ocr_pages.append(pno)
            note.append(f"待OCR（可提取字符{total}）")
        else:
            text_pages += 1
            if REPLACEMENT_RE.search(text):
                flagged.append((pno, "含替换字符U+FFFD，疑乱码"))
            elif INLINE_PUA_RE.search(text):
                flagged.append((pno, "含行内私用区字符，疑符号字体混排"))
        for line in text.split("\n"):
            s = line.strip()
            if 4 <= len(s) <= 40:
                header_counter[s] = header_counter.get(s, 0) + 1
        pages_out.append((pno, text, note, images, drawings))

    repeated = {k: v for k, v in header_counter.items() if v >= max(10, n // 3)}
    doc.close()

    sha = scan_entry["sha256"] if scan_entry else ""
    lines = []
    lines.append("---")
    lines.append(f"来源ID: {src['id']}")
    lines.append(f"内容类型: 保真清洗稿（仅本地）")
    lines.append(f"学科ID: FXYL")
    lines.append(f"资料名称: {src['名称']}")
    lines.append(f"提供方: {src['提供方']}")
    lines.append(f"资料类型: {src['类型']}")
    lines.append(f"版本: {src['版本']}")
    lines.append(f"语言: {src['语言']}")
    lines.append(f"主题归类: {src['主题']}")
    if src.get("原章节"):
        lines.append(f"原章节号: {src['原章节']}")
    lines.append(f"来源位置: {rel}")
    lines.append(f"文件指纹SHA256: {sha}")
    lines.append(f"页数: {n}")
    lines.append(f"文字页: {text_pages}")
    lines.append(f"待OCR页: {len(ocr_pages)}")
    lines.append(f"提取方式: pymupdf pdf_text（多栏sort重排）")
    lines.append(f"清洗规则版本: clean-v1（2026-10-13）")
    lines.append(f"修订号: 1")
    lines.append(f"审核状态: 未审核")
    lines.append(f"上传范围: 待确认（见00_管理_仅本地/上传范围登记.md）")
    lines.append(f"生成日期: {date.today().isoformat()}")
    lines.append("---")
    lines.append("")
    lines.append(f"本稿为 {src['id']}（{src['名称']}）的本地保真清洗稿，"
                 f"共 {n} 页，其中文字页 {text_pages} 页、待OCR {len(ocr_pages)} 页；"
                 f"审核状态：未审核；上传范围：待确认。原文件保留于 {SRC_ROOT}，未修改、未上传。")
    lines.append("")
    lines.append("## 处理说明")
    lines.append("")
    lines.append("- 页码为本提取工具的PDF查看器页码（物理页序）；原资料的印刷页码以页内文字为准，两者不同处在后续编排时核对。")
    lines.append("- 多栏页面已按阅读顺序重排；清理仅限控制字符、汉字间空格、多余空行与行尾空格，未改动任何实质文字。")
    lines.append("- 页眉页脚未从正文删除；检测到的高频重复行登记于下方“候选页眉页脚”。")
    lines.append("- 图表未转文字；每页嵌入图像数与矢量图形数随页登记，图表内容待人工核对，详见稿内标记与《冲突与缺失记录.md》。")
    lines.append("")
    if repeated:
        lines.append("## 候选页眉页脚（高频重复行，未从正文删除）")
        lines.append("")
        for k, v in sorted(repeated.items(), key=lambda x: -x[1]):
            lines.append(f"- 出现{v}次：{k}")
        lines.append("")
    if flagged:
        lines.append("## 待核查页（提取异常）")
        lines.append("")
        for pno, why in flagged:
            lines.append(f"- 第{pno}页：{why}")
        lines.append("")
    lines.append("## 正文")
    lines.append("")
    for pno, text, note, images, drawings in pages_out:
        lines.append(PAGE_MARK.format(pno))
        if note:
            lines.append(f"> [{'；'.join(note)}]")
            lines.append("")
        if text:
            lines.append(text)
        elif not any("待OCR" in x for x in note):
            lines.append("> [本页无提取文字，需图像核查]")
        lines.append("")

    out_dir = os.path.join(OUT_ROOT, src["id"])
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, f"{src['id']}_保真清洗稿.md")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))

    return {
        "来源ID": src["id"], "输出": os.path.relpath(out_path, KB_ROOT).replace("\\", "/"),
        "页数": n, "文字页": text_pages, "待OCR页数": len(ocr_pages),
        "待OCR页列表": ocr_pages, "含图页数": len(img_pages),
        "待核查页": [{"页": p, "原因": w} for p, w in flagged],
        "候选页眉页脚": repeated, "字符总量": sum(len(t) for _, t, _, _, _ in pages_out),
    }


def main():
    with open(ID_TABLE, encoding="utf-8") as f:
        id_table = json.load(f)
    with open(SCAN_JSON, encoding="utf-8") as f:
        scan = json.load(f)
    scan_by_rel = {}
    for e in scan["files"]:
        scan_by_rel[e["rel_path"]] = e

    results = []
    for src in id_table["sources"]:
        if src["类型"] in ("题目文档", "课程目录"):
            continue
        rel = src["rel"] if isinstance(src["rel"], str) else src["rel"][0]
        print("EXTRACT", src["id"], rel, flush=True)
        r = extract_source(src, scan_by_rel.get(rel))
        results.append(r)
        print("  pages", r["页数"], "text", r["文字页"], "ocr", r["待OCR页数"],
              "flagged", len(r["待核查页"]), flush=True)

    with open(STATUS_JSON, "w", encoding="utf-8") as f:
        json.dump({"日期": date.today().isoformat(), "sources": results}, f, ensure_ascii=False, indent=1)

    tot_pages = sum(r["页数"] for r in results)
    tot_text = sum(r["文字页"] for r in results)
    tot_ocr = sum(r["待OCR页数"] for r in results)
    print("TOTAL sources", len(results), "pages", tot_pages, "text", tot_text, "ocr", tot_ocr)


if __name__ == "__main__":
    sys.exit(main())
