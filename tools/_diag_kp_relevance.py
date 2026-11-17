# -*- coding: utf-8 -*-
"""临时诊断②：用生成器的 terms_for/GENERIC_KN 判定核心结论与详细说明的“主题贴合度”。
贴合度 = 段落中命中的“非泛词、长度>=2”知识点词数。为 0 者高度可疑（问题1）。
不修改任何产物，用完即弃。
"""
import os
import re
import glob
import sys

sys.path.insert(0, r"D:\yun_duo\tools")
import gen_knowledge as G  # noqa

ROOT = r"D:\yun_duo\知识库\管理\工作资料\飞行原理\02_知识点\FXYL"


def read(fp):
    with open(fp, encoding="utf-8") as f:
        return f.read()


def section(md, name):
    m = re.search(r"^##\s*" + name + r"\s*$(.*?)(?=^##\s|\Z)", md, re.S | re.M)
    return m.group(1).strip() if m else ""


rows = []
for fp in sorted(glob.glob(os.path.join(ROOT, "C*", "KP-*.md"))):
    bn = os.path.basename(fp)
    kp = re.match(r"(KP-C\d+)-\d+", bn).group(1)
    kp = re.match(r"(KP-C\d+-\d+)", bn).group(1)
    if kp.startswith(("KP-C10", "KP-C11")):
        continue
    md = read(fp)
    name = (re.search(r"^名称：(.+)$", md, re.M) or [None, ""])[1]
    name = name.split("。别名")[0].strip()
    core = section(md, "核心结论")
    detail = section(md, "详细说明")
    terms = G.terms_for(name)
    # 命中非泛词术语
    def hitcount(txt):
        t = txt.replace(" ", "")
        return sum(1 for x in terms if len(x) >= 2 and x not in G.GENERIC_KN and x in t)
    rows.append((kp, name, hitcount(core), hitcount(detail), len(core), len(detail)))

core0 = [r for r in rows if r[2] == 0]
det1 = [r for r in rows if r[3] <= 1]
print("知识点总数:", len(rows))
print()
print("【核心结论】非泛词命中为 0 （主题可能不符）:", len(core0))
for r in core0:
    print("   ", r[0], r[1], "| core_len=", r[4], "detail_hits=", r[3])
print()
print("【详细说明】非泛词命中 <=1:", len(det1))
for r in det1:
    print("   ", r[0], r[1], "| core_hits=", r[2], "detail_hits=", r[3])
