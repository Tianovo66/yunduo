# -*- coding: utf-8 -*-
"""阶段二：全库质量扫描（只读）。

按《知识库统一Markdown与质量清洗计划_20261025.md》阶段二表格，
对候选知识正文做机器扫描，定位问题并分级：阻断项 / 重要项 / 排版项。

原则：
- 只读。不移动、不修改、不删除任何文件。
- 机器扫描用于定位问题，不以规则命中或未命中直接证明专业正确。
- 所有阈值在报告中显式声明，可复核。
"""
import json
import os
import re
import collections
from datetime import datetime

KB = r"D:\yun_duo\知识库"
OUT_DIR = os.path.join(KB, "管理")

# ---------------------------------------------------------------- 阈值（显式声明）
TH = {
    "rare_cjk_ratio_block": 0.020,   # 罕见字（GBK 不可编码）占 CJK 比 >=2% -> 阻断
    "rare_cjk_ratio_major": 0.005,   # >=0.5% -> 重要
    "cjk_space_ratio_block": 0.25,   # 中文间异常空格密度 >=25% -> 阻断
    "cjk_space_ratio_major": 0.08,   # >=8% -> 重要
    "short_line_ratio_major": 0.35,  # 极短行(<10字)占比 >=35% -> 重要（跨栏串行/碎片）
    "min_cjk_for_text_check": 50,    # 正文 CJK 少于此值不做文字类统计
    "bracket_block": 3,              # 含数字/单位的括号不配对行 >=3 -> 阻断
}

# ---------------------------------------------------------------- 正则
RE_FFFD = re.compile("\ufffd")
RE_PRIVATE = re.compile(r"[\ue000-\uf8ff]")
RE_CJK = re.compile(r"[\u4e00-\u9fff]")
RE_CJK_SPACE = re.compile(r"[\u4e00-\u9fff]\s[\u4e00-\u9fff]")
RE_CTRL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")

# 页眉页脚用「同一短行重复 >=3 次」判定；仅按行首数字前缀判定会把小节编号（1.大气乱流）误报为页眉。
RE_PAGENUM_DECO = re.compile(r"^[\s·．.\-—]*\d{1,4}[\s·．.\-—]*$")
RE_PAGENUM_STRICT = re.compile(r"^\s*\d{1,4}\s*$")

RE_EQ = re.compile(r"[=＝≈∝]")
RE_NUM_SP = re.compile(r"(?<=\d)\s+(?=\d)")            # 数字被空格断开（上下标/多位数字断裂）
RE_SUPER = re.compile(r"\d\s+\d\s+\d")                  # 连续断裂数字
RE_SQRT = re.compile(r"[√∛]")
RE_FRAC = re.compile(r"\d\s*/\s*\d")
RE_VARDEF = re.compile(r"式中|其中|式中:|其中:|where|Where|WHERE|为")
RE_LATIN_VAR = re.compile(r"(?<![A-Za-z])[A-Za-z]{1,3}(?![A-Za-z])")

# 强单位词表：不含裸 N/m/s/h/L/in，避免英文正文（如 "in the"、"effect of"）被误判为单位。
# 代价：单独出现的 N、m、s 不作为单位信号，报告中显式声明。
RE_UNIT = re.compile(
    r"(?<![A-Za-z])(kg|kN|lb|lbs|cm|mm|ft|kt|kts|km|gal|inch|knot|knots)"
    r"(?![A-Za-z])|(公斤|千克|磅|英寸|英尺|海里|千米|千米/小时|米/秒|米)"
)
RE_UNIT_BROKEN = re.compile(r"\b([kKcClL])\s+([gmtsN])\b")              # "k g" "c m"
RE_UNIT_SP = re.compile(r"(?<=\d)\s+(?=kg|kN|lb|lbs|cm|mm|ft|kt|gal|公斤|磅|英寸|英尺|千米)")
RE_UNIT_CONFUSE = re.compile(r"(?<![A-Za-z])(k|K)(?![A-Za-z0-9])")       # 孤立 k（疑似 kg 残缺）
RE_DOT_FULLWIDTH = re.compile(r"\d\s*．\s*\d")                       # 全角句号作小数点，多为误识
RE_DOT_MID = re.compile(r"\d\s*·\s*\d")                              # 中圆点，既可能是小数点也可能是章节号
RE_SECTION_HEAD = re.compile(r"^\s*\d{1,2}\s*[·．.]\s*\d{0,2}\s*(?:[\u4e00-\u9fff]|$)")  # 行首章节号，需排除
RE_X_MUL = re.compile(r"\d\s*[xX×]\s*\d")

