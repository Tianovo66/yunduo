# -*- coding: utf-8 -*-
"""法规文本清洗（2026-10-25 批）：HTML 实体/标签残留清理。

范围严格限定：仅 028/043/061/088 四份（阶段二法规专项扫描报出的 HTML 残留项）。
改动前已备份到 知识库/管理/清洗备份_20261025/。

清洗口径（可追溯，不改动任何正文文字）：
  · 连续 &nbsp;  → 单个半角空格（原为表单填空占位，行宽无文本语义）
  · 表格行内 <br> → 单个空格（Markdown 表格单元格内换行会破坏表格结构）
  · 表格行外 <br> → 换行符（保留原断行语义）
  · &amp; &lt; &gt; &quot; &apos; → 对应字符；&#NNN; → 对应字符
  · 清理后压缩重复空格，去掉行尾空格
不做：改字、改标点、重排段落、删除任何行。
"""
import glob
import os
import re

KB = r"D:\yun_duo\知识库"
# 2026-10-25 第二批：法规正文已并入 整理归档/民航法规/，此处随之改路径。
TXT = os.environ.get("KB_LAW_TXT") or os.path.join(KB, "整理归档", "民航法规")
# 第一批（028/043/061/088）已在原路径清洗过；第二批为扫描新发现的 <br> 残留。
TARGETS = ["028", "043", "061", "088", "067", "068", "121", "057"]

RE_NBSP_RUN = re.compile(r"(?:&nbsp;)+")
RE_BR = re.compile(r"<br\s*/?>", re.I)
RE_OTHER_TAG = re.compile(r"</?(?:p|span|div|o:p|font|b|i|u|strong|em)\b[^>]*>", re.I)
RE_ENTITY = re.compile(r"&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);")


def ent(m):
    k = m.group(1)
    if k.startswith("#x") or k.startswith("#X"):
        return chr(int(k[2:], 16))
    if k.startswith("#"):
        return chr(int(k[1:]))
    return {"amp": "&", "lt": "<", "gt": ">", "quot": '"', "apos": "'"}[k]


def clean_text(text):
    counts = {"nbsp": len(RE_NBSP_RUN.findall(text)), "br": len(RE_BR.findall(text)),
              "tag": len(RE_OTHER_TAG.findall(text)), "entity": len(RE_ENTITY.findall(text))}
    out = []
    for line in text.split("\n"):
        in_table = line.lstrip().startswith("|")
        line = RE_NBSP_RUN.sub(" ", line)
        line = RE_BR.sub(" " if in_table else "\n", line)
        line = RE_OTHER_TAG.sub("", line)
        line = RE_ENTITY.sub(ent, line)
        line = re.sub(r"[ \t]{2,}", " ", line).rstrip()
        out.append(line)
    return "\n".join(out), counts


def main():
    total = 0
    for key in TARGETS:
        cand = glob.glob(os.path.join(TXT, "*", f"{key}-*.md"))
        if not cand:
            print(f"[跳过] {key} 未找到")
            continue
        p = cand[0]
        raw = open(p, encoding="utf-8").read()
        new, cnt = clean_text(raw)
        if new == raw:
            print(f"[无变化] {os.path.basename(p)}")
            continue
        open(p, "w", encoding="utf-8", newline="\n").write(new)
        total += 1
        print(f"[已清洗] {os.path.basename(p)} | nbsp×{cnt['nbsp']} br×{cnt['br']} "
              f"tag×{cnt['tag']} entity×{cnt['entity']} | {len(raw)}→{len(new)} 字符")
    print(f"\n完成：{total} 份被修改（备份在 管理/清洗备份_20261025/）")


if __name__ == "__main__":
    main()
