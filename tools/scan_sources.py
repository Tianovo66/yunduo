"""扫描 feixing_yuanli 全部来源：SHA-256 指纹、PDF 逐页字符数、标题取样。

输出：D:/yun_duo/知识库/管理/工作资料/飞行原理/00_管理_仅本地/_机器数据_来源指纹与页面分类.json
不修改、不上传任何原文件；纯本地只读扫描。
"""

import hashlib
import json
import os
import sys

import pymupdf

SRC_ROOT = "D:/yun_duo/知识库/原始资料/飞行原理"
OUT_DIR = "D:/yun_duo/知识库/管理/工作资料/飞行原理/00_管理_仅本地"
OUT_JSON = os.path.join(OUT_DIR, "_机器数据_来源指纹与页面分类.json")

TEXT_THRESHOLD = 40  # 与 2026-10-13 盘点口径一致：非空白字符少于 40 记为需 OCR/核查


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def scan_pdf(path, rel):
    doc = pymupdf.open(path)
    pages = []
    for i, page in enumerate(doc, 1):
        text = page.get_text() or ""
        nonblank = sum(1 for ch in text if not ch.isspace())
        pages.append({
            "page": i,
            "chars": nonblank,
            "method": "pdf_text" if nonblank >= TEXT_THRESHOLD else "ocr_or_review",
        })
    # 取样前 3 页与第 10 页文本头，用于人工确认章节归属
    samples = {}
    for pno in (1, 2, 3, 10):
        if pno <= doc.page_count:
            t = (doc[pno - 1].get_text() or "").strip()
            samples[str(pno)] = t[:400]
    doc.close()
    return {
        "pages": doc.page_count if False else len(pages),
        "page_detail": pages,
        "title_samples": samples,
    }


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    entries = []
    for dirpath, dirnames, filenames in os.walk(SRC_ROOT):
        dirnames.sort()
        for fn in sorted(filenames):
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, SRC_ROOT).replace("\\", "/")
            item = {
                "rel_path": rel,
                "size_bytes": os.path.getsize(full),
                "sha256": sha256_of(full),
            }
            lower = fn.lower()
            if lower.endswith(".pdf"):
                item["kind"] = "pdf"
                try:
                    item.update(scan_pdf(full, rel))
                except Exception as e:
                    item["error"] = f"{type(e).__name__}: {e}"
            elif lower.endswith((".docx", ".doc")):
                item["kind"] = "word"
            elif lower.endswith((".md", ".txt")):
                item["kind"] = "text"
            else:
                item["kind"] = "other"
            entries.append(item)
            print(rel, item["kind"], item["size_bytes"], flush=True)

    text_pages = sum(
        1 for e in entries if e["kind"] == "pdf" and "page_detail" in e
        for p in e["page_detail"] if p["method"] == "pdf_text"
    )
    ocr_pages = sum(
        1 for e in entries if e["kind"] == "pdf" and "page_detail" in e
        for p in e["page_detail"] if p["method"] == "ocr_or_review"
    )
    result = {
        "scan_root": SRC_ROOT,
        "text_threshold_chars": TEXT_THRESHOLD,
        "totals": {
            "files": len(entries),
            "pdf_files": sum(1 for e in entries if e["kind"] == "pdf"),
            "pdf_pages": sum(e.get("pages", 0) for e in entries if e["kind"] == "pdf"),
            "pdf_text_pages": text_pages,
            "pdf_ocr_or_review_pages": ocr_pages,
        },
        "files": entries,
    }
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)
    print("TOTALS", result["totals"], flush=True)


if __name__ == "__main__":
    sys.exit(main())