RE_TABLE_ROW = re.compile(r"^\s*\|.*\|\s*$")
RE_TABLE_SEP = re.compile(r"^\s*\|?[\s:|-]+\|[\s:|-]*$")
RE_UNIT_IN_HEAD = re.compile(r"kg|kN|lb|cm|mm|ft|kt|gal|公斤|磅|英寸|英尺|千米|%|/")

# 图表引用分强弱：具体图号/明确指图为强信号；"图表"泛称为弱信号，不作阻断依据。
RE_FIG_STRONG = re.compile(r"如图|见图|下图|上图|如图所示|查图|配载包线图|包线图|"
                           r"图\s*\d|图\s*[一二三四五六七八九十]{1,3}|图\s*[A-Z]\s*[-–—]?\s*\d")
RE_FIG_WEAK = re.compile(r"图表|图示|图例")
RE_IMG_MD = re.compile(r"!\[[^\]]*\]\([^)]+\)")
RE_IMG_HTML = re.compile(r"<img[^>]+>", re.I)
RE_IMG_SRC = re.compile(r"!\[[^\]]*\]\(([^)]+)\)")

RE_Q_MIX_OPTION = re.compile(r"(?:^|\s)[ABCD][\.．、）\)]\s*\S")
RE_Q_MIX_ANSWER = re.compile(r"标准答案|参考答案|正确答案|评分要点|评分量规|答案解析|【答案】|答案[:：]")

RE_COND = re.compile(r"适用条件|适用前提|假定|假设|前提条件|基准面|符号约定|有效日期|版本")

RE_LAW_ART = re.compile(r"第\s*([一二三四五六七八九十百千\d]+)\s*条")


def read_text(path):
    try:
        with open(path, "rb") as f:
            raw = f.read()
    except OSError:
        return None
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return None


def rare_cjk_ratio(text):
    """罕见字率：CJK 中不属于 GB2312 常用字集的字符占比。

    判据说明：GBK 覆盖过宽（含大量罕用字），无法区分 OCR 误识产生的乱码字；
    GB2312（6763 常用字）之外的字符在规范教材/法规正文中极少出现，
    占比升高是 OCR 误识的强信号（实测：严重损坏页 2.7%–3.6%，干净文档 0.00%）。
    """
    cjk = RE_CJK.findall(text)
    if not cjk:
        return 0.0, 0, 0
    rare = 0
    for ch in set(cjk):
        try:
            ch.encode("gb2312")
        except UnicodeEncodeError:
            rare += cjk.count(ch)
    return rare / len(cjk), rare, len(cjk)


def bracket_bad(lines):
    """括号不配对且含数字/单位的行（计划点名问题：'力臂 (cm' 右括号缺失）。

    分档：行内含单位词 -> 阻断候选（数值/条件失真）；
          仅含数字 -> 排版项候选（多为括号跨行，需人工确认，不作阻断依据）。
    """
    block, minor = [], []
    for l in lines:
        if "(" not in l and "（" not in l:
            continue
        if l.count("(") == l.count(")") and l.count("（") == l.count("）"):
            continue
        if not re.search(r"\d", l):
            continue
        (block if RE_UNIT.search(l) else minor).append(l.strip()[:70])
    return block, minor


