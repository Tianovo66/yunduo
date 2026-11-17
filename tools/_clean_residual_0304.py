# -*- coding: utf-8 -*-
"""把 03/04 中不再是新产物的旧映射残留移入项目内归档（不删除）。
归档目录：知识库/管理/工作资料/飞行原理/_旧产物_重跑前备份_20261013/_残留_旧映射/
"""
import json
import os
import shutil

KB = r"D:\yun_duo\知识库\管理\工作资料\飞行原理"
ARCH = os.path.join(KB, "_旧产物_重跑前备份_20261013", "_残留_旧映射")
MAP = os.path.join(KB, "00_管理_仅本地", "_机器数据_题目编排映射.json")


def walk(root):
    out = set()
    for dirpath, _dirs, files in os.walk(root):
        for fn in files:
            if fn.endswith(".md"):
                out.add(os.path.abspath(os.path.join(dirpath, fn)))
    return out


def main():
    with open(MAP, encoding="utf-8") as f:
        mp = json.load(f)["映射"]
    expected = set()
    for qid, info in mp.items():
        ch = info["归类章节"]
        expected.add(os.path.abspath(os.path.join(KB, "03_题干", "FXYL", ch, info["文件名"])))
        expected.add(os.path.abspath(os.path.join(KB, "04_答案与评分依据", "FXYL", ch, f"{qid}_评分依据.md")))
    moved = 0
    for root in (os.path.join(KB, "03_题干"), os.path.join(KB, "04_答案与评分依据")):
        actual = walk(root)
        residual = sorted(actual - expected)
        for p in residual:
            rel = os.path.relpath(p, KB)
            dst = os.path.join(ARCH, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            if os.path.exists(dst):
                dst = dst + ".dup"
            shutil.move(p, dst)
            moved += 1
    print("移入归档的残留文件数:", moved)
    # 归档后清点
    for name, root in (("03_题干", os.path.join(KB, "03_题干")),
                       ("04_答案与评分依据", os.path.join(KB, "04_答案与评分依据"))):
        print(name, "现存 md:", len(walk(root)))


if __name__ == "__main__":
    main()
