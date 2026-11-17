# -*- coding: utf-8 -*-
"""渲染 GLS-001 第1页为缩略图供目验。"""
import pymupdf

doc = pymupdf.open("D:/yun_duo/知识库/原始资料/飞行原理/飞行原理 专业词汇对照表N.pdf")
pix = doc[0].get_pixmap(dpi=100)
pix.save("D:/yun_duo/tools/_peek_gls_p1.png")
print("saved", pix.width, pix.height)