def scan_file(path, subject, group):
    """返回 findings 列表：每条 (级别, 类别, 说明, 证据)"""
    text = read_text(path)
    if text is None:
        return [("阻断项", "编码", "非 UTF-8 或不可读取", "")]
    rel = os.path.relpath(path, KB).replace("\\", "/")
    findings = []
    lines = text.splitlines()

    # ---- 编码/乱码
    n_fffd = len(RE_FFFD.findall(text))
    n_priv = len(RE_PRIVATE.findall(text))
    n_ctrl = len(RE_CTRL.findall(text))
    if n_fffd or n_priv:
        findings.append(("阻断项", "文字·乱码",
                         f"含替换字符 U+FFFD {n_fffd} 处、私用区字符 {n_priv} 处", ""))
    if n_ctrl:
        findings.append(("排版项", "文字·控制符", f"含不可见控制字符 {n_ctrl} 处", ""))

    cjk_n = len(RE_CJK.findall(text))
    if cjk_n >= TH["min_cjk_for_text_check"]:
        rr, rare_n, _ = rare_cjk_ratio(text)
        lvl = "阻断项" if rr >= TH["rare_cjk_ratio_block"] else (
            "重要项" if rr >= TH["rare_cjk_ratio_major"] else None)
        if lvl:
            findings.append((lvl, "文字·OCR错字",
                             f"罕见字率 {rr:.2%}（{rare_n}/{cjk_n}），疑似 OCR 误识", ""))

        sp = len(RE_CJK_SPACE.findall(text))
        sr = sp / cjk_n
        lvl = "阻断项" if sr >= TH["cjk_space_ratio_block"] else (
            "重要项" if sr >= TH["cjk_space_ratio_major"] else None)
        if lvl:
            findings.append((lvl, "文字·断词",
                             f"中文字符间异常空格密度 {sr:.2%}（{sp} 处）", ""))

    # ---- 页眉页脚：同一短行重复 >=3 次（含 >=2 个汉字），或纯数字页码行重复
    norm = [re.sub(r"\s+", "", l) for l in lines]
    # 要求重复 >=4 次且 >=3 个汉字，避免把“定义”这类小节标题计入页眉
    rep = [(n, c) for n, c in collections.Counter(
        n for n in norm if 3 <= len(n) <= 30 and len(RE_CJK.findall(n)) >= 3).items() if c >= 4]
    if rep:
        rep.sort(key=lambda x: -x[1])
        findings.append(("重要项", "文字·页眉页脚混入",
                         f"{len(rep)} 种短行重复出现（最高 {rep[0][1]} 次），疑似页眉/页脚混入正文",
                         rep[0][0][:30]))
    pageline = sum(1 for l in lines if RE_PAGENUM_STRICT.match(l or ""))
    if pageline >= 3:
        findings.append(("排版项", "文字·页码残留", f"{pageline} 行为纯数字页码行", ""))

    body = [l for l in lines if l.strip()]
    if len(body) >= 20:
        short = sum(1 for l in body if len(RE_CJK.findall(l)) < 10 and len(l.strip()) < 20)
        if short / len(body) >= TH["short_line_ratio_major"]:
            findings.append(("重要项", "文字·碎片/跨栏串行",
                             f"短片段行占比 {short/len(body):.0%}（{short}/{len(body)}）", ""))

    # ---- 公式
    eq_lines = [l for l in lines if RE_EQ.search(l)]
    for l in eq_lines:
        if RE_FFFD.search(l) or len(RE_PRIVATE.findall(l)):
            findings.append(("阻断项", "公式·数值失真", "公式行含乱码字符", l.strip()[:80]))
            break
    broken_num = sum(len(RE_NUM_SP.findall(l)) for l in eq_lines)
    if broken_num:
        findings.append(("重要项", "公式·上下标/数字断裂",
                         f"公式行内数字被空格断开 {broken_num} 处", ""))
    if eq_lines and not RE_VARDEF.search(text):
        findings.append(("重要项", "公式·变量未定义",
                         "文档含公式但未见“式中/其中”变量说明", ""))
    if RE_SQRT.search(text) or RE_FRAC.search(text):
        pass  # 根号/分式为可读性提示，仅记录不告警

    # ---- 单位
    ub = RE_UNIT_BROKEN.findall(text)
    if ub:
        findings.append(("阻断项" if len(ub) >= 5 else "重要项", "单位·断裂",
                         f"单位被拆开书写 {len(ub)} 处", ",".join(a + " " + b for a, b in ub[:6])))
    usp = RE_UNIT_SP.findall(text)
    if usp:
        findings.append(("重要项", "单位·空格", f"数字与单位间存在空格 {len(usp)} 处", ""))
    # 小数点：剔除行首章节号（如“4 · 1 基本计算步骤”）后再统计
    def dot_hits(rx):
        out = []
        for l in lines:
            if RE_SECTION_HEAD.match(l):
                continue
            out += rx.findall(l)
        return out
    dm_full = dot_hits(RE_DOT_FULLWIDTH)
    dm_mid = dot_hits(RE_DOT_MID)
    if len(dm_full) >= 3:
        findings.append(("重要项", "单位·小数点误识(．)",
                         f"数字间出现全角句号“．”{len(dm_full)} 处，疑似小数点被误识",
                         ",".join(dm_full[:6])))
    if len(dm_mid) >= 3:
        findings.append(("排版项", "文字·中圆点歧义(·)",
                         f"数字间出现“·”{len(dm_mid)} 处，既可能是小数点也可能是章节号，需人工确认",
                         ",".join(dm_mid[:6])))
    iso_k = RE_UNIT_CONFUSE.findall(text)
    if len(iso_k) >= 5:
        findings.append(("重要项", "单位·疑似残缺",
                         f"孤立“k”出现 {len(iso_k)} 次，疑似 kg/kN 残缺", ""))
    bb, bb_minor = bracket_bad(lines)
    if bb:
        findings.append(("阻断项", "文字·括号不配对(含单位)",
                         f"{len(bb)} 行括号不配对且含单位与数字（如“力臂 (cm”）",
                         " | ".join(bb[:3])))
    if bb_minor:
        findings.append(("排版项", "文字·括号跨行/残缺",
                         f"{len(bb_minor)} 行括号不配对且含数字（不含单位，多为括号跨行）",
                         " | ".join(bb_minor[:2])))

    # ---- 表格（排除代码块围栏内的伪表格行）
    in_fence = False
    trows = []
    for i, l in enumerate(lines):
        if l.lstrip().startswith("```") or l.lstrip().startswith("~~~"):
            in_fence = not in_fence
            continue
        if not in_fence and RE_TABLE_ROW.match(l):
            trows.append(i)
    if trows:
        widths = collections.Counter()
        for i in trows:
            l = lines[i].strip()
            if RE_TABLE_SEP.match(l) and set(l) <= set("|-: "):
                continue
            widths[l.count("|")] += 1
        if len(widths) > 1:
            top = widths.most_common()
            findings.append(("阻断项", "表格·列错位",
                             "表格各行管道数不一致：" + "、".join(f"{w}列×{c}" for w, c in top[:5]),
                             ""))
        # 表头单位
        head_i = trows[0]
        if not RE_UNIT_IN_HEAD.search(lines[head_i]):
            findings.append(("排版项", "表格·表头无单位", "表格首行未见单位说明", lines[head_i].strip()[:60]))

    # ---- 图文
    fig_strong = RE_FIG_STRONG.findall(text)
    fig_weak = RE_FIG_WEAK.findall(text)
    n_img = len(RE_IMG_MD.findall(text)) + len(RE_IMG_HTML.findall(text))
    if fig_strong and n_img == 0:
        findings.append(("阻断项", "图文·必要图表缺失",
                         f"正文明确引用图号/图件 {len(fig_strong)} 处但文件内无图片引用",
                         ",".join(sorted(set(fig_strong))[:8])))
    elif fig_weak and n_img == 0:
        findings.append(("重要项", "图文·图表泛称无图",
                         f"正文出现“{''.join(sorted(set(fig_weak))[:3])}”等泛称 {len(fig_weak)} 处且无图片引用，"
                         f"需人工确认是否确需配图", ""))
    broken_links = []
    for m in RE_IMG_SRC.findall(text):
        if m.startswith(("http://", "https://", "data:")):
            continue
        cand = os.path.normpath(os.path.join(os.path.dirname(path), m.split()[0]))
        if not os.path.exists(cand):
            broken_links.append(m)
    if broken_links:
        findings.append(("阻断项", "图文·图片断链",
                         f"{len(broken_links)} 个图片链接指向的文件不存在",
                         ",".join(broken_links[:4])))

    # ---- 题目混入
    opt_hits = len(RE_Q_MIX_OPTION.findall(text))
    ans_hits = RE_Q_MIX_ANSWER.findall(text)
    if ans_hits:
        findings.append(("阻断项", "题目混入·答案",
                         f"出现答案/评分字样 {len(ans_hits)} 处", ",".join(sorted(set(ans_hits))[:5])))
    if opt_hits >= 6 and cjk_n < 3000:
        findings.append(("重要项", "题目混入·选项",
                         f"疑似选择题选项行 {opt_hits} 处", ""))

    # ---- 语义条件
    if eq_lines and not RE_COND.search(text):
        findings.append(("重要项", "语义条件·缺失",
                         "含公式但未见适用条件/基准面/符号约定说明", ""))

    # ---- 法规（仅法规组）
    if group == "法规":
        arts = []
        for l in lines:
            for m in RE_LAW_ART.finditer(l):
                arts.append(m.group(1))
        dup = [a for a, c in collections.Counter(arts).items() if c > 1]
        if dup:
            findings.append(("重要项", "法规·条款编号",
                             f"条款号重复出现 {len(dup)} 个", ",".join(dup[:6])))

    return findings


