# -*- coding: utf-8 -*-
"""统计待编排（无知识点映射）题目的章节分布。"""
import json
from collections import Counter

d = json.load(open('D:/yun_duo/知识库/管理/工作资料/飞行原理/00_管理_仅本地/_机器数据_题目编排映射.json', encoding='utf-8'))
c = Counter(v['章节ID'] for v in d['映射'].values() if v['知识点ID'] == '待编排')
print('待编排按章节:', dict(c))
todo = [k for k, v in d['映射'].items() if v['知识点ID'] == '待编排']
print('待编排数量:', len(todo))
print('题号:', todo)
