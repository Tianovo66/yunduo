# -*- coding: utf-8 -*-
"""OCR 批量共享库：图像分栏检测、渲染、清洗、合并回保真稿、状态更新。

分栏策略（计划第二节：多栏页面重排阅读顺序，不能左右栏逐行交错拼接）：
- PowerShell 5.1 读不到 WinRT Rect 边界框（返回全 0），故分栏检测在图像上完成：
  灰度二值化后按 (400x60) 网格统计墨迹密度，在中部 20%-80% 区域寻找纵向空白带，
  空白带须满足：宽度 2%-30% 页宽、>=80% 高度分桶内该带无墨。
- 判定双栏/三栏后按空白带中心裁剪页面（各段向带内延伸约 10px 余量，
  空白带内无文字，不会重复识别），分段渲染、分段 OCR、按栏序拼接。
- 每页在稿内标注分栏模式；OCR 文本一律标记待校对，不作为专业审核通过。
"""

import json
import os
import re

import numpy as np
import pymupdf

SRC_ROOT = "D:/yun_duo/知识库/原始资料/飞行原理"
KB_ROOT = "D:/yun_duo/知识库/管理/工作资料/飞行原理"
DRAFT_DIR = os.path.join(KB_ROOT, "01_保真清洗稿_仅本地", "FXYL")
STATUS_FILE = os.path.join(KB_ROOT, "00_管理_仅本地", "_机器数据_提取状态.json")
SCRATCH_ROOT = "D:/yun_duo/tools/_ocr_scratch"
OCR_DATA_ROOT = "D:/yun_duo/tools/_ocr_data"
PS1 = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ocr_text.ps1")
CHUNK = 50
DPI = 300

CJK_SPACE_RE = re.compile(r"(?<=[\u3400-\u9fff])[ \t]+(?=[\u3400-\u9fff])")
PUA_MARK_RE = re.compile(r"(?:^[ \t]*|(?<=\s))[\ue000-\uf8ff]+(?=\s|$)")
SEG_NAME_RE = re.compile(r"^p(\d+)(?:_(\d+))?$")


def clean_ocr(text):
    """OCR 文本清洗：仅控制字符、汉字间空格、PUA 列表标记、多余空行；不改实质文字。"""
    text = text.replace("\x00", "").replace("\u00ad", "")
    lines = []
    for ln in text.split("\n"):
        ln = PUA_MARK_RE.sub("· ", ln)
        ln = CJK_SPACE_RE.sub("", ln).rstrip()
        lines.append(ln)
    out, blank = [], 0
    for ln in lines:
        if ln.strip():
            blank = 0
            out.append(ln)
        else:
            blank += 1
            if blank <= 1:
                out.append("")
    return "\n".join(out).strip()


