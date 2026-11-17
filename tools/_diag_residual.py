#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""比对 03_题干 / 04_答案 的实际文件与 _机器数据_题目编排映射 的期望文件集，
列出残留（旧映射/旧文件名）文件。仅读取，不删除。
"""
import json, os, re

KB = r"D:\yun_duo\知识库\管理\工作资料\飞行原理"
MAP = os.path.join(KB, "00_管理_仅本地", "_机器数据_题目编排映射.json")
OUT_STEM = os.path.join(KB, "03_题干", "FXYL")
OUT_ANS = os.path.join(KB, "04_答案与评分依据", "FXYL")

with open(MAP, encoding="utf-8") as f:
    mapping = json.load(f)["映射"]

# 期望文件集
exp_stem = set()   # (章节, 文件名)
exp_ans = set()
for qid, info in mapping.items():
    ch = info["章节ID"]
    exp_stem.add((ch, info["文件名"]))
    exp_ans.add((ch, f"{qid}_评分依据.md"))

def actual(root):
    res = set()
    for ch in os.listdir(root):
        d = os.path.join(root, ch)
        if not os.path.isdir(d):
            continue
        for fn in os.listdir(d):
            if fn.endswith(".md"):
                res.add((ch, fn))
    return res

act_stem = actual(OUT_STEM)
act_ans = actual(OUT_ANS)

res_stem = sorted(act_stem - exp_stem)
res_ans = sorted(act_ans - exp_ans)

print(f"=== 03_题干 ===")
print(f"期望 {len(exp_stem)} / 实际 {len(act_stem)} / 残留 {len(res_stem)}")
for ch, fn in res_stem:
    print(f"  残留  {ch}/{fn}")

print(f"\n=== 04_答案与评分依据 ===")
print(f"期望 {len(exp_ans)} / 实际 {len(act_ans)} / 残留 {len(res_ans)}")
for ch, fn in res_ans:
    print(f"  残留  {ch}/{fn}")

print(f"\n残留合计: 03={len(res_stem)} 04={len(res_ans)}")

# 写出完整路径清单供人工审阅（不删除）
out = os.path.join(KB, "00_管理_仅本地", "_机器数据_残留文件清单.txt")
with open(out, "w", encoding="utf-8") as f:
    f.write(f"残留文件清单（待用户确认后删除）\n")
    f.write(f"生成时间: 2026-10-13\n")
    f.write(f"合计: 03_题干={len(res_stem)} 个, 04_答案与评分依据={len(res_ans)} 个\n\n")
    f.write("## 03_题干 残留（旧映射/旧文件名，已被正确章节的新文件取代）\n")
    for ch, fn in res_stem:
        f.write(f"{os.path.join(OUT_STEM, ch, fn)}\n")
    f.write("\n## 04_答案与评分依据 残留\n")
    for ch, fn in res_ans:
        f.write(f"{os.path.join(OUT_ANS, ch, fn)}\n")
print(f"清单已写出: {out}")
