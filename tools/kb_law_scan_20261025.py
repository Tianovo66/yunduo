# -*- coding: utf-8 -*-
"""法规专项扫描 v2（只读）。对象：民航法规文本版/ 全部 MD。

v1 教训（必须处理，否则结果不可用）：
- HTML→MD 会把长句在任意处断行，句中交叉引用（"第一百二十四条规定…"）会顶到行首。
  真条文起始的稳定特征是「第X条 + 空格 + 正文」；无空格紧跟文字的行首"第X条"是引用续行。
- CCAR 规章用小数编号（第91.3条），连续性检查不适用整数逻辑；
  且正文开头是目录（含 ".....1" 引导点），必须排除目录行。
- 存在「修改决定」体裁（021：题名是规定、内容是修改决定征求意见稿）——
  条款连续性不适用，且要单独标记"非全文/非正式版"。

检测项：
1. 条款编号连续性（分体裁：序号式 / 小数式 / 修改决定 / 无条款）
2. 章节顺序（## 第X章 / 第X节）
3. 条文完整性（空/超短条文、文末截断信号、HTML 转换残留）
4. 版本信息（文号、施行日期；按文体分类要求）与「征求意见稿/试行/暂行」标记
5. 引用关系（引用法规名与库内文件对照，仅作映射输入）
6. 文本版与整理版原件（PDF/HTML/DOC 全扩展名）集合对照
"""
import json
import os
import re
import collections
from datetime import datetime

KB = r"D:\yun_duo\知识库"
# 2026-10-25：法规正文已并入 整理归档/民航法规/，扫描根目录随之改；可用环境变量覆盖。
TXT = os.environ.get("KB_LAW_TXT") or os.path.join(KB, "整理归档", "民航法规")
ORG = os.path.join(KB, "原始资料", "知识库法律", "民航法规整理")
OUT = os.path.join(KB, "管理")

CN_DIG = {"零": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7,
          "八": 8, "九": 9, "十": 10, "百": 100, "千": 1000}


def cn2int(s):
    s = s.strip()
    if s.isdigit():
        return int(s)
    if not s or any(ch not in CN_DIG for ch in s):
        return None
    total, num = 0, 0
    for ch in s:
        v = CN_DIG[ch]
        if v >= 10:
            total += (num or 1) * v
            num = 0
        else:
            num = num * 10 + v
    return total + num


RE_ART_ORD = re.compile(r"^第\s*([一二三四五六七八九十百千零\d]+)\s*条(\s+|$)")      # 序号式·有空格变体（高置信）
RE_ART_NOS = re.compile(r"^第\s*([一二三四五六七八九十百千零\d]+)\s*条(?=\S)")      # 序号式·无空格变体
# 注：此处用零宽前瞻 (?=\S) 而非捕获该字符，否则 m.end() 会吃掉「条」后那一个字符，
# 使 is_ref_head 拿到空串，把「第八条、」这类枚举引用残片误判为真条文（实测 110 误报 31 条空条文）。
RE_ART_DEC_A = re.compile(r"^第\s*(\d+)\s*[.．]\s*(\d+)\s+条")               # 小数式·空格在条前（106 风格）
RE_ART_DEC_B = re.compile(r"^第\s*(\d+)\s*[.．]\s*(\d+)\s*条(\s+|$)")      # 小数式·条后空白/行尾（031 风格）
RE_CHAPTER_LETTER = re.compile(r"^#{2,4}\s*([A-Z])\s*章")                  # CCAR 字母章（A章 B章…）
# 条文起始 / 交叉引用续行 判别（条号后的剩余文本）
#   真条文：第136.51 条运营人的记录保存(a)…   → rest 为条标题
#   引用续行：第136.51 条、（枚举引用被断行顶到行首）→ rest 仅为标点
#            第91.129 条 的规定。            → rest 以引用词起头
RE_PUNCT_ONLY = re.compile(r"^[、，,；;。：:）)］\]\s]*$")
# 悬空连接词：整行只余「和/与/或/及/至/起」（如「第七条和」+空行+「第八条执行。」，
# 是句中断行而非条文起始）。注意不能把这些字直接当前缀判据——「第八条 与飞行有关的所有单位…」
# 「第五条 中国民用航空局…」都是真条文，单字前缀会把它们误杀。
RE_DANGLING = re.compile(r"^[和与或及至起]+\s*$")
RE_REF_TAIL = re.compile(
    r"^(?:的|之(?:规定|前|后|一)|所称|所指|以及|规定|和(?:本|第)|与(?:本|第)|"
    r"及(?:其|第)|或(?:者|第)|至(?:第|本条)|起(?:至)|（|\(|"
    r"第\s*[一二三四五六七八九十百千零\d]+\s*[款项]|第\s*\d)")


