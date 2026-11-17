# -*- coding: utf-8 -*-
"""渲染指定来源页为 150dpi PNG 供目验。"""
import json
import os
import sys

import pymupdf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ocr_lib as L  # noqa: E402

ID_TABLE = os.path.join(L.KB_ROOT, "00_管理_仅本地", "_机器数据_来源ID表.json")


def main():
    sid, pno, out = sys.argv[1], int(sys.argv[2]), sys.argv[3]
    with open(ID_TABLE, encoding="utf-8") as f:
        src = next(s for s in json.load(f)["sources"] if s["id"] == sid)
    rel = src["rel"] if isinstance(src["rel"], str) else src["rel"][0]
    doc = pymupdf.open(os.path.join(L.SRC_ROOT, rel))
    doc[pno - 1].get_pixmap(dpi=150).save(out)
    print("saved", out)


if __name__ == "__main__":
    main()
