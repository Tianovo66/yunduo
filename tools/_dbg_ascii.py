# -*- coding: utf-8 -*-
"""ASCII 可视化页面墨迹网格（100x30），直观看分栏结构。"""
import json
import os
import sys

import PIL.Image
import pymupdf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ocr_lib as L  # noqa: E402

ID_TABLE = os.path.join(L.KB_ROOT, "00_管理_仅本地", "_机器数据_来源ID表.json")
CHARS = " .:-=+*#%@"


def main():
    sid = sys.argv[1]
    pno = int(sys.argv[2])
    with open(ID_TABLE, encoding="utf-8") as f:
        src = next(s for s in json.load(f)["sources"] if s["id"] == sid)
    rel = src["rel"] if isinstance(src["rel"], str) else src["rel"][0]
    doc = pymupdf.open(os.path.join(L.SRC_ROOT, rel))
    pix = doc[pno - 1].get_pixmap(dpi=150, colorspace=pymupdf.csGRAY)
    doc.close()
    w, h = pix.width, pix.height
    img = PIL.Image.frombytes("L", (w, h), pix.samples)
    bw = img.point(lambda p: 255 if p < 140 else 0).convert("F")
    gx, gy = 100, 30
    grid = bw.resize((gx, gy), PIL.Image.Resampling.BOX)
    px = grid.load()
    print(f"{sid} p{pno} ({w}x{h}@150dpi) 墨迹网格：")
    for y in range(gy):
        row = ""
        for x in range(gx):
            v = px[x, y] / 255.0
            row += CHARS[min(len(CHARS) - 1, int(v * (len(CHARS) - 1) + 0.5))]
        print("  |" + row + "|")


if __name__ == "__main__":
    main()
