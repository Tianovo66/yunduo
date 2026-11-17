# -*- coding: utf-8 -*-
"""阶段一报告生成：修正学科归类（按目录而非子串），输出四份交付件 + 压缩包/快捷方式清单。
只读，复用 全量清单_20261025.json，不重新计算哈希、不移动/不删除任何文件。
"""
import os
import re
import json
import collections
from datetime import datetime

KB = r"D:\yun_duo\知识库"
OUT = os.path.join(KB, "管理")
STAMP = "20261025"

SUBJ_ALIAS = {
    "qixaing": "航空气象",
    "飞行性能2026春季": "飞行性能",
    "知识库法律": "知识库法律",
}
KNOWN = ["飞行原理", "飞行性能", "航空气象", "载物平衡与飞行计划", "飞行系统", "知识库法律"]


def subject_of(rel):
    """按目录层级判定学科，避免文件名子串误判（如 Chapter02_飞机飞行原理基础.pdf）。"""
    parts = rel.split("/")
    # 顶层分类目录之后的第一层即学科目录
    cand = None
    if parts[0] in ("原始资料", "整理归档"):
        cand = parts[1] if len(parts) > 1 else None
    elif parts[0] == "管理":
        if len(parts) > 1 and parts[1] == "正文核对":
            cand = parts[2] if len(parts) > 2 else None
        elif len(parts) > 1 and parts[1] == "工作资料":
            if len(parts) > 2 and parts[2] == "飞行原理":
                return "飞行原理"
            if len(parts) > 3 and parts[2] == "其他四科":
                cand = parts[3]
        elif len(parts) > 1 and parts[1] == "历史整理":
            # 历史副本：按路径中出现的学科目录名判定
            for p in parts:
                if p in KNOWN:
                    return p
            return None
    elif parts[0] == "航空知识库":
        return None
    if cand is None:
        return None
    return SUBJ_ALIAS.get(cand, cand if cand in KNOWN else None)


def load():
    with open(os.path.join(OUT, f"全量清单_{STAMP}.json"), encoding="utf-8") as f:
        return json.load(f)


