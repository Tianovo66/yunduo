# -*- coding: utf-8 -*-
"""生成 02_知识点 文档（阶段四）。

做法：以中文教材《飞行原理》(BOK-001/002/003/004) 与对应章节课件(CW) 为语料，
对每个知识点(KP)按"名称+关键词"检索语料，抽取最相关段落（保留来源与页码引用），
组织成计划规定的 8 字段文档。不编造：核心结论取自语料首句并标注"摘引待精炼"，
详细说明为带引用的原文摘录+必要串接，公式单独抽取。

2026-10-13 重建说明（按《验收报告》问题1/2/3/8/9）：
- 问题1 主题错配：旧实现 search() 用名称的全部 2-4 字子串做无权词频匹配，
  泛词（如"飞机""空气"）会命中无关段落。现改为：去泛词词表 + IDF 加权 + 相关性
  门槛（必须命中长词或至少两个区分词），并按名称整词与分隔片段加权。
- 问题3 公式损坏/段落截断：旧实现把 OCR 碎片行当成公式。现改为：先剥离每页重复
  出现的页眉（如"3 · 2 翼型的低速空气动力"），公式行要求含 = / ≈ 且非纯中文句子、
  不含省略号；核心结论只取含句末标点的完整句。
- 问题9 来源概述与实际引用不一致：旧实现把该章全部语料源都写进"来源与版本"。
  现改为按"详细说明"中实际引用的来源与页码区间生成；YAML 补齐 来源ID/来源位置/别名。
- 问题8 关联知识点过宽：旧实现列出同章全部其余条目。现改为仅列有实词重合的条目，
  并标注关系类型；易混概念仅在名称高度相似时列出。
- 教材章节切分修复：旧实现用中文数字"第X章"，而教材用阿拉伯数字（且 OCR 在数字间
  插空格"第 1 0 章"），导致教材页被整体排除（正文从不引用 BOK-001）。现按
  页首单一"第N章"标题定位章节起始页，并做单调化处理。

章节 -> 语料来源映射（教材为主，课件按章覆盖）：
  C00 绪论:          BOK-001, CW-2021-01, CW-2024-01
  C01 流体基本属性:  BOK-001, CW-2022-02
  C02 流体静力动力学:BOK-001, CW-2022-03
  C03 低速空气动力:  BOK-001, CW-2022-04
  C04 高速空气动力:  BOK-001, CW-2024-02
  C05 螺旋桨:        BOK-001, BOK-003, CW-2021-02
  C06 平衡稳定操纵:  BOK-001, BOK-002, CW-2021-03, CW-2024-03
  C07 飞行性能:      BOK-001, BOK-004, CW-2022-05, CW-2021-04
  C08 基本飞行:      BOK-001, CW-2022-06
  C09 特殊飞行:      BOK-001, CW-2022-07, CW-2021-05

用法:
  python gen_knowledge.py --chapters C01          # 单章试点
  python gen_knowledge.py --chapters C01,C02,C03  # 多章
  python gen_knowledge.py                         # 全量
"""
import argparse, json, os, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent / 'knowledge-curation'))
sys.path.insert(0, str(Path(__file__).resolve().parent / 'original-practice-plugin/.build-deps'))
from collections import Counter