def main():
    groups = [
        ("正式候选", "整理归档", ["飞行原理", "飞行性能", "航空气象", "载物平衡与飞行计划", "飞行系统"]),
        ("法规", "原始资料/知识库法律", None),
    ]
    results = []
    for group, base, subs in groups:
        root = os.path.join(KB, base.replace("/", os.sep))
        if not os.path.isdir(root):
            continue
        for dirpath, _dn, fns in os.walk(root):
            for fn in fns:
                if not fn.lower().endswith(".md"):
                    continue
                fp = os.path.join(dirpath, fn)
                rel = os.path.relpath(fp, KB).replace("\\", "/")
                subject = rel.split("/")[1] if len(rel.split("/")) > 1 else base
                findings = scan_file(fp, subject, group)
                results.append({
                    "path": rel,
                    "group": group,
                    "subject": subject,
                    "size": os.path.getsize(fp),
                    "findings": findings,
                })

    # 统计
    by_level = collections.Counter()
    by_cat = collections.Counter()
    for r in results:
        for lv, cat, _msg, _ev in r["findings"]:
            by_level[lv] += 1
            by_cat[(lv, cat)] += 1
    files_with = collections.Counter()
    for r in results:
        for lv, _c, _m, _e in r["findings"]:
            files_with[(r["group"], r["subject"], lv)] += 1

    out = {
        "扫描时间": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "阈值": TH,
        "扫描文件数": len(results),
        "问题命中总数": sum(by_level.values()),
        "级别分布": dict(by_level),
        "明细": results,
    }
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(OUT_DIR, "质量扫描明细_20261025.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)

    print(f"扫描 {len(results)} 份；命中 {sum(by_level.values())} 条")
    print("级别分布:", dict(by_level))
    print()
    print("=== 类别 × 级别 ===")
    for (lv, cat), n in sorted(by_cat.items(), key=lambda x: (-x[1])):
        print(f"  [{lv}] {cat:22s} {n}")
    print()
    print("=== 各组/学科 阻断项文件数 ===")
    for (g, s, lv), n in sorted(files_with.items()):
        if lv == "阻断项":
            print(f"  {g:8s} {s:22s} {n}")


if __name__ == "__main__":
    main()
