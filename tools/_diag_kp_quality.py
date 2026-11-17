# -*- coding: utf-8 -*-
"""临时诊断：扫描 02 知识点核心结论的若干可疑特征（问题1/3 复核）。
不修改任何产物。用完即弃。
"""
import os
import re
import glob

ROOT = r"D:\yun_duo\知识库\管理\工作资料\飞行原理\02_知识点\FXYL"

def read(fp):
    with open(fp, encoding="utf-8") as f:
        return f.read()

def section(md, name):
    m = re.search(r"^##\s*" + name + r"\s*$(.*?)(?=^##\s|\Z)", md, re.S | re.M)
    return m.group(1).strip() if m else ""

rows = []
for fp in sorted(glob.glob(os.path.join(ROOT, "C*", "KP-*.md"))):
    md = read(fp)
    kp = re.match(r"(KP-C\d+-\d+)", os.path.basename(fp)).group(1)
    name = ""
    m = re.search(r"^名称：(.+)$", md, re.M)
    if m:
        name = m.group(1).strip()
    core = section(md, "核心结论")
    core_clean = re.sub(r"^（以下为.*?结论）", "", core).strip()
    qmarks = core_clean.count("？") + core_clean.count("?")
    is_qlist = ("复习思考题" in core) or (qmarks >= 2)
    # 来源页
    srcs = re.findall(r"【来源: (SRC-[\w\-]+) 第(\d+)页】", md)
    rows.append((kp, name, is_qlist, qmarks, len(core_clean), srcs[:3]))

real = [r for r in rows if not r[0].startswith(("KP-C10", "KP-C11"))]
ql = [r for r in real if r[2]]
print("知识点总数:", len(real))
print("核心结论疑似“复习思考题/问句列表”:", len(ql))
for r in ql:
    print("  ", r[0], r[1], "q=", r[3], "len=", r[4])