def is_ref_head(rest):
    """条号之后的剩余文本是否表明这是交叉引用续行而非新条文。"""
    r = rest.strip()
    if not r:
        return False
    if RE_PUNCT_ONLY.match(r):
        return True          # 「第136.51条、」这类枚举引用残片
    if RE_DANGLING.match(r):
        return True          # 「第七条和」「第四十二条或」
    return bool(RE_REF_TAIL.match(r))
RE_AMEND = re.compile(r"^第\s*([一二三四五六七八九十百千零\d]+)\s*条\s*修改为")       # 修改决定体
# 目录行：3 个及以上连续点（含间隔点）且以可选页码数字收尾，或 4+ 实心点/省略号。
# 阈值取 3 是因为实测 105 的目录用「... 21」三个点，4 点会漏。
RE_TOC = re.compile(r"(?:\.\s*){3,}\s*\d*\s*$|\.{4,}|．{4,}|…{3,}")
RE_CHAPTER = re.compile(r"^#{2,4}\s*第\s*([一二三四五六七八九十百千零\d]+)\s*章")
RE_SECTION = re.compile(r"^#{2,4}\s*第\s*([一二三四五六七八九十百千零\d]+)\s*节")
RE_RESIDUE = re.compile(r"&nbsp;|&amp;|&lt;|&gt;|&#\d+;|&#x[0-9a-fA-F]+;|<br\s*/?>|</?[pP]>|</?[sS][pP][aA][nN]>")
RE_DOCNO = re.compile(r"^>\s*文号[:：]\s*(.+)$", re.M)
RE_EFFECT = re.compile(r"自\s*(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日起施行")
RE_REF_BOOK = re.compile(r"《([^》]{2,40})》")
RE_REF_CCAR = re.compile(r"CCAR[-–—]?\s*\d+", re.I)
RE_DRAFT = re.compile(r"征求意见稿|草案|（试行）|\(试行\)|（暂行）|\(暂行\)|（修正草案）")
RE_PASS = re.compile(r"(19|20)\d{2}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日")

NORMATIVE = re.compile(r"法律$|条例$|规则$|规定$|办法$|程序$|细则$|决定$")   # 规范性文体（应有文号/施行日期）
REFERENCE = re.compile(r"指导材料|大纲|指南|手册|教材|规范|培训|意见$|通告$|通知$|标准$")  # 参考文体


