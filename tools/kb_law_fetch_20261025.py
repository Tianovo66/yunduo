# -*- coding: utf-8 -*-
"""法规全文抓取入库（2026-10-25 批·库外法规补下载）。

用途：从官方站点取法规全文，转成与本库其它法规一致的 Markdown 结构
（`# 标题` / `## 第X章` / 行首 `第X条` / 项另起一行）。

只做「抓取 + 结构化」，不做改字：正文一律保持源页原文，仅去 HTML 标签、
合并软换行、按条号断段。取不到正文或条数明显偏少时**不写入**，直接报错。

用法：
    python tools/kb_law_fetch_20261025.py            # 抓取 TASKS 中全部
    python tools/kb_law_fetch_20261025.py 301 302    # 只抓指定编号
"""
import os
import re
import sys
import urllib.request

KB = r"D:\yun_duo\知识库"
DEST = os.path.join(KB, "原始资料", "知识库法律", "民航法规文本版")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36"

# (编号, 分类目录, 题名, URL, 文号, 施行日期, 来源说明, 最少条数)
TASKS = [
    (301, "02-行政法规", "中华人民共和国民用航空安全保卫条例",
     "https://www.gov.cn/gongbao/content/2011/content_1860787.htm",
     "国务院令第201号（1996-07-06 发布）；2010-12-29《国务院关于废止和修改部分行政法规的决定》修正",
     "1996-07-06（2011 修正本）",
     "中国政府网《国务院公报》增刊2011·1", 38),
    (302, "02-行政法规", "民用机场管理条例",
     "https://www.gov.cn/gongbao/content/2019/content_5468943.htm",
     "国务院令第553号（2009-04-13 公布）；2019-03-02《国务院关于修改部分行政法规的决定》修订",
     "2009-07-01（2019 修订本）",
     "中国政府网《国务院公报》增刊2019·1", 75),
]

RE_TAG = re.compile(r"<[^>]+>")
RE_SCRIPT = re.compile(r"<(script|style)[^>]*>.*?</\1>", re.S | re.I)
RE_CHAPTER = re.compile(r"^第[一二三四五六七八九十百]+章")
RE_ARTICLE = re.compile(r"^第[一二三四五六七八九十百千零]+条")
# 项标记：（一）（二）… ；行内出现时另起一行，与库内其它法规排版一致
RE_ITEM = re.compile(r"(?=（[一二三四五六七八九十]{1,3}）)")


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        raw = r.read()
        ctype = r.headers.get("Content-Type", "")
    enc = "utf-8"
    m = re.search(r"charset=([\w-]+)", ctype, re.I)
    if m:
        enc = m.group(1)
    else:
        m2 = re.search(rb'charset=["\']?([\w-]+)', raw[:2000], re.I)
        if m2:
            enc = m2.group(1).decode("ascii", "ignore")
    for e in (enc, "utf-8", "gb18030"):
        try:
            return raw.decode(e, errors="strict")
        except Exception:
            continue
    return raw.decode("utf-8", errors="replace")


def extract_main(html):
    """取正文容器；取不到就退化为 body 全文。"""
    for pat in (r'<div[^>]*class="[^"]*pages_content[^"]*"[^>]*>(.*?)</div>\s*</div>',
                r'<div[^>]*id="UCAP-CONTENT"[^>]*>(.*?)</div>',
                r'<div[^>]*class="[^"]*TRS_Editor[^"]*"[^>]*>(.*?)</div>',
                r'<div[^>]*class="[^"]*article[^"]*"[^>]*>(.*?)</div>'):
        m = re.search(pat, html, re.S | re.I)
        if m and len(RE_TAG.sub("", m.group(1))) > 2000:
            return m.group(1)
    m = re.search(r"<body[^>]*>(.*?)</body>", html, re.S | re.I)
    return m.group(1) if m else html


