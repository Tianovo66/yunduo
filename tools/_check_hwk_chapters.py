# -*- coding: utf-8 -*-
"""按作业章节抽样题干，核验章节编号与课程章节的对应关系。"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gen_questions as G  # noqa: E402

questions = G.parse_draft("SRC-QEX-002")
for ch in ("第六章(1)", "第六章(2)", "第七章(1)", "第八章(1)", "第八章(2)", "第九章 特殊飞行"):
    qs = [q for q in questions if q["章节"] == ch]
    print(f"== {ch}（{len(qs)}题）抽样：")
    for q in qs[:6]:
        print(f"   {q['题目ID']}|{q['题干'][:46]}")
    print()
