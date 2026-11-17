# -*- coding: utf-8 -*-
"""裁剪页面横向条带渲染供目验。"""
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
    pr = page.rect
    for tag, x0f, x1f in (("L", 0.0, 0.16), ("M", 0.16, 0.52), ("R", 0.52, 1.0)):
        clip = pymupdf.Rect(pr.width * x0f, 0, pr.width * x1f, pr.height)
        page.get_pixmap(dpi=150, clip=clip).save(f"D:/yun_duo/tools/_peek_strip_{tag}.png")
    print("saved L/M/R strips")


if __name__ == "__main__":
    main()