def html_to_lines(html):
    h = RE_SCRIPT.sub("", html)
    h = re.sub(r"<br\s*/?>", "\n", h, flags=re.I)
    h = re.sub(r"</(p|div|tr|h[1-6]|li)>", "\n\n", h, flags=re.I)
    h = RE_TAG.sub("", h)
    h = (h.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<")
          .replace("&gt;", ">").replace("&quot;", '"').replace("&#39;", "'")
          .replace("&ldquo;", "“").replace("&rdquo;", "”"))
    h = re.sub(r"&#(\d+);", lambda m: chr(int(m.group(1))), h)
    lines = []
    for l in h.split("\n"):
        l = l.replace("\u3000", " ").strip()
        l = re.sub(r"[ \t]{2,}", " ", l)
        lines.append(l)
    return lines


def to_md(lines, min_arts):
    """按章/条重构段落，保持原文出现顺序。返回 (md_body, 条数)。"""
    drop = ("打印", "关闭", "分享", "扫一扫", "责任编辑", "来源：", "网站标识码",
            "版权所有", "京ICP", "【字体", "【打印", "【关闭")
    blocks = []          # 顺序块：(类型, 文本)，类型 = chap / art
    for l in lines:
        if not l:
            continue
        if any(l.startswith(d) for d in drop):
            continue
        if RE_CHAPTER.match(l) and len(l) <= 30:
            # 只压「章名内部」的排版空格，章号与章名之间保留一个空格，不改字
            m2 = re.match(r"^(第[一二三四五六七八九十百]+章)\s*(.*)$", l)
            num, name = m2.group(1), re.sub(r"\s+", "", m2.group(2))
            blocks.append(("chap", f"## {num} {name}" if name else f"## {num}"))
            continue
        if RE_ARTICLE.match(l):
            blocks.append(("art", l))
            continue
        if blocks:
            blocks[-1] = (blocks[-1][0], blocks[-1][1] + l)

    md, n_art = [], 0
    for kind, text in blocks:
        if kind == "chap":
            md += ["", text, ""]
            continue
        text = re.sub(r"^(第[一二三四五六七八九十百千零]+条)\s*", r"\1 ", text)
        # 项另起一行（首项不拆，保持「第X条 …：」在前）
        parts = [p.strip() for p in RE_ITEM.split(text, maxsplit=0) if p.strip()]
        if len(parts) > 1 and "：" in parts[0]:
            first = parts[0]
            hole = first.index("：") + 1
            head, tail = first[:hole], first[hole:].strip()
            md.append(head)
            if tail:
                md.append(tail)
            md += parts[1:]
        else:
            md.append(text)
        md.append("")
        n_art += 1
    return "\n".join(md).strip(), n_art


def main():
    only = set(sys.argv[1:])
    os.makedirs(DEST, exist_ok=True)
    for no, cat, title, url, wh, sx, src, min_arts in TASKS:
        if only and str(no) not in only:
            continue
        print(f"\n=== {no} {title}")
        try:
            html = fetch(url)
        except Exception as e:
            print("  [失败] 抓取异常:", e)
            continue
        body, n = to_md(html_to_lines(extract_main(html)), min_arts)
        if n < min_arts:
            print(f"  [拒绝写入] 仅解析出 {n} 条（阈值 {min_arts}），疑似正文抽取失败")
            continue
        md = (f"# {title}\n\n"
              f"> 原文文件：无（2026-10-25 补下载，原库缺此文件）\n"
              f"> 文号：{wh}\n"
              f"> 施行日期：{sx}\n"
              f"> 正文取自：{src} {url}\n"
              f"> 核对日期：2026-10-25\n\n---\n\n{body}\n")
        out = os.path.join(DEST, cat, f"{no}-{title}.md")
        open(out, "w", encoding="utf-8", newline="\n").write(md)
        print(f"  [已写入] {cat}/{no}-{title}.md | {n} 条 | {len(md)} 字符")


if __name__ == "__main__":
    main()
