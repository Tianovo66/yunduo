# -*- coding: utf-8 -*-
"""按算法检出的分割线渲染各栏图像，供目验分段内容是否正确。"""
import json
import os
import sys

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
    mode, splits, gpix = L.analyze_layout(page)
    print("mode:", mode, "splits:", splits, "page_w:", gpix.width)
    if mode == "single":
        print("单栏，无需分割")
        return
    for si, r in enumerate(L.segment_rects(page, splits, gpix.width)):
        page.get_pixmap(dpi=120, clip=r).save(f"D:/yun_duo/tools/_peek_seg{si}.png")
        print(f"seg{si}: x {r.x0:.0f}-{r.x1:.0f} pt -> _peek_seg{si}.png")


if __name__ == "__main__":
    main()