def scan_law(path):
    rel = os.path.relpath(path, KB).replace("\\", "/")
    name = os.path.splitext(os.path.basename(path))[0]
    with open(path, encoding="utf-8") as f:
        text = f.read()
    lines = text.splitlines()
    issues = []
    meta = {"文件": rel, "题名": name, "字符数": len(text)}

    title = name.split("-", 1)[-1] if "-" in name[:4] else name
    is_normative = bool(NORMATIVE.search(title)) and not REFERENCE.search(title)
    meta["文体"] = "规范性文件" if is_normative else "参考材料/其他"

    # ---- 体裁判定
    amend_lines = [l for l in lines if RE_AMEND.match(l)]
    if len(amend_lines) >= 5 or ("修改" in title and "的决定" in title):
        # 注：仅凭「的决定」会把「国务院关于进一步加强安全生产工作的决定」这类政策性决定
        # 误判为修改决定体裁，须同时含「修改」。
        meta["体裁"] = "修改决定"
    elif any((RE_ART_DEC_A.match(l) or RE_ART_DEC_B.match(l)) and not RE_TOC.search(l)
             for l in lines):
        meta["体裁"] = "小数编号(CCAR)"
    # [修正] 原先只认 RE_ART_ORD（条后有空格）判「序号条款」，导致条号与正文连排的规章
    # （如 023「第八条民航管理部门设立…」）被整批误判为「无条款编号」（实测 93 份中多数属此）。
    elif any((RE_ART_ORD.match(l) or RE_ART_NOS.match(l)) and not RE_TOC.search(l)
             for l in lines):
        meta["体裁"] = "序号条款"
    else:
        meta["体裁"] = "无条款编号"

    # ---- 版本信息
    docno = RE_DOCNO.search(text)
    meta["文号"] = docno.group(1).strip()[:60] if docno else ""
    eff = RE_EFFECT.search(text)
    meta["施行日期"] = f"{eff.group(1)}-{int(eff.group(2)):02d}-{int(eff.group(3)):02d}" if eff else ""
    if is_normative:
        if not docno:
            issues.append(("重要项", "版本·文号缺失", "规范性文体但头部未见「文号：」行", ""))
        if not eff:
            issues.append(("重要项", "版本·施行日期未见", "全文未见「自X年X月X日起施行」", ""))
    if RE_DRAFT.search(title) or RE_DRAFT.search(text[:600]):
        m = RE_DRAFT.search(title) or RE_DRAFT.search(text[:600])
        issues.append(("重要项", "版本·非正式版标记",
                       f"出现「{m.group(0)}」，非正式发布文本，不宜作为命题依据", ""))

    # ---- 章节顺序（中文数字章 + CCAR 字母章）
    chs = [(cn2int(m.group(1)), i) for i, l in enumerate(lines)
           if (m := RE_CHAPTER.match(l)) and cn2int(m.group(1)) is not None]
    lchs = [ord(m.group(1)) - ord("A") for l in lines
            if (m := RE_CHAPTER_LETTER.match(l))]
    meta["章数"] = len(chs) + len(lchs)
    if chs:
        nums = [n for n, _ in chs]
        if nums != list(range(nums[0], nums[0] + len(nums))):
            miss = sorted(set(range(min(nums), max(nums) + 1)) - set(nums))
            dup = [n for n, c in collections.Counter(nums).items() if c > 1]
            issues.append(("重要项", "法规·章节顺序",
                           f"章序号非连续：{nums[:12]}"
                           + (f"；缺失 {miss[:10]}" if miss else "")
                           + (f"；重复 {dup[:10]}" if dup else ""), ""))
    if lchs:
        if lchs != list(range(lchs[0], lchs[0] + len(lchs))):
            issues.append(("重要项", "法规·章节顺序(字母章)",
                           f"CCAR 字母章非连续：{[chr(ord('A') + x) for x in lchs[:15]]}", ""))
    if not chs and not lchs:
        issues.append(("排版项", "法规·无章节标题",
                       "全文未见「## 第X章 / A章」标题（可能本无章节结构或转换丢失）", ""))

    # ---- 条款（按体裁）
    if meta["体裁"] == "序号条款":
        # 判定口径（v6，集合式）：
        # 1) 候选 = 行首「第X条」（有空格 ORD / 无空格 NOS 两种变体），先过引用词护栏；
        # 2) 缺失 = 候选条号集合在 [lo,hi] 内的空洞。用集合而不依赖顺序，避免「前置引用把
        #    条号顶大 → 后续真条文被单调性成片误杀」的级联误报（实测 024 虚报缺 19–22 条）；
        # 3) 重复 = 同号出现 ≥2 次，多为句中交叉引用被断行顶到行首，列重要项待人工确认；
        # 4) 空条文只对「唯一出现的条号」判定，否则正文被同号引用行截断会造成假空条文。
        cands = []
        for i, l in enumerate(lines):
            if RE_TOC.search(l):
                continue
            m = RE_ART_ORD.match(l) or RE_ART_NOS.match(l)
            if not m:
                continue
            if is_ref_head(l[m.end():]):
                continue
            v = cn2int(m.group(1))
            if v is None:
                continue
            cands.append((v, i))
        meta["条数"] = len(cands)
        if cands:
            nums = [v for v, _ in cands]
            cnt = collections.Counter(nums)
            lo, hi = min(nums), max(nums)
            miss = sorted(set(range(lo, hi + 1)) - set(nums))
            dup = sorted(n for n, c in cnt.items() if c > 1)
            if miss:
                # 缺 20 个以上条号时更可能是「条号体系不同/分章重新编号/出现游离大号」，
                # 而非整段丢失；此类降为重要项交人工判定。
                lv = "重要项" if len(miss) > 20 else "阻断项"
                cat = "法规·条号区间断裂(待人工判定)" if len(miss) > 20 else "法规·条款编号缺失"
                issues.append((lv, cat,
                               f"第{lo}–{hi}条内缺 {len(miss)} 个条号：{miss[:15]}", ""))
            if dup:
                issues.append(("重要项", "法规·条款编号重复",
                               f"同号出现 2 次以上 {len(dup)} 个（多为句中交叉引用被断行顶到行首，需人工确认）："
                               f"{['第%d条' % x for x in dup[:8]]}", ""))
            if lo != 1:
                issues.append(("重要项", "法规·起始条号", f"首个条号为第{lo}条（非第1条）", ""))
            # 空条文：间隔取最近的下一个候选行（不论同号与否），仅对唯一出现的条号判定
            pos = sorted(cands, key=lambda x: x[1])
            short_arts = []
            for k, (n, i) in enumerate(pos):
                if cnt[n] > 1:
                    continue
                nxt = pos[k + 1][1] if k + 1 < len(pos) else len(lines)
                body = "\n".join(lines[i:nxt]).strip()
                if len(re.sub(r"^第\s*[一二三四五六七八九十百千零\d]+\s*条\s*", "", body).strip()) < 4:
                    short_arts.append(n)
            if short_arts:
                # 阈值取 4：条号行被断行截成「第X条 违反本规定」+空行+续行 的，首行残余 5–7 字，
                # 属断行而非条文缺失（原文未丢失），不在此项报警。
                issues.append(("阻断项", "法规·空条文",
                               f"{len(short_arts)} 条正文不足 4 字，疑似转换丢失："
                               f"第{'、'.join(str(x) for x in short_arts[:10])}条", ""))
        else:
            meta["体裁"] = "无条款编号"
            issues.append(("重要项", "法规·无条文编号",
                           "全文未见行首「第X条 」条文（引用续行不算）", ""))

    elif meta["体裁"] == "小数编号(CCAR)":
        # 引用续行护栏：条号后紧跟「的/和/以及/所称/规定/（」等引用词的行不是条文起始
        # （如 031 行 581「第91.129 条 的规定。(b)…」是交叉引用被断行顶到行首）。
        arts = []
        last = {}
        for i, l in enumerate(lines):
            if RE_TOC.search(l):
                continue
            m = RE_ART_DEC_A.match(l) or RE_ART_DEC_B.match(l)
            if not m:
                continue
            rest = l[m.end():]
            if is_ref_head(rest):
                continue
            major, minor = int(m.group(1)), int(m.group(2))
            # 单调性护栏：同一主号内条款号必须递增。句中被断行顶到行首的交叉引用
            # （如 031「第91.119 条已有规定，但是…」）条号必然小于已受理条号，据此剔除。
            if minor <= last.get(major, -1):
                continue
            last[major] = minor
            arts.append((major, minor, i))
        meta["条数"] = len(arts)
        seq = [(a, b) for a, b, _ in arts]
        dup = sorted(set(x for x, c in collections.Counter(seq).items() if c > 1))
        back = sum(1 for i in range(1, len(seq)) if seq[i] < seq[i - 1])
        if dup:
            issues.append(("阻断项", "法规·条款编号重复",
                           f"重复条款号 {len(dup)} 个："
                           + "、".join(f"第{a}.{b}条" for a, b in dup[:8]), ""))
        if back:
            issues.append(("重要项", "法规·条款乱序", f"{back} 处条款号回退（后号小于前号）", ""))
        short_arts = []
        for k, (a, b, i) in enumerate(arts):
            nxt = arts[k + 1][2] if k + 1 < len(arts) else len(lines)
            body = "\n".join(lines[i:nxt]).strip()
            if len(re.sub(r"^第\s*\d+\s*[.．]\s*\d+\s*条\s*", "", body).strip()) < 8:
                short_arts.append(f"{a}.{b}")
        if short_arts:
            issues.append(("阻断项", "法规·空条文",
                           f"{len(short_arts)} 条正文不足 8 字："
                           + "、".join(short_arts[:10]), ""))

    elif meta["体裁"] == "修改决定":
        issues.append(("重要项", "法规·修改决定体裁",
                       "内容为「修改某法规的决定」（仅列被修改条文），非该法规全文；"
                       "不得当作法规正文使用", ""))
        if "的决定" not in title:
            issues.append(("阻断项", "法规·题名与内容不符",
                           "文件题名为法规名，但内容是修改决定而非法规全文——全文缺失", ""))
        meta["条数"] = len(amend_lines)

    else:
        meta["条数"] = 0
        if is_normative:
            issues.append(("重要项", "法规·无条文编号",
                           "规范性文体但未见条文编号，需人工确认转换是否失败", ""))

    # ---- 转换残留
    res = RE_RESIDUE.findall(text)
    if res:
        issues.append(("阻断项" if len(res) >= 10 else "重要项", "法规·HTML转换残留",
                       f"HTML 实体/标签残留 {len(res)} 处", ",".join(res[:6])))

    # ---- 文末截断信号
    tail = text.strip()[-80:]
    if tail and not tail.endswith(("。", "）", "！", "？", "」", '"', "号", "日", "]", "）")):
        issues.append(("排版项", "法规·文末收束存疑",
                       f"文末 80 字不以句号等收束：…{tail[-40:]}", ""))

    # ---- 引用
    # 引用名先归一化空白：跨行书名号会抓到「广播式自动相关监视（ADS-B）\n\n管制运行规程」，
    # 不归一化会既污染统计也在报告表格里断行。
    refs = sorted({re.sub(r"\s+", "", x) for x in RE_REF_BOOK.findall(text)})
    ccars = sorted(set(x.upper().replace(" ", "") for x in RE_REF_CCAR.findall(text)))
    meta["引用法规名数"] = len(refs)
    meta["引用CCAR数"] = len(ccars)
    return meta, issues, refs, ccars


