# -*- coding: utf-8 -*-
"""OCR 管线小批量验证：术语表 9 页，端到端 渲染→Windows OCR→合并保真稿。

- 渲染：pymupdf dpi=300，命名 page-NNNN.png（与 ocr_images.ps1 约定一致）。
- OCR：复用 知识库/管理/工作资料/结构化底库/ocr_images.ps1（Windows 内置 OCR，只读执行，不修改）。
- 合并：将 OCR 文本写回 SRC-GLS-001 保真清洗稿对应页，标记提取方式与待校对状态。
- OCR 结果为待校对文本，不标记为专业审核通过（计划第二节）。
"""

import json
import os
import re
import shutil
import subprocess
import sys

import pymupdf

SRC_PDF = "D:/yun_duo/知识库/原始资料/飞行原理/飞行原理 专业词汇对照表N.pdf"
SCRATCH = "D:/yun_duo/tools/_ocr_scratch"
OCR_PS1 = "D:/yun_duo/知识库/管理/工作资料/结构化底库/ocr_images.ps1"
DRAFT = "D:/yun_duo/知识库/管理/工作资料/飞行原理/01_保真清洗稿_仅本地/FXYL/SRC-GLS-001/SRC-GLS-001_保真清洗稿.md"

CJK_SPACE_RE = re.compile(r"(?<=[\u3400-\u9fff])[ \t]+(?=[\u3400-\u9fff])")


def clean_ocr(text):
    text = text.replace("\x00", "").replace("\u00ad", "")
    lines = [CJK_SPACE_RE.sub("", ln).rstrip() for ln in text.split("\n")]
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


def main():
    if os.path.isdir(SCRATCH):
        shutil.rmtree(SCRATCH)
    os.makedirs(SCRATCH)

    doc = pymupdf.open(SRC_PDF)
    for i in range(doc.page_count):
        pix = doc[i].get_pixmap(dpi=300)
        pix.save(os.path.join(SCRATCH, f"page-{i + 1:04d}.png"))
    doc.close()
    print("rendered", len(os.listdir(SCRATCH)), "pages", flush=True)

    result_file = os.path.join(SCRATCH, "_ocr_result.jsonl")
    proc = subprocess.run(
        ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
         "-File", OCR_PS1, "-InputDir", SCRATCH, "-OutputFile", result_file],
        capture_output=True, text=True)
    if proc.returncode != 0 or not os.path.exists(result_file):
        print("OCR FAILED rc=", proc.returncode)
        print(proc.stdout[-2000:])
        print(proc.stderr[-2000:])
        return 1
    print("ocr done", flush=True)

    ocr = {}
    with open(result_file, encoding="utf-8") as f:
        for line in f:
            item = json.loads(line)
            ocr[item["page"]] = clean_ocr(item["text"])
    print("ocr pages:", len(ocr))
    for p in sorted(ocr):
        head = ocr[p].replace("\n", " ")[:60]
        print(f"  p{p}: {len(ocr[p])} chars | {head}")

    # 合并回保真稿（占位符可能带“含N张嵌入图像；”等前缀，用正则兼容）
    with open(DRAFT, encoding="utf-8") as f:
        md = f.read()
    replaced = 0
    for p, text in ocr.items():
        pat = re.compile(rf"(## 第 {p} 页\n)> \[[^\]]*待OCR（可提取字符\d+）\]\n")
        if pat.search(md):
            md = pat.sub(rf"\1> [OCR文本，待校对；提取方式: windows_ocr]\n\n{text}\n", md)
            replaced += 1
    md = re.sub(r"待OCR页: \d+", "待OCR页: 0", md)
    md = re.sub(r"文字页: \d+", "文字页: 9（其中OCR页9）", md)
    md = re.sub(r"^提取方式: .*$", "提取方式: pymupdf pdf_text + windows_ocr（本来源全页OCR）", md, flags=re.M)
    md = re.sub(r"^审核状态: .*$", "审核状态: 未审核（OCR文本待逐字校对，未做专业核对）", md, flags=re.M)
    md = md.replace("其中文字页 0 页、待OCR 9 页", "其中文字页 9 页（均为OCR页，待逐字校对）、待OCR 0 页")
    with open(DRAFT, "w", encoding="utf-8") as f:
        f.write(md)
    print("merged pages:", replaced)
    return 0


if __name__ == "__main__":
    sys.exit(main())
