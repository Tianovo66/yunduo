#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""诊断各来源保真稿中仍为空的页面（无实质正文），确定真实剩余 OCR 量。
仅读取、不修改任何文件。
"""
import os, re, sys

DRAFT_ROOT = r"D:\yun_duo\知识库\管理\工作资料\飞行原理\01_保真清洗稿_仅本地\FXYL"

page_re = re.compile(r"^##\s*第\s*(\d+)\s*页\s*$")
meta_re = re.compile(r"^>\s*\[.*\]\s*$")

def scan_one(md_path):
    pages = []  # (num, body_len, body_preview)
    cur_num = None
    buf = []
    def flush():
        if cur_num is None:
            return
        # 去掉元数据行，统计正文长度
        body_lines = [l for l in buf if not meta_re.match(l.strip())]
        text = "\n".join(body_lines).strip()
        # 去掉可能的占位提示语
        text_clean = text
        pages.append((cur_num, len(text_clean), text_clean[:40]))
    with open(md_path, encoding="utf-8") as f:
        for line in f:
            m = page_re.match(line.strip())
            if m:
                flush()
                cur_num = int(m.group(1))
                buf = []
            else:
                if cur_num is not None:
                    buf.append(line)
        flush()
    return pages

def main():
    total_empty = 0
    report = []
    for sid in sorted(os.listdir(DRAFT_ROOT)):
        d = os.path.join(DRAFT_ROOT, sid)
        if not os.path.isdir(d):
            continue
        md = os.path.join(d, sid + "_保真清洗稿.md")
        if not os.path.isfile(md):
            continue
        pages = scan_one(md)
        if not pages:
            continue
        # 空页阈值：正文有效字符 < 15 视为未提取（图表页 OCR 通常也 > 50 字）
        empty = [p for p in pages if p[1] < 15]
        short = [p for p in pages if 15 <= p[1] < 80]
        if empty or short:
            report.append((sid, len(pages), len(empty), len(short), empty[:40]))
            total_empty += len(empty)
    print("来源ID           总页   空页   短页(<80)   空页号")
    print("-" * 80)
    for sid, tot, ne, ns, empties in report:
        nums = ",".join(str(e[0]) for e in empties)
        if len(nums) > 60:
            nums = nums[:60] + "..."
        print(f"{sid:14s} {tot:5d}  {ne:5d}  {ns:5d}     {nums}")
    print("-" * 80)
    print(f"空页合计: {total_empty}")

if __name__ == "__main__":
    main()
