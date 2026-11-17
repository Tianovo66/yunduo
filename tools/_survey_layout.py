# -*- coding: utf-8 -*-
"""普查 analyze_layout 在多样本来源上的判定结果（不OCR，只分析布局）。"""
import json
import os
import sys

import pymupdf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ocr_lib as L  # noqa: E402

ID_TABLE = os.path.join(L.KB_ROOT, "00_管理_仅本地", "_机器数据_来源ID表.json")
STATUS = L.STATUS_FILE


def main():
    # 每源取前 N 页（含待OCR页）
    per_src = int(sys.argv[1]) if len(sys.argv) > 1 else 8
    with open(ID_TABLE, encoding="utf-8") as f:
        id_table = json.load(f)
    with open(STATUS, encoding="utf-8") as f:
        status = json.load(f)
    st_map = {s["来源ID"]: s for s in status["sources"]}
    src_map = {s["id"]: s for s in id_table["sources"]}

    summary = {}
    for sid, src in src_map.items():
        st = st_map.get(sid)
        if not st or not st["待OCR页列表"]:
            continue
        pages = st["待OCR页列表"][:per_src]
        rel = src["rel"] if isinstance(src["rel"], str) else src["rel"][0]
        doc = pymupdf.open(os.path.join(L.SRC_ROOT, rel))
        modes = []
        for p in pages:
            mode, splits, _ = L.analyze_layout(doc[p - 1])
            modes.append((p, mode, [round(s) for s in splits]))
        doc.close()
        n_multi = sum(1 for _, m, _ in modes if m != "single")
        summary[sid] = (n_multi, len(modes))
        flag = " <<<" if n_multi else ""
        print(f"{sid:16s} 多栏 {n_multi}/{len(modes)}{flag}")
        for p, m, s in modes:
            if m != "single":
                print(f"    p{p}: {m} splits={s}")
    print()
    for sid, (nm, nt) in sorted(summary.items()):
        if nm:
            print(f"{sid}: {nm}/{nt} 多栏")


if __name__ == "__main__":
    main()
