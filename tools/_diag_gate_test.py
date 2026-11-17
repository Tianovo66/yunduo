# -*- coding: utf-8 -*-
"""临时试算：若把相关性门槛提高为"必须命中长度>=4 的实词，或名称本身（名称<=3字）命中"，
有多少知识点会变为 0 命中（即标记为缺口）。用于评估规则是否过严。用完即弃。
"""
import sys
sys.path.insert(0, r"D:\yun_duo\tools")
import gen_knowledge as G  # noqa

G.load_kps()
zero = []
ok = 0
for ch in sorted(G._chapter_kps.keys()):
    if ch in G.SKIP_CHAPTERS:
        continue
    for kpid, oldno, name in G._chapter_kps[ch]:
        terms = G.terms_for(name)
        real = {t for t in terms if t not in G.GENERIC_KN}
        long4 = {t for t in real if len(t) >= 4}
        allow = G.allowed_bok1_pages(ch) if "SRC-BOK-001" in G.CORPUS.get(ch, []) else None
        hit = 0
        for sid in G.CORPUS.get(ch, ["SRC-BOK-001"]):
            pages = G.load_corpus(sid)
            for pg, text in pages.items():
                if sid == "SRC-BOK-001" and allow is not None and pg not in allow:
                    continue
                for para in text.split("\n\n"):
                    c = G.clean_para(para)
                    if len(c) < 12:
                        continue
                    if long4 and any(t in c for t in long4):
                        hit += 1
                    elif len(name) <= 3 and name in c:
                        hit += 1
        if hit == 0:
            zero.append((kpid, name))
        else:
            ok += 1
print("有命中:", ok, "| 0 命中(将标为缺口):", len(zero))
for z in zero:
    print("   ", z[0], z[1])
