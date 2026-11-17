#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""按用户确认，删除（移入回收站）250 个旧映射残留文件。
读取 _机器数据_残留文件清单.txt，逐文件 os.remove（环境 safe-delete 钩子会移入回收站，可恢复）。
删除前不做第二次确认（用户已在对话中确认"确认删除250个残留"）。
"""
import os

KB = r"D:\yun_duo\知识库\管理\工作资料\飞行原理"
LIST = os.path.join(KB, "00_管理_仅本地", "_机器数据_残留文件清单.txt")

ok, fail = 0, 0
failed = []
with open(LIST, encoding="utf-8") as f:
    for line in f:
        p = line.strip()
        if not p.endswith(".md"):
            continue
        if not os.path.isfile(p):
            print(f"跳过(不存在): {p}")
            continue
        try:
            os.remove(p)  # 触发 safe-delete 钩子 -> 回收站（可恢复）
            ok += 1
        except Exception as e:
            fail += 1
            failed.append((p, str(e)))

print(f"已删除(入回收站): {ok} 个；失败: {fail} 个")
if failed:
    print("失败清单：")
    for p, e in failed[:30]:
        print(f"  {p} -> {e}")