KB = r"D:\yun_duo\知识库\管理\工作资料\飞行原理"
DRAFT = os.path.join(KB, "01_保真清洗稿_仅本地", "FXYL")
KPDIR = os.path.join(KB, "00_管理_仅本地", "知识点目录.md")
OUT = os.path.join(KB, "02_知识点", "FXYL")
OVERVIEW = {
    "C00": "绪论与跨章节资料", "C01": "流体的基本属性", "C02": "流体静力学与动力学",
    "C03": "飞机的低速空气动力", "C04": "飞机的高速空气动力", "C05": "螺旋桨的空气动力",
    "C06": "飞机的平衡、稳定性和操纵性", "C07": "小型飞机飞行性能", "C08": "基本飞行",
    "C09": "特殊飞行", "C10": "飞行训练科目", "C11": "交通运输专业-空气动力学与飞行原理课件",
}
CORPUS = {
    "C00": ["SRC-BOK-001", "SRC-CW-2021-01", "SRC-CW-2024-01"],
    "C01": ["SRC-BOK-001", "SRC-CW-2022-02"],
    "C02": ["SRC-BOK-001", "SRC-CW-2022-03"],
    "C03": ["SRC-BOK-001", "SRC-CW-2022-04"],
    "C04": ["SRC-BOK-001", "SRC-CW-2024-02"],
    "C05": ["SRC-BOK-001", "SRC-BOK-003", "SRC-CW-2021-02"],
    "C06": ["SRC-BOK-001", "SRC-BOK-002", "SRC-CW-2021-03", "SRC-CW-2024-03"],
    "C07": ["SRC-BOK-001", "SRC-BOK-004", "SRC-CW-2022-05", "SRC-CW-2021-04"],
    "C08": ["SRC-BOK-001", "SRC-CW-2022-06"],
    "C09": ["SRC-BOK-001", "SRC-CW-2022-07", "SRC-CW-2021-05"],
}
# 课程章节(C0x) -> 教材《飞行原理》对应"教材章号"（教材10章≠课程9章，需映射）。
# 依据 BOK-001 目录：1=飞机和大气,2=低速空气动力(含流动描述/伯努利),3=螺旋桨,
# 4=平衡稳定操纵,5=平飞上升下降,6=盘旋,7=起飞着陆,8=特殊飞行,9=重量与平衡,10=高速空气动力学。
# 课程侧：C07=飞行性能(平飞/上升/下降/盘旋/重量平衡)->教材5,6,9；C08=基本飞行(起飞着陆)->教材7。
COURSE_TO_BOKCH = {
    "C00": [1], "C01": [1], "C02": [2], "C03": [2], "C04": [10], "C05": [3],
    "C06": [4], "C07": [5, 6, 7, 9], "C08": [5, 6, 7], "C09": [8],
}
_CN = {'一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10}

# 知识点名称的泛词表：单靠这些词不能作为相关性依据（重建新增，问题1）
GENERIC_KN = {
    "飞机", "空气", "飞行", "特性", "概念", "原理", "方法", "使用", "介绍", "影响", "因素",
    "分析", "计算", "定义", "性能", "基本", "一般", "相关", "情况", "问题", "特点", "内容",
    "条件", "关系", "曲线", "阶段", "划分", "及其", "产生", "形成", "作用", "变化", "主要",
    "表示", "描述", "基础", "知识", "现象", "处理", "以下", "下列", "关于", "说法", "正确",
    "错误", "包括", "属于", "称为", "以及", "或者", "可以", "为了", "保持", "增加", "减小",
    "增大", "一定", "相同", "不同", "一般介绍", "简介", "种类",
}


def _cn_to_int(s):
    if s in _CN:
        return _CN[s]
    # 十一/十二等（本题无）
    return 0


CH_HEAD = re.compile(r"第\s*((?:[0-9]\s*){1,2}|[一二三四五六七八九十]{1,3})\s*章")
META_RE = re.compile(r"^>\s*\[.*\]\s*$")
# 页眉/小节号：形如 "3 · 2 翼型的低速空气动力"、"3 · 2 · 2 · 3 升力公式"、"2 · 3 阻力"
RUN_HEAD_RE = re.compile(r"^\s*(?:\d+(?:\s*[·．.．]\s*|\s+)){1,4}[\u4e00-\u9fff]{2,20}\s*")
# 页脚残迹：形如 "FÅC E 59 、 佣"、"CE62 / 9"、"607209"
TRAIL_RE = re.compile(r"\s*(?:[A-ZÅa-z]{1,6}\s*)?\d+\s*[、/]\s*\d*\s*$")


def _chap_num(raw):
    s = re.sub(r"\s+", "", raw)
    if s.isdigit():
        return int(s)
    return _cn_to_int(s)


def page_body(text):
    return "\n".join(ln for ln in text.split("\n") if not META_RE.match(ln.strip())).strip()


def bok1_page_to_chapter():
    """返回 {page: 教材章号}：按 BOK-001 页首单一"第N章"标题定位章节起始页并单调化。"""
    pages = load_corpus("SRC-BOK-001")
    starts = {}
    for pg in sorted(pages):
        body = page_body(pages[pg])
        ms = CH_HEAD.findall(body)
        if not ms:
            continue
        m = CH_HEAD.match(body)
        if m and len(ms) == 1:          # 页首单一章节标题（排除目录页）
            n = _chap_num(m.group(1))
            if n:
                starts[pg] = n
    # 单调化：只接受严格递增的章号
    valid = []
    last = 0
    for pg, n in sorted(starts.items()):
        if n > last:
            valid.append((pg, n))
            last = n
    mp = {}
    cur = 0
    vi = 0
    for pg in sorted(pages):
        while vi < len(valid) and valid[vi][0] <= pg:
            cur = valid[vi][1]
            vi += 1
        mp[pg] = cur
    return mp


_BOK1_MAP = None


def allowed_bok1_pages(ch):
    global _BOK1_MAP
    if _BOK1_MAP is None:
        _BOK1_MAP = bok1_page_to_chapter()
    want = set(COURSE_TO_BOKCH.get(ch, []))
    return {pg for pg, c in _BOK1_MAP.items() if c in want}


PAGE_RE = re.compile(r"^##\s*第\s*(\d+)\s*页\s*$")
FORMULA_RE = re.compile(r"[\u4e00-\u9fff]*[=≈∝<≤>≥±×÷/]\s*[\u4e00-\u9fff0-9A-Za-zα-ωΑ-Ω]"
                        r"|[\u4e00-\u9fff]*(ρ|p|V|v|L|D|C|M|α|β|γ|θ|φ|Re|Ma|λ|η|μ|ε|δ|ω|κ|τ|σ|π|Ω|Δ)"
                        r"[_0-9]*\s*[=≈]")
EQ_RE = re.compile(r"^(.{1,40}?)\s*([=≈∝])\s*(.{1,60})$")

_chapter_kps = {}  # ch -> list of (id, name, 原编号, row)

# 类别/章节占位章节：非知识点（C10 飞行训练科目 1 条、C11 课件章节 9 条），
# 已于 2026-10-13 移出 02 正式目录并隔离，生成时不再重建。
SKIP_CHAPTERS = {"C10", "C11"}

# 原资料（教材/课件）对应页 OCR 缺失或严重损坏、检索不到本题可用正文的知识点（问题1·标缺口）。
# 这些条目不再强塞不相关段落作为正式正文，正文改为明确缺口、留待人工从原始资料补全。
# 依据 2026-10-13 重建后的复核：核心结论与详细说明的非泛词命中均为 0，或仅有不相干段落。
NO_SOURCE_KP = {
    "KP-C03-001",  # 飞机的组成部分及功用（课件3.1引言页 OCR 残缺）
    "KP-C03-002",  # 飞机座舱基本仪表介绍（原资料无对应正文）
    "KP-C03-003",  # 思政小课堂-中国大飞机的辉煌之路（思政页，原资料无对应正文）
    "KP-C03-007",  # 思政小课堂-中国风洞（思政页，原资料无对应正文）
    "KP-C07-015",  # 思政小课堂-应急下降（思政页，原资料无对应正文）
}


def load_kps():
    cur = None
    rows = []
    with open(KPDIR, encoding="utf-8") as f:
        for line in f:
            m = re.match(r"\|\s*(KP-C\d\d-\d+)\s*\|\s*(C\d\d)\s*\|\s*([^|]+)\s*\|\s*([^|]+)\s*\|", line)
            if m:
                kpid, ch, oldno, name = m.group(1), m.group(2), m.group(3).strip(), m.group(4).strip()
                rows.append((kpid, ch, oldno, name))
    for kpid, ch, oldno, name in rows:
        _chapter_kps.setdefault(ch, []).append((kpid, oldno, name))
    return rows


_CORPUS_CACHE = {}


def load_corpus(sid):
    if sid in _CORPUS_CACHE:
        return _CORPUS_CACHE[sid]
    p = os.path.join(DRAFT, sid, f"{sid}_保真清洗稿.md")
    if not os.path.isfile(p):
        _CORPUS_CACHE[sid] = {}
        return {}
    pages = {}
    cur = None
    buf = []
    def flush():
        if cur is not None:
            pages[cur] = "\n".join(buf).strip()
    with open(p, encoding="utf-8") as f:
        for line in f:
            mp = PAGE_RE.match(line.strip())
            if mp:
                flush(); cur = int(mp.group(1)); buf = []
            else:
                if cur is not None:
                    buf.append(line)
        flush()
    _CORPUS_CACHE[sid] = pages
    return pages


def cjk_ratio(s):
    if not s:
        return 0.0
    cjk = sum(1 for ch in s if "\u4e00" <= ch <= "\u9fff")
    return cjk / len(s)


def strip_running_header(p):
    """剥离页首重复出现的节号+小节名（最多 3 段）。仅在形如"数字·数字 标题"时生效。"""
    for _ in range(3):
        m = RUN_HEAD_RE.match(p)
        if not m:
            break
        hit = m.group(0)
        if not re.search(r"[·．.]", hit) or len(hit) > 30:
            break   # 不是"小节号"式页眉（如"1 000 米高度"），不剥离
        p = p[m.end():]
    return p


def core_sentence(hits, terms=None):
    """从命中段落中取一句完整、可读的语句作为核心结论候选（问题1/问题3）。

    优先取"含本知识点实词（非泛词、长度>=2）"的完整句；否则取首个足够长的完整句。
    跳过问句列表（复习思考题）中的句子。遍历全部命中段落而非仅首段。
    """
    real = {t for t in (terms or set()) if len(t) >= 2 and t not in GENERIC_KN}
    fallback = ""
    for _s, _sid, _pg, _raw, c in hits:
        for sent in re.split(r"(?<=[。；])", c):
            sent = re.sub(r"^\s*(?:\d+\s*[·．.]\s*)*", "", sent).strip()
            if len(sent) < 15 or cjk_ratio(sent) < 0.6:
                continue
            if is_question_list(sent):
                continue
            if real and any(t in sent for t in real):
                return sent[:170]
            if not fallback:
                fallback = sent[:170]
    if fallback:
        return fallback
    if hits:
        return first_sentence(hits[0][4])
    return ""


def clean_para(p):
    p = strip_running_header(p.strip())
    p = TRAIL_RE.sub("", p)
    p = re.sub(r"[ \t\u3000]+", " ", p)
    p = re.sub(r"\s+", " ", p).strip()
    return p


def is_question_list(c):
    """判定段落是否为"复习思考题/练习/问句列表"（重建新增，问题1/问题3）。

    这类段落在章末成串出现，密集含本章术语，容易被检索误当作正文。
    判定依据：显式标题词；或短段内问号密集（>=2 个且占比高）。
    """
    t = re.sub(r"\s+", "", c)
    if re.search(r"复习思考题|思考题|练习题|习题|复习题|简答题", t):
        return True
    qh = t.count("？") + t.count("?")
    if qh >= 2 and qh * 8 >= len(t):
        return True
    return False


def terms_for(name):
    """知识点名称 -> 去泛词后的检索词集合（整词 + 分隔片段 + 2-5 字子串）。"""
    t = set()
    t.add(name)
    for sep in "、，,；;：:（）()/-—－ ":
        for part in name.split(sep):
            part = part.strip()
            if len(part) >= 2:
                t.add(part)
    for i in range(len(name)):
        for L in (2, 3, 4, 5):
            if i + L <= len(name):
                sub = name[i:i + L]
                if re.fullmatch(r"[\u4e00-\u9fff]+", sub):
                    t.add(sub)
    t = {x for x in t if len(x) >= 2 and x not in GENERIC_KN}
    # 去掉纯常见虚词
    t = {x for x in t if not re.fullmatch(r"[的与及和或对是中在为一等其该各此]+", x)}
    return t


def search(ch, name, max_passages=6):
    """检索：去泛词 + IDF 加权 + 相关性门槛；返回 (hits, terms)。

    hits 元素：(score, sid, page, 原文段落, 清洗后段落)
    """
    terms = terms_for(name)
    allow = allowed_bok1_pages(ch) if "SRC-BOK-001" in CORPUS.get(ch, []) else None
    cands = []  # (sid, pg, raw, clean)
    for sid in CORPUS.get(ch, ["SRC-BOK-001"]):
        pages = load_corpus(sid)
        for pg, text in pages.items():
            if sid == "SRC-BOK-001" and allow is not None and pg not in allow:
                continue  # 教材整本跨章，仅在本课程章对应的教材页码内检索
            for para in re.split(r"\n\s*\n", text):
                raw = para.strip()
                if len(raw) < 12:
                    continue
                c = clean_para(raw)
                if len(c) < 12 or cjk_ratio(c) < 0.45:
                    continue  # 剔除图表题注/单位表等非正文
                if is_question_list(c):
                    continue  # 剔除"复习思考题/练习"等问句列表（重建新增，问题1）
                cands.append((sid, pg, raw, c))
    # 逆文档频率：命中越普遍，权重越低
    df = Counter()
    for _sid, _pg, _raw, c in cands:
        for t in terms:
            if t in c:
                df[t] += 1
    n_doc = max(1, len(cands))
    scored = []
    for sid, pg, raw, c in cands:
        s = 0.0
        strong = 0
        distinct = 0
        for t in terms:
            if t in c:
                idf = 1.0 + (n_doc / (1.0 + df[t])) ** 0.5
                w = (len(t) ** 1.3) * idf
                s += w * min(c.count(t), 3)
                distinct += 1
                if len(t) >= 3:
                    strong += 1
        if s <= 0:
            continue
        # 相关性门槛：须命中长词，或至少两个区分词，或命中该名称的全部检索词（短名称情形）
        if strong == 0 and distinct < 2 and distinct < len(terms):
            continue
        scored.append((s, sid, pg, raw, c))
    scored.sort(key=lambda x: x[0], reverse=True)
    # 同页只保留最佳一段，避免同一页重复引用
    seen = set()
    out = []
    for item in scored:
        key = (item[1], item[2])
        if key in seen:
            continue
        seen.add(key)
        out.append(item)
        if len(out) >= max_passages:
            break
    return out, terms


def first_sentence(para, maxlen=140):
    s = re.split(r"[。；;！!?]", para)[0]
    s = re.sub(r"\s+", " ", s).strip()
    if len(s) > maxlen:
        s = s[:maxlen] + "…"
    return s


# [旧实现·保留备查] 取命中段落中首个足够长的完整句（不区分是否含关键术语）。
# 已由上方 core_sentence(hits, terms=None) 取代（优先取含本知识点实词、跳过问句列表、遍历全部命中）。
# def core_sentence(hits):
#     for _s, _sid, _pg, _raw, c in hits:
#         for sent in re.split(r"(?<=[。；])", c):
#             sent = re.sub(r"^\s*(?:\d+\s*[·．.]\s*)*", "", sent).strip()
#             if len(sent) >= 15 and cjk_ratio(sent) >= 0.6:
#                 return sent[:170]
#     if hits:
#         return first_sentence(hits[0][4])
#     return ""


def extract_formulas(text):
    """只保留可识别的等式行；剔除章节标题、OCR 碎片与纯中文句子（问题3）。"""
    out = []
    for line in text.split("\n"):
        line = line.strip()
        if len(line) < 4 or len(line) > 120:
            continue
        if "…" in line:
            continue
        if re.search(r"[，。；！？]", line):
            continue  # 含句子标点 → 判为正文，不是公式
        if cjk_ratio(line) > 0.8:
            continue
        m = EQ_RE.match(line)
        if not m:
            continue
        out.append(line)
    return out[:8]


def related_kps(ch, kpid, name):
    """仅列有实词重合的条目，并标注关系类型（问题8）。"""
    mine = terms_for(name)
    out = []
    for k in _chapter_kps.get(ch, []):
        if k[0] == kpid:
            continue
        other = terms_for(k[2])
        shared3 = {t for t in (mine & other) if len(t) >= 3}
        shared2 = {t for t in (mine & other) if len(t) == 2}
        if not shared3 and len(shared2) < 2:
            continue
        if k[2] in name or name in k[2]:
            rel = "包含/细化"
        elif shared3:
            rel = "同主题关联"
        else:
            rel = "邻近概念"
        out.append((k[0], k[2], rel, len(shared3) * 2 + len(shared2)))
    out.sort(key=lambda x: -x[3])
    return out[:8]


def confusable(ch, kpid, name):
    """易混概念：仅名称高度相似（字符集 Jaccard >= 0.55）时列出（问题8）。"""
    ms = set(name)
    out = []
    for k in _chapter_kps.get(ch, []):
        if k[0] == kpid:
            continue
        other = set(k[2])
        j = len(ms & other) / max(1, len(ms | other))
        if j >= 0.55:
            out.append((k[0], k[2], round(j, 2)))
    out.sort(key=lambda x: -x[2])
    return out[:6]


def build_doc(kpid, ch, oldno, name, ch_name):
    # All current topics have explicit summaries; never overwrite them with ranked OCR.
    from render_profiles import render
    return render(sys.modules[__name__], kpid, ch, oldno, name, ch_name)

def build_ocr_candidate(kpid, ch, oldno, name, ch_name):
    if kpid in NO_SOURCE_KP:
        hits, terms = [], set()
    else:
        hits, terms = search(ch, name)
    no_src = kpid in NO_SOURCE_KP
    paras = []
    cited = {}   # sid -> [pages]
    for _s, sid, pg, _raw, c in hits:
        paras.append(f"【来源: {sid} 第{pg}页】\n{c}")
        cited.setdefault(sid, []).append(pg)
    if no_src:
        detail = ("（原资料对应页 OCR 缺失或严重损坏，未检得本题可用正文；"
                  "不得以其他主题段落充数——需人工从原始课件/教材对应页补全，对应《验收报告》问题1。）")
    else:
        detail = ("\n\n".join(paras) if paras
                  else "（检索未命中原文摘录，需人工从教材对应章节补充。）")
    core = core_sentence(hits, terms) if hits else ""
    if no_src:
        core_line = "（原资料未检得对应正文，需人工从原始课件/教材对应页提炼并补全——对应《验收报告》问题1。）"
    else:
        core_line = (f"（以下为机器摘录的原文完整语句，仍需人工精炼为可独立理解的结论）{core}"
                     if core else "（待人工精炼：原资料未检得可直接使用的完整语句）")
    formulas = []
    for _s, _sid, _pg, _raw, c in hits:
        formulas += extract_formulas(c)
    formulas = list(dict.fromkeys(formulas))
    rel = related_kps(ch, kpid, name)
    rel_ids = "；".join(f"{r[0]}（{r[1]}）[{r[2]}]" for r in rel) or "（本章暂无实词重合的知识点，需人工核对）"
    conf = confusable(ch, kpid, name)
    confusable_txt = "；".join(f"{c[0]}（{c[1]}，相似度{c[2]}）" for c in conf) \
        or "（未检得同章高度同名条目；审核时仍需核对）"
    # 来源与版本：仅列实际引用的来源与页码区间（问题9）
    src_lines = []
    for sid, pgs in cited.items():
        ps = sorted(set(pgs))
        src_lines.append(f"{sid}（第{ps[0]}页）" if len(ps) == 1 else f"{sid}（第{ps[0]}–{ps[-1]}页）")
    srcs_used = "、".join(src_lines) or "（未引用到登记来源，需人工补充）"
    src_ids = "、".join(cited.keys()) if cited else "（无）"
    src_pos = "；".join(src_lines) if src_lines else "（无）"
    lines = [
        "---",
        f"ID: {kpid}",
        "内容类型: 知识点",
        "学科ID: FXYL",
        f"章节ID: {ch}（{ch_name}）",
        f"原编号: {oldno}",
        f"别名: {name}（原编号 {oldno}）",
        f"来源ID: {src_ids}",
        f"来源位置: {src_pos}",
        "语言: 中文",
        "版本: 2026-10-13 从教材/课件抽取重建稿（未审核）",
        f"关联文档: 03_题干/FXYL/{ch}/（同章节题目）；04_答案与评分依据/FXYL/{ch}/",
        "修订号: 2",
        "审核状态: 未审核（机器抽取重建稿，需人工核对原文并精炼结论/补适用条件）",
        "上传范围: 待确认（见00_管理_仅本地/上传范围登记.md）",
        "---",
        "",
        f"# {kpid} {name}",
        "",
        f"本知识点属于飞行原理（FXYL）{ch} {ch_name}（原编号 {oldno}）。",
        "",
        "## 名称与别名",
        "",
        f"名称：{name}。别名/原编号：{oldno}。",
        "",
        "## 核心结论",
        "",
        core_line,
        "",
        "## 适用条件",
        "",
        "（本重建稿未从原文抽得明确的适用条件；必要条件、例外与概念区别需人工按原文补全——"
        "对应《验收报告》问题2。）",
        "",
        "## 详细说明",
        "",
        detail,
        "",
        "## 公式与符号",
        "",
        ("\n".join(f"- {f}" for f in formulas) if formulas
         else "（原文摘录中未检得可识别的完整等式；如需公式以教材对应章节为准，"
              "不得以 OCR 碎片充当公式。）"),
        "",
        "## 易混概念",
        "",
        confusable_txt,
        "",
        "## 相关知识点",
        "",
        rel_ids,
        "",
        "## 来源与版本",
        "",
        f"本文件正文实际引用：{srcs_used}（见 01_保真清洗稿_仅本地/FXYL）。",
        "原始资料：中文教材《飞行原理》及飞行力学教研室课件（版本见《来源登记.md》）。",
        "说明：本文件为机器抽取重建稿；页码与来源逐段可追溯，但核心结论、适用条件、"
        "合并重复项仍需人工完成。",
        "",
    ]
    return "\n".join(lines), len(hits)


def safe_name(s):
    return re.sub(r"[\\/:*?\"<>|（）()，,。；;：:\s]", "", s)[:24] or "知识点"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--chapters", help="逗号分隔章节，缺省全量")
    args = ap.parse_args()
    load_kps()
    chapters = args.chapters.split(",") if args.chapters else sorted(_chapter_kps.keys())
    chapters = [c for c in chapters if c not in SKIP_CHAPTERS]
    total = 0
    for ch in chapters:
        if ch not in _chapter_kps:
            print("未知章节:", ch); continue
        os.makedirs(os.path.join(OUT, ch), exist_ok=True)
        print(f"== {ch} {OVERVIEW.get(ch, '')} ({len(_chapter_kps[ch])} 条) ==")
        for kpid, oldno, name in _chapter_kps[ch]:
            if kpid == 'KP-C08-029':
                oldno, name = '8.8', '180度定点无功率进近'
            doc, nh = build_doc(kpid, ch, oldno, name, OVERVIEW.get(ch, ""))
            fn = f"{kpid}_{safe_name(name)}.md"
            with open(os.path.join(OUT, ch, fn), "w", encoding="utf-8", newline="\n") as f:
                f.write(doc)
            total += 1
            print(f"  {kpid} {name}  命中段落={nh}")
    print(f"\n生成 02 知识点文档 {total} 份")


if __name__ == "__main__":
    sys.exit(main())
