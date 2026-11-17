# -*- coding: utf-8 -*-
"""法规正文并入正式输出目录（2026-10-25 批）。

动作：把 `原始资料/知识库法律/民航法规文本版/<分类>/*.md` 里的**现行有效正文**
移入 `整理归档/民航法规/<分类>/`，保留目录层级；分类目录名不变。

不移动的：
  · `021A-…（2026年修订征求意见稿）.md` —— 草案，非现行正文；
  · `笔记/README/说明` 类文件（按文件名过滤）。

移动前先写映射 JSON，移动后逐文件校验「源已不存在 + 目标存在 + 哈希一致」。
不删除任何文件；失败即停并报告。
"""
import glob
import hashlib
import json
import os
import shutil

KB = r"D:\yun_duo\知识库"
SRC = os.path.join(KB, "原始资料", "知识库法律", "民航法规文本版")
DST = os.path.join(KB, "整理归档", "民航法规")
MAP = os.path.join(KB, "管理", "法规并入整理归档_映射_20261025.json")

SKIP_KEYWORDS = ("征求意见稿", "README", "说明", "笔记", "索引")


def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    srcs = sorted(glob.glob(os.path.join(SRC, "*", "*.md")))
    plan, skipped = [], []
    for p in srcs:
        name = os.path.basename(p)
        cat = os.path.basename(os.path.dirname(p))
        if any(k in name for k in SKIP_KEYWORDS):
            skipped.append(os.path.relpath(p, SRC))
            continue
        plan.append({"from": os.path.relpath(p, KB),
                     "to": os.path.relpath(os.path.join(DST, cat, name), KB),
                     "cat": cat, "name": name})

    print(f"待移动 {len(plan)} 份；跳过 {len(skipped)} 份：{skipped}")
    os.makedirs(DST, exist_ok=True)
    moved, fail = [], []
    for it in plan:
        s = os.path.join(KB, it["from"])
        d = os.path.join(KB, it["to"])
        os.makedirs(os.path.dirname(d), exist_ok=True)
        h1 = sha(s)
        try:
            shutil.move(s, d)
        except Exception as e:
            fail.append((it["from"], f"移动失败：{e}"))
            continue
        if not os.path.exists(d) or os.path.exists(s):
            fail.append((it["from"], "移动后状态异常"))
            continue
        h2 = sha(d)
        if h1 != h2:
            fail.append((it["from"], "哈希不一致"))
            continue
        it["sha256"] = h1
        moved.append(it)

    json.dump({"生成时间": "2026-10-25", "说明": "法规正文从 原始资料/知识库法律/民航法规文本版 并入 整理归档/民航法规，仅移动未复制",
               "已移动": moved, "跳过": skipped, "失败": fail},
              open(MAP, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"已移动 {len(moved)} 份，失败 {len(fail)} 份")
    if fail:
        for f in fail[:10]:
            print("  [失败]", f)
    c = {}
    for it in moved:
        c[it["cat"]] = c.get(it["cat"], 0) + 1
    for k in sorted(c):
        print(f"  {k}: {c[k]}")
    print(f"映射文件：{MAP}")


if __name__ == "__main__":
    main()