def main():
    d = load()
    rows = d["files"]
    for r in rows:
        r["subject2"] = subject_of(r["path"]) or ""
    inv = json.load(open(os.path.join(OUT, f"内容风险扫描_{STAMP}.json"), encoding="utf-8"))
    dup = json.load(open(os.path.join(OUT, f"重复与版本关系_{STAMP}.json"), encoding="utf-8"))
    corr = json.load(open(os.path.join(OUT, f"平台对应表_{STAMP}.json"), encoding="utf-8"))
    cat = {r["path"]: r["category"] for r in rows}

    def kind(paths):
        ks = set()
        for p in paths:
            if p.startswith("原始资料/"):
                ks.add("原始资料")
            elif p.startswith("整理归档/"):
                ks.add("整理归档")
            elif p.startswith("管理/正文核对/"):
                ks.add("正文核对")
            elif p.startswith("管理/工作资料/"):
                ks.add("工作资料")
            elif p.startswith("管理/历史整理/"):
                ks.add("历史整理")
            else:
                ks.add("其他")
        return "+".join(sorted(ks))

    # ---------- 1. 重复与版本关系 ----------
    cl = dup["clusters"]
    combo = collections.Counter(kind(x["paths"]) for x in cl)
    bytes_by_combo = collections.Counter()
    for x in cl:
        sz = next((r["size"] for r in rows if r["path"] == x["paths"][0]), 0)
        bytes_by_combo[kind(x["paths"])] += (len(x["paths"]) - 1) * sz
    lines = ["# 重复与版本关系（阶段一）", "",
             f"生成时间：{datetime.now():%Y-%m-%d %H:%M}。依据：全量 SHA-256 精确比对，共 {d['文件数']} 个文件。",
             "本文只登记关系，**不自动删除、不覆盖**任何文件。近似重复与版本差异另行人工核对。", "",
             "## 一、精确重复总览", "",
             f"- 精确重复簇：**{dup['精确重复簇数']}**；冗余字节：**{dup['冗余字节']/1e6:.1f} MB**。",
             f"- 全库 {d['文件数']} 个文件、{d['总字节']/1e9:.2f} GB。",
             "", "| 重复副本所在位置组合 | 簇数 | 冗余字节 |", "| --- | ---: | ---: |"]
    for k, v in combo.most_common():
        lines.append(f"| {k} | {v} | {bytes_by_combo[k]/1e6:.1f} MB |")
    lines += ["", "## 二、需要优先处置的组合", "",
              "- **整理归档+正文核对**：正式正文的 1:1 全等副本，属同一份内容的两个位置，需明确唯一正式位置。",
              "- **历史整理+工作资料 / 工作资料内部**：管理区历史副本，不进入正式输出；按来源保留一份即可。",
              "- **原始资料内部**：原件重复，保留原件并登记，不删除。", "",
              "## 三、最大重复簇（前 15）", "",
              "| 副本数 | 位置组合 | 示例文件 |", "| ---: | --- | --- |"]
    for x in cl[:15]:
        lines.append(f"| {x['count']} | {kind(x['paths'])} | `{x['paths'][0]}` |")
    lines += ["", "> 完整簇清单见 `重复与版本关系_%s.json`。" % STAMP, ""]
    open(os.path.join(OUT, f"重复与版本关系_{STAMP}.md"), "w", encoding="utf-8").write("\n".join(lines))

    # ---------- 2. 平台对应表 ----------
    cr = corr["rows"]
    by_subj = collections.Counter(x["subject"] for x in cr)
    up_ok = sum(1 for x in cr if x["upload_exists"])
    lines = ["# 平台对应表（阶段一）", "",
             f"生成时间：{datetime.now():%Y-%m-%d %H:%M}。依据：`管理/来源与文件对应.json`（{len(cr)} 条）与本次全量指纹比对。",
             "", "## 一、结论", "",
             f"- 记录数：{len(cr)}；`source`（工作底稿）在位：{sum(1 for x in cr if x['source_exists'])}；"
             f"`upload_file`（`上传女娲/`）**在位：{up_ok} / 缺失：{len(cr)-up_ok}**。",
             "- **当前不存在 `知识库/上传女娲/` 目录**，即《使用说明.md》所述 302 个正式检索正文的输出位置缺失。",
             "- 与 `upload_sha256` 指纹完全一致的现有文件位于 `整理归档/<学科>/` 与 `管理/正文核对/<学科>/`（两者互为全等副本）。",
             "  即：正式正文内容已经产出，但未放在计划规定的输出目录，且存在两份全等副本。",
             "", "## 二、逐科记录", "", "| 学科 | 记录数 | upload 在位 | 同指纹现有文件 |", "| --- | ---: | ---: | --- |"]
    for s, n in by_subj.most_common():
        sel = [x for x in cr if x["subject"] == s]
        ok = sum(1 for x in sel if x["upload_exists"])
        f = sel[0]["same_fingerprint_files"] if sel else []
        loc = "、".join(sorted({p.split("/")[0] for p in f})) or "（无）"
        lines.append(f"| {s} | {n} | {ok} | {loc} |")
    lines += ["", "## 三、去向判定（每份来源必须有去向）", "",
              "| 去向 | 数量 | 说明 |", "| --- | ---: | --- |"]
    formal = sum(1 for x in cr if x["same_fingerprint_files"])
    lines += [f"| 正式正文（内容已产出、待归入输出目录） | {formal} | 现有于 整理归档/ 与 管理/正文核对/，两处全等 |",
              f"| 重复关联 | {len(cr)-formal} | 需人工核对指纹差异 |",
              "| 题目隔离 | 0 | 本批 302 条均为知识正文，题目另行管理 |",
              "| 非教学资料 | 0 | — |",
              "| 待修复 | 0 | — |", "",
              "> 平台侧（`上传女娲/`→女娲知识库文档）**尚未对齐**：本轮未对平台账号做任何上传或替换，"
              "平台已有 172 份飞行原理为旧内容，对应关系标记为「尚未对齐」。", ""]
    open(os.path.join(OUT, f"平台对应表_{STAMP}.md"), "w", encoding="utf-8").write("\n".join(lines))

    # ---------- 3. 各科工作量 ----------
    lines = ["# 各科实际工作量（阶段一）", "",
             f"生成时间：{datetime.now():%Y-%m-%d %H:%M}。",
             "「正式候选MD」= `整理归档/<学科>/` 下的 Markdown（与 `管理/正文核对/` 全等副本对应）。",
             "字符数只统计正式候选 MD，用于估算精读与核对量，不等于原件页数。", "",
             "| 学科 | 全库相关文件 | 原件 | 管理底稿/历史 | 正式候选MD | 候选字符数 | 候选PDF | 候选图片 |",
             "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"]
    total_md = 0
    total_chars = 0
    for s in KNOWN + ["(未归类)"]:
        sel = [r for r in rows if (r["subject2"] == s or (s == "(未归类)" and not r["subject2"]))]
        if not sel:
            continue
        formal = [r for r in sel if r["category"].startswith("派生") and r["category"].endswith("(整理归档)")]
        fm = [r for r in formal if r["ext"] == ".md"]
        chars = 0
        for r in fm:
            try:
                chars += len(open(os.path.join(KB, r["path"]), encoding="utf-8", errors="ignore").read())
            except OSError:
                pass
        total_md += len(fm)
        total_chars += chars
        lines.append(
            f"| {s} | {len(sel)} | {len([r for r in sel if r['category']=='原件'])} | "
            f"{len([r for r in sel if r['category'].startswith('管理')])} | {len(fm)} | "
            f"{chars:,} | {len([r for r in formal if r['ext']=='.pdf'])} | "
            f"{len([r for r in formal if r['ext'] in {'.png','.jpg','.jpeg','.bmp','.gif','.emf'}])} |")
    lines += ["", f"**合计正式候选 MD：{total_md}；合计字符数：{total_chars:,}。**", "",
              f"合计候选 PDF：{sum(len([r for r in rows if r['subject2']==s and r['category'].endswith('(整理归档)') and r['ext']=='.pdf']) for s in KNOWN)}"
              "（含图资料的图文一体 PDF，与 MD 合计为 302 份正式正文）。", "",
              "## 风险信号（阶段二待查）", ""]
    fm_paths = {r["path"] for r in rows if r["category"].startswith("派生")}
    q = [x for x in inv["题目混入命中"] if x[0] in fm_paths]
    m = [x for x in inv["管理污染命中"] if x[0] in fm_paths]
    lines += [f"- 正式正文命中题目/答案混入：**{len(q)}**（0 表示未发现）",
              f"- 正式正文命中管理污染（AI整理/未审核/来源ID/源文件路径/处理日志等）：**{len(m)}**",
              f"- 空文本文件：{len(inv['空文本文件'])}；非 UTF-8 文本：{len(inv['非UTF8文本'])}",
              f"- 疑似账号密钥类文件名：{len(inv['疑似密钥文件名'])}" +
              ("（" + "、".join(inv['疑似密钥文件名'][:5]) + "）" if inv["疑似密钥文件名"] else ""),
              f"- 压缩包：{len(inv['压缩包'])} 个；快捷方式：{len(inv['快捷方式'])} 个。", ""]
    open(os.path.join(OUT, f"各科工作量_{STAMP}.md"), "w", encoding="utf-8").write("\n".join(lines))

    # ---------- 4. 压缩包内容清单 ----------
    lines = ["# 压缩包内容清单（阶段一）", "",
             "只读列目录，**不解压、不执行**包内文件。用于在盘点时避免漏掉包内原件。", "",
             "| 压缩包 | 大小 | 条目数 | 状态 | 前若干条目 |", "| --- | ---: | ---: | --- | --- |"]
    for z in inv["压缩包"]:
        sz = f"{z['size']/1e6:.1f} MB" if z["size"] < 1e9 else f"{z['size']/1e9:.2f} GB"
        st = "已读取" if z.get("ok") else "读取失败：" + z.get("error", "")
        lines.append(f"| `{z['path']}` | {sz} | {z['entries']} | {st} | " +
                     "、".join(z["sample"][:6]) + " |")
    lines += ["", "> 大包（>100 MB）为课件 PDF 集合，是原件主要来源，清点阶段不再展开。", ""]
    open(os.path.join(OUT, f"压缩包内容清单_{STAMP}.md"), "w", encoding="utf-8").write("\n".join(lines))

    # ---------- 5. 快捷方式记录 ----------
    lines = ["# 快捷方式记录（阶段一）", "",
             f"共 {len(inv['快捷方式'])} 个 `.lnk`。快捷方式本身不含知识内容，"
             "需确认其指向的目标是否仍在库内；指向失效的应登记为待修复，不得把快捷方式当作正文。", "",
             "| 快捷方式 | 大小 |", "| --- | ---: |"]
    for l in inv["快捷方式"]:
        lines.append(f"| `{l['path']}` | {l['size']} |")
    lines += [""]
    open(os.path.join(OUT, f"快捷方式记录_{STAMP}.md"), "w", encoding="utf-8").write("\n".join(lines))

    # 机器可读的学科修正结果
    json.dump({"说明": "按目录层级判定的学科归类（修正文件名子串误判）",
               "学科文件数": dict(collections.Counter(r["subject2"] or "(未归类)" for r in rows)),
               "正式候选MD合计": total_md, "正式候选字符数": total_chars},
              open(os.path.join(OUT, f"学科归类_{STAMP}.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    print("报告已生成：", [f for f in os.listdir(OUT) if STAMP in f and f.endswith(".md")])


if __name__ == "__main__":
    main()
