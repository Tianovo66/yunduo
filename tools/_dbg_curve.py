# -*- coding: utf-8 -*-
"""打印剔除横向表格线后的列墨率曲线（2%分辨率），定位真实栏间空白带。"""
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
    colden = ik.mean(axis=0)
    print(f"{sid} p{pno} {w}x{h} mode={mode} splits={splits} 规则行占比={1 - keep.mean():.1%}")
    # 每 1% 页宽一个点
    step = max(1, w // 100)
    pts = []
    for i in range(0, w - step + 1, step):
        pts.append(colden[i:i + step].mean())
    line = " ".join(f"{v:.3f}" for v in pts)
    print("列墨率@1%:", line)
    print("低于0.01的区间:", end=" ")
    i = 0
    out = []
    while i < w:
        if colden[i] <= 0.01:
            j = i
            while j < w and colden[j] <= 0.01:
                j += 1
            if j - i >= w * 0.015:
                out.append(f"{i / w:.0%}-{j / w:.0%}")
            i = j
        else:
            i += 1
    print(", ".join(out) if out else "无")


if __name__ == "__main__":
    main()
