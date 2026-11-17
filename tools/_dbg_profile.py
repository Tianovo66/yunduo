# -*- coding: utf-8 -*-
"""剖析指定来源页面的列墨迹密度曲线，用于分栏阈值调试。"""
import json
import os
import sys

import PIL.Image
import pymupdf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ocr_lib as L  # noqa: E402

ID_TABLE = os.path.join(L.KB_ROOT, "00_管理_仅本地", "_机器数据_来源ID表.json")


def profile(pdf, pno):
    doc = pymupdf.open(pdf)
    page = doc[pno - 1]
    pix = page.get_pixmap(dpi=300, colorspace=pymupdf.csGRAY)
    doc.close()
    w, h = pix.width, pix.height
    img = PIL.Image.frombytes("L", (w, h), pix.samples)
    bw = img.point(lambda p: 255 if p < 140 else 0).convert("F")
    gx, gy = 400, 60
    grid = bw.resize((gx, gy), PIL.Image.Resampling.BOX)
    px = grid.load()
    colden = [sum(px[x, y] for y in range(gy)) / gy / 255.0 for x in range(gx)]
    return w, h, colden


def main():
    sid = sys.argv[1]
    pages = [int(x) for x in sys.argv[2].split(",")]
    with open(ID_TABLE, encoding="utf-8") as f:
        src = next(s for s in json.load(f)["sources"] if s["id"] == sid)
    rel = src["rel"] if isinstance(src["rel"], str) else src["rel"][0]
    pdf = os.path.join(L.SRC_ROOT, rel)
    for pno in pages:
        w, h, colden = profile(pdf, pno)
        # 打印 0-100% 每 2% 的密度（取 5 桶均值）
        print(f"== {sid} p{pno}  {w}x{h}")
        row = []
        for x in range(0, gx_step := 200, 2):
            seg = colden[x * 2:(x + 1) * 2]
            row.append(f"{sum(seg)/len(seg):.3f}")
        print("  density@2%steps:", " ".join(row))
        # 低于 0.002 的连续段
        runs, i = [], 0
        while i < 400:
            if colden[i] <= 0.002:
                j = i
                while j < 400 and colden[j] <= 0.002:
                    j += 1
                if j - i >= 2:
                    runs.append((i / 4, (j - i) / 4))
                i = j
            else:
                i += 1
        print("  near-zero runs (start%, len%):", [(round(a, 1), round(b, 1)) for a, b in runs])


if __name__ == "__main__":
    main()