def analyze_layout(page, dpi=DPI):
    """分析页面分栏。返回 (mode, splits_px, pix)；mode in single/two/three。

    两步走：
    1. 行投影剔除横向表格线：表格线行墨率约0.85（通栏），文字行约0.1-0.35，
       以0.5为界剔除此类行，避免表格线地板掩盖栏间空白（术语表即此情形）。
    2. 对其余行计算全分辨率列墨率，以绝对阈值0.01找纵向空白带
       （空白带≈扫描噪声<0.01，正常文字>=0.03），带宽1.5%-30%页宽，
       搜索区域8%-92%；再校验空白带在>=80%的非规则行内确实为空
       （排除通栏标题、页脚、页面中部图形造成的假空白带）。
    """
    pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY)
    w, h = pix.width, pix.height
    if w < 100 or h < 100:
        return "single", [], pix
    arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(h, w)
    ink = arr < 140
    row_den = ink.mean(axis=1)
    keep = row_den <= 0.5
    if keep.sum() < h * 0.2:
        keep = np.ones(h, dtype=bool)
    ik = ink[keep]
    col_den = ik.mean(axis=0)
    # 竖线/填充装饰带：在60%以上非规则行有墨的列（表格边框、幻灯片色带），
    # 既避免其阻断栏间空白检测，也避免把只有边框的无效扇区当成内容栏
    vline = col_den > 0.6
    colden = np.where(vline, 0.0, col_den)
    total = float(colden.sum())
    if total <= 0:
        return "single", [], pix

    lo, hi = int(w * 0.08), int(w * 0.92)
    min_w, max_w = int(w * 0.015), int(w * 0.60)
    runs = []
    i = lo
    while i < hi:
        if colden[i] <= 0.01:
            j = i
            while j < hi and colden[j] <= 0.01:
                j += 1
            if j - i >= min_w:
                runs.append((i, j))
            i = j
        else:
            i += 1

    good = []
    for a, b in runs:
        if b - a > max_w:
            continue
        band_rows = ik[:, a:b].mean(axis=1)
        if (band_rows <= 0.02).mean() < 0.8:
            continue
        good.append((a, b))

    content_cols = (col_den > 0.01) & ~vline

    def segments_ok(trial):
        """校验分割方案：每段墨量>=全页5% 且有墨列数>=20（排除边框线/装订线空段）。"""
        bnds = [0] + [(a + b) // 2 for a, b in trial] + [w]
        for k in range(len(bnds) - 1):
            seg = colden[bnds[k]:bnds[k + 1]]
            if seg.sum() < total * 0.05:
                return False
            if content_cols[bnds[k]:bnds[k + 1]].sum() < 20:
                return False
        return True

    good.sort(key=lambda r: -(r[1] - r[0]))
    chosen = []
    for r in good:
        trial = sorted(chosen + [r])
        if segments_ok(trial):
            chosen = trial
        if len(chosen) == 2:
            break
    if not chosen:
        return "single", [], pix

    bounds = [0] + [(a + b) // 2 for a, b in chosen] + [w]
    splits_px = bounds[1:-1]
    mode = "two" if len(splits_px) == 1 else "three"
    return mode, splits_px, pix


def segment_rects(page, splits_px, pix_w, margin_px=10):
    """按分栏位置生成各栏的裁剪矩形（PDF 点坐标），相邻栏在空白带内重叠 margin。"""
    pr = page.rect
    scale = pr.width / pix_w
    xs = [0.0] + [s * scale for s in splits_px] + [pr.width]
    m = margin_px * scale
    rects = []
    for i in range(len(xs) - 1):
        x0 = xs[i] - (m if i > 0 else 0.0)
        x1 = xs[i + 1] + (m if i < len(xs) - 2 else 0.0)
        rects.append(pymupdf.Rect(max(0.0, x0), 0.0, min(pr.width, x1), pr.height))
    return rects


def render_chunk(pdf_path, pages, outdir, dpi=DPI):
    """渲染一个分块的页（含分栏裁剪），返回 {页码: 分栏模式}。

    单栏页直接复用分析用的灰度渲染图（转RGB保存，Windows OCR 需要 Bgra8）；
    多栏页按空白带裁剪后分别渲染。
    """
    doc = pymupdf.open(pdf_path)
    modes = {}
    for p in pages:
        page = doc[p - 1]
        mode, splits, gpix = analyze_layout(page, dpi)
        modes[p] = mode
        if mode == "single":
            rgb = pymupdf.Pixmap(pymupdf.csRGB, gpix)
            rgb.save(os.path.join(outdir, f"p{p:04d}.png"))
        else:
            for si, r in enumerate(segment_rects(page, splits, gpix.width, dpi)):
                page.get_pixmap(dpi=dpi, clip=r).save(
                    os.path.join(outdir, f"p{p:04d}_{si}.png"))
    doc.close()
    return modes


def parse_ocr_jsonl(path):
    """解析 ocr_text.ps1 输出 -> {页码: (拼接文本, 是否缺段)}。"""
    by_page = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            rec = json.loads(line)
            m = SEG_NAME_RE.match(rec["name"])
            if not m:
                continue
            p, si = int(m.group(1)), int(m.group(2) or 0)
            by_page.setdefault(p, []).append((si, rec.get("text", "")))
    out = {}
    for p, parts in by_page.items():
        parts.sort(key=lambda t: t[0])
        out[p] = "\n".join(t for _, t in parts if t)
    return out


def draft_path(sid):
    return os.path.join(DRAFT_DIR, sid, f"{sid}_保真清洗稿.md")


def _note(prefix, col, ok):
    if not ok:
        core = "OCR未获得文本（纯图/空白页，待人工核对）；提取方式: windows_ocr"
    else:
        core = f"OCR文本，待校对；提取方式: windows_ocr；分栏: {col}"
    return f"> [{prefix}{core}]"


def merge_source(sid, ocr_recs):
    """把 {页码: (文本, 分栏)} 合并回保真稿：替换待OCR占位符或刷新既有OCR块。

    返回 (替换占位数, 刷新数, 剩余待OCR占位数)。幂等：无占位可换时不动头部统计。
    """
    path = draft_path(sid)
    with open(path, encoding="utf-8") as f:
        md = f.read()
    replaced = refreshed = 0
    for p in sorted(ocr_recs):
        text, col = ocr_recs[p]
        ok = bool(text.strip())
        pat = re.compile(rf"(## 第 {p} 页\n)> \[([^\]]*?)待OCR（可提取字符\d+）\]\n")
        m = pat.search(md)
        if m:
            note = _note(m.group(2), col, ok)
            body = f"{note}\n\n{text}\n" if ok else f"{note}\n"
            md = md[:m.start()] + m.group(1) + body + md[m.end():]
            replaced += 1
            continue
        pat2 = re.compile(
            rf"(## 第 {p} 页\n)> \[[^\]]*OCR文本，待校对[^\]]*\]\n\n.*?(?=\n## 第 \d+ 页\n|\Z)",
            re.S)
        m2 = pat2.search(md)
        if m2:
            note = _note("", col, ok)
            body = f"{note}\n\n{text}\n" if ok else f"{note}\n"
            md = md[:m2.start()] + m2.group(1) + body + md[m2.end():]
            refreshed += 1

    remaining = len(re.findall(r"待OCR（可提取字符\d+）", md))
    if replaced or refreshed:
        m = re.search(r"^待OCR页: (\d+)$", md, re.M)
        if m and int(m.group(1)) > 0:
            n_pages = int(re.search(r"^页数: (\d+)$", md, re.M).group(1))
            text_pages = int(re.search(r"^文字页: (\d+)$", md, re.M).group(1))
            done_n = replaced + refreshed
            md = re.sub(r"^文字页: \d+$", f"文字页: {text_pages + done_n}", md, flags=re.M)
            md = re.sub(r"^待OCR页: \d+$", f"待OCR页: {remaining}", md, flags=re.M)
            md = re.sub(r"^提取方式: .*$",
                        "提取方式: pymupdf pdf_text + windows_ocr（图像分栏检测重排）", md, flags=re.M)
            md = re.sub(r"^审核状态: .*$",
                        "审核状态: 未审核（OCR文本待逐字校对，未做专业核对）", md, flags=re.M)
            md = re.sub(rf"共 {n_pages} 页，其中文字页 \d+ 页、待OCR \d+ 页；",
                        f"共 {n_pages} 页，其中文字页 {text_pages + done_n} 页"
                        f"（含OCR页{done_n}）、待OCR {remaining} 页；", md)
            md = re.sub(r"^修订号: (\d+)$", lambda mm: f"修订号: {int(mm.group(1)) + 1}",
                        md, flags=re.M)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(md)
    return replaced, refreshed, remaining


def update_status(sid, done_pages):
    """更新 _机器数据_提取状态.json 中该来源的 OCR 进度。"""
    with open(STATUS_FILE, encoding="utf-8") as f:
        st = json.load(f)
    for s in st["sources"]:
        if s["来源ID"] != sid:
            continue
        remain = [p for p in s["待OCR页列表"] if p not in done_pages]
        s["待OCR页数"] = len(remain)
        s["待OCR页列表"] = remain
        s["OCR完成页数"] = len(done_pages)
        s["OCR待校对"] = True
        break
    st["OCR批次日期"] = "2026-10-13"
    with open(STATUS_FILE, "w", encoding="utf-8", newline="\n") as f:
        json.dump(st, f, ensure_ascii=False, indent=1)


def load_ocr_data(sid):
    """读取该来源已完成的 OCR 数据 {页码: (文本, 分栏)}。"""
    path = os.path.join(OCR_DATA_ROOT, sid + ".jsonl")
    done = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            for line in f:
                r = json.loads(line)
                done[r["page"]] = (r["text"], r["col"])
    return done