def main():
    results = []
    all_refs = collections.defaultdict(set)
    files = []
    for dirpath, _dn, fns in os.walk(TXT):
        for fn in sorted(fns):
            if fn.lower().endswith(".md"):
                files.append(os.path.join(dirpath, fn))
    file_names = [os.path.splitext(os.path.basename(p))[0] for p in files]

    for p in files:
        if os.path.basename(p) == "README.md":
            continue
        try:
            meta, issues, refs, ccars = scan_law(p)
        except Exception as e:  # noqa: BLE001
            meta = {"文件": p, "题名": os.path.basename(p)}
            issues = [("阻断项", "法规·读取失败", repr(e), "")]
            refs, ccars = [], []
        results.append({"meta": meta, "issues": issues})
        for r in refs:
            all_refs[r].add(meta["题名"])

    # 引用名 -> 库内文件 的三层比对：
    #   ① 精确包含（引用名与去编号文件名互相包含）；
    #   ② 近似同名（difflib 相似度 ≥0.85，抓「民用/民航」这类一字之差）；
    #   ③ 都不中 -> 库外法规。
    import difflib

    def norm(s):
        s = re.sub(r"^[0-9]{3}-", "", s)
        return re.sub(r"[\s《》（）()·、,，。．.·\-—_]", "", s)

    norm_names = [(fn, norm(fn)) for fn in file_names]
    unmatched = []
    near = []
    for ref, srcs in all_refs.items():
        if any(ref in fn or fn in ref for fn in file_names):
            continue
        nr = norm(ref)
        best, br = None, 0.0
        for fn, nfn in norm_names:
            r = difflib.SequenceMatcher(None, nr, nfn).ratio()
            if r > br:
                best, br = fn, r
        if br >= 0.85:
            near.append({"引用": ref, "库内文件": best, "相似度": round(br, 3),
                         "被引于": sorted(srcs)[:3]})
        else:
            unmatched.append({"引用": ref, "被引于": sorted(srcs)[:3]})

    # 文本版 vs 整理版（全扩展名）
    txt_set = set(file_names) - {"README"}
    org_set = set()
    for dirpath, _dn, fns in os.walk(ORG):
        for fn in fns:
            org_set.add(os.path.splitext(fn)[0])
    only_txt = sorted(txt_set - org_set)
    only_org = sorted(org_set - txt_set)

    # 近似重复候选：正文前 200 字（去空白）相同的文件对（如 101/104）
    sig = {}
    for r in results:
        p = os.path.join(KB, r["meta"]["文件"])
        try:
            body = open(p, encoding="utf-8").read()
        except OSError:
            continue
        body = re.sub(r"\s+", "", body.split("---", 2)[-1])[:200]
        sig.setdefault(body, []).append(r["meta"]["题名"])
    near_dups = [v for v in sig.values() if len(v) > 1]

    lv_cnt = collections.Counter()
    cat_cnt = collections.Counter()
    for r in results:
        for lv, cat, _m, _e in r["issues"]:
            lv_cnt[lv] += 1
            cat_cnt[(lv, cat)] += 1

    out = {
        "扫描时间": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "扫描文件数": len(results),
        "级别分布": dict(lv_cnt),
        "文件级结果": results,
        "引用集合": {k: sorted(v) for k, v in all_refs.items()},
        "引用断链候选": unmatched,
        "引用近似同名候选": near,
        "仅文本版有": only_txt,
        "仅整理版原件有": only_org,
        "近似重复候选": near_dups,
    }
    with open(os.path.join(OUT, "法规专项扫描明细_20261025.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)

    print(f"扫描 {len(results)} 份法规文本；命中 {sum(lv_cnt.values())} 条")
    print("级别分布:", dict(lv_cnt))
    print()
    print("=== 体裁分布 ===")
    for k, v in collections.Counter(r["meta"].get("体裁", "?") for r in results).most_common():
        print(f"  {k:16s} {v}")
    print()
    print("=== 类别 × 级别 ===")
    for (lv, cat), n in sorted(cat_cnt.items(), key=lambda x: (-x[1])):
        print(f"  [{lv}] {cat:18s} {n}")
    print()
    print(f"引用法规名 {len(all_refs)} 种；断链候选 {len(unmatched)} 种（多为库外法规，作映射输入）")
    print(f"仅文本版有: {only_txt}")
    print(f"仅整理版原件有: {only_org[:15]}{'…' if len(only_org) > 15 else ''}")
    print(f"近似重复候选: {near_dups}")
    print()
    print("=== 阻断项明细 ===")
    for r in results:
        for lv, cat, m, e in r["issues"]:
            if lv == "阻断项":
                print(f"  {r['meta']['题名'][:42]} | {cat} | {m[:90]}")


if __name__ == "__main__":
    main()
