# -*- coding: utf-8 -*-
"""导出待编排题目的题干，供补充关键词映射。"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gen_questions as G  # noqa: E402

d = json.load(open('D:/yun_duo/知识库/管理/工作资料/飞行原理/00_管理_仅本地/_机器数据_题目编排映射.json', encoding='utf-8'))
todo = [k for k, v in d['映射'].items() if v['知识点ID'] == '待编排']
questions = G.parse_draft("SRC-QEX-002")
by_id = {q["题目ID"]: q for q in questions}
for qid in todo:
    q = by_id.get(qid)
    if q:
        print(f"{qid}|{q['章节'][:12]}|{q['题干'][:52]}")
