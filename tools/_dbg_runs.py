# -*- coding: utf-8 -*-
"""打印 analyze_layout 内部中间量（runs/good/chosen），定位分割决策。"""
import json
import os
import sys

import numpy as np
import pymupdf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ocr_lib as L  # noqa: E402

ID_TABLE = os.path.join(L.KB_ROOT, "00_管理_仅本地", "_机器数据_来源ID表.json")


def main():
    sid, pno = sys.argv[1], int(sys.argv[2])
    with open(ID_TABLE, encoding="utf-8") as f:
        src = next(s for s in json.load(f)["sources"] if s["id"] == sid)
    rel = src["rel"] if isinstance(src["rel"], str) else src["rel"][0]
    doc = pymupdf.open(os.path.join(L.SRC_ROOT, rel))
    page = doc[pno - 1]
    mode, splits, pix = L.analyze_layout(page)
    w, h = pix.width, pix.height
    arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(h, w)
    ink = arr < 140
    row_den = ink.mean(axis=1)
    keep = row_den <= 0.5
    if keep.sum() < h * 0.2:
        keep = np.ones(h, dtype=bool)
    ik = ink[keep]
    col_den = ik.mean(axis=0)
    vline = col_den > 0.6
    colden = np.where(vline, 0.0, col_den)
    lo, hi = int(w * 0.08), int(w * 0.92)
    min_w, max_w = int(w * 0.015), int(w * 0.30)
    runs = []
    i = lo
    while i < hi:
        if colden[i] <= 0.01:
            j = i
            while j < hi and colden[j] <= 0.01:
                j += 1
            if j - i >= min_w:
                runs.append((i, j))
            i = j
        else:
            i += 1
    print(f"{sid} p{pno} {w}x{h} mode={mode} splits={splits}")
    print("候选空白带(起点%,终点%,宽度%):")
    for a, b in runs:
        band_rows = ik[:, a:b].mean(axis=1)
        sparse = (band_rows <= 0.02).mean()
        print(f"  {a / w:6.1%} - {b / w:6.1%}  宽{(b - a) / w:5.1%}  行稀疏度={sparse:.0%}"
              f"  {'超宽' if b - a > max_w else ''}{'不稀疏' if sparse < 0.8 else ''}")
    print("竖线列数:", int(vline.sum()))


if __name__ == "__main__":
    main()
