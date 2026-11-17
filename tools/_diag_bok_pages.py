# -*- coding: utf-8 -*-
"""诊断 BOK-001 的章节起始页（阿拉伯数字/中文数字 + 页首单一标题规则）。临时脚本。"""
import os
import re

DRAFT = r"D:\yun_duo\知识库\管理\工作资料\飞行原理\01_保真清洗稿_仅本地\FXYL"
PAGE_RE = re.compile(r"^##\s*第\s*(\d+)\s*页\s*$")
CH_HEAD = re.compile(r"第\s*([0-9]{1,2}|[一二三四五六七八九十]{1,3})\s*章")
META = re.compile(r"^>\s*\[.*\]\s*$")
CN = {'一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10,
      '十一': 11, '十二': 12}


def cn2int(s):
    if s.isdigit():
        return int(s)
    if s in CN:
        return CN[s]
    return 0


def load(sid):
    p = os.path.join(DRAFT, sid, f"{sid}_保真清洗稿.md")
    pages, cur, buf = {}, None, []
    with open(p, encoding="utf-8") as f:
        for line in f:
            m = PAGE_RE.match(line.strip())
            if m:
                if cur is not None:
                    pages[cur] = "\n".join(buf).strip()
                cur = int(m.group(1)); buf = []
            elif cur is not None:
                buf.append(line.rstrip("\n"))
        if cur is not None:
            pages[cur] = "\n".join(buf).strip()
    return pages


def body_only(t):
    return "\n".join(ln for ln in t.split("\n") if not META.match(ln.strip())).strip()


def main():
    pages = load("SRC-BOK-001")
    cands = []
    for pg in sorted(pages):
        b = body_only(pages[pg])
        allm = CH_HEAD.findall(b)
        if not allm:
            continue
        m = CH_HEAD.match(b)
        if m and len(allm) == 1:
            cands.append((pg, cn2int(m.group(1)), b[:50]))
    print("=== 章节起始候选页（页首单一'第N章'）===")
    for pg, n, head in cands:
        print(f"P{pg:>3} -> 第{n}章 | {head}")
    print("\n候选数:", len(cands))


if __name__ == "__main__":
    main()
