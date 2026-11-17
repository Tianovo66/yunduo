# -*- coding: utf-8 -*-
"""阶段二交付物：由质量扫描明细生成《质量扫描报告》与《阻断项队列》。只读输入，只写管理目录。"""
import json
import os
import collections

KB = r"D:\yun_duo\知识库"
OUT = os.path.join(KB, "管理")
SRC = os.path.join(OUT, "质量扫描明细_20261025.json")
DATE = "2026-10-25"

d = json.load(open(SRC, encoding="utf-8"))
res = d["明细"]
TH = d["阈值"]

LEVELS = ["阻断项", "重要项", "排版项"]

# ---------------- 统计
cat_by_group = collections.defaultdict(collections.Counter)   # (group,subject) -> cat -> n
lvl_by_group = collections.defaultdict(collections.Counter)
files_block = collections.Counter()                            # (group,subject) -> 含阻断项文件数
files_any = collections.Counter()
by_cat_level = collections.Counter()
tot_files = collections.Counter()

for r in res:
    key = (r["group"], r["subject"])
    tot_files[key] += 1
    has_block = False
    for lv, cat, msg, ev in r["findings"]:
        cat_by_group[key][cat] += 1
        lvl_by_group[key][lv] += 1
        by_cat_level[(lv, cat)] += 1
        if lv == "阻断项":
            has_block = True
    if has_block:
        files_block[key] += 1
    if r["findings"]:
        files_any[key] += 1

total_files = len(res)
total_hits = sum(by_cat_level.values())
n_block_files = sum(1 for r in res if any(f[0] == "阻断项" for f in r["findings"]))

CAT_DESC = {
    "文字·OCR错字": "CJK 字符中 GB2312 常用字集之外字符占比超阈值（OCR 误识强信号）",
    "文字·乱码": "含 U+FFFD 替换字符或私用区字符",
    "文字·括号不配对(含单位)": "同一行括号不配对且含单位与数字（计划点名：力臂 (cm）",
    "文字·括号跨行/残缺": "括号不配对且含数字但不含单位，多为括号跨行，需人工确认",
    "文字·页眉页脚混入": "同一短行（3–30 字、≥3 汉字）重复 ≥4 次，疑似页眉/页脚进入正文",
    "文字·碎片/跨栏串行": "短片段行占比 ≥35%，疑似跨栏串行或段落被打散",
    "文字·中圆点歧义(·)": "数字间出现“·”，既可能是小数点也可能是章节号，需人工确认",
    "文字·页码残留": "≥3 行纯数字页码行",
    "文字·控制符": "含不可见控制字符",
    "公式·数值失真": "公式行含乱码字符",
    "公式·上下标/数字断裂": "公式行内数字被空格断开（如 10 6）",
    "公式·变量未定义": "文档含公式但未见“式中/其中”变量说明",
    "单位·断裂": "单位被空格拆开书写（如 k g、c m）",
    "单位·空格": "数字与单位之间存在空格",
    "单位·小数点误识(．)": "数字间出现全角句号“．”，疑似小数点被误识",
    "单位·疑似残缺": "孤立“k”多次出现，疑似 kg/kN 残缺",
    "表格·列错位": "Markdown 表格各行管道数不一致",
    "表格·表头无单位": "表格首行未见单位说明",
    "图文·必要图表缺失": "正文明确引用图号/图件但文件内无任何图片引用",
    "图文·图表泛称无图": "正文出现“图表”等泛称且无图片引用，是否确需配图待人工确认",
    "图文·图片断链": "图片链接指向的本地文件不存在",
    "语义条件·缺失": "含公式但未见适用条件/基准面/符号约定说明",
    "题目混入·答案": "出现答案/评分字样",
    "题目混入·选项": "疑似选择题选项行 ≥6 处且文档较短",
    "法规·条款编号": "同一条款号重复出现（多为交叉引用，需人工区分）",
}

# ---------------- 报告 1：质量扫描报告
L = []
A = L.append
A(f"# 阶段二：全库质量扫描报告（{DATE}）")
A("")
A("本报告由机器扫描生成，用于**定位问题**。规则命中不等于专业错误，规则未命中也不等于内容正确；")
A("所有阻断项均需人工回原件核对后方可判定。本轮**只读**，未移动、未修改、未删除任何文件。")
A("")
A("## 一、扫描范围与方法")
A("")
A("| 组 | 路径 | 文件数 |")
A("| --- | --- | ---: |")
for g in ["正式候选", "法规"]:
    n = sum(1 for r in res if r["group"] == g)
    path = "知识库/整理归档/<学科>/**/*.md" if g == "正式候选" else "知识库/原始资料/知识库法律/**/*.md"
    A(f"| {g} | `{path}` | {n} |")
A(f"| **合计** | | **{total_files}** |")
A("")
A("未纳入本轮文本扫描：`整理归档/` 下 40 份图文一体 PDF（无法作为纯文本逐项核对，属阶段四处理范围）；")
A("`管理/正文核对/` 为 `整理归档/` 的全等副本，不重复扫描；`管理/工作资料/`、`管理/历史整理/` 为历史底稿与中间产物，非检索正文。")
A("")
A("## 二、判定阈值（可复核）")
A("")
A("| 项 | 阈值 | 说明 |")
A("| --- | --- | --- |")
A(f"| 罕见字率（GB2312 外 CJK 占比） | ≥{TH['rare_cjk_ratio_block']:.1%} 阻断 / ≥{TH['rare_cjk_ratio_major']:.1%} 重要 | "
  "判据不用 GBK（覆盖过宽）；实测严重损坏页 2.7%–3.6%，干净文档 0.00% |")
A(f"| 中文间异常空格密度 | ≥{TH['cjk_space_ratio_block']:.0%} 阻断 / ≥{TH['cjk_space_ratio_major']:.0%} 重要 | OCR 断词 |")
A(f"| 短片段行占比 | ≥{TH['short_line_ratio_major']:.0%} | 跨栏串行/段落碎裂 |")
A("| 页眉页脚 | 同一短行重复 ≥4 次且含 ≥3 汉字 | 排除“定义”等小节标题误判 |")
A("| 括号不配对 | 含单位 → 阻断；仅含数字 → 排版项 | 括号跨行属常见排版，不作阻断 |")
A("| 图表缺失 | 出现“如图/见图/图N/查图”等明确指图且全文无图片引用 → 阻断 | “图表”泛称仅列重要项 |")
A("")
A("**已知取舍**：单位词表不含裸 `N`/`m`/`s`/`h`/`L`/`in`，以避免英文正文误判；"
  "代价是单独出现的这些单位不作为信号。小数点“·”与章节号无法机器区分，一律列为待人工确认。")
A("")
A("## 三、总体结果")
A("")
A("| 级别 | 命中条数 | 涉及文件数 |")
A("| --- | ---: | ---: |")
for lv in LEVELS:
    n = sum(v for (l, _c), v in by_cat_level.items() if l == lv)
    nf = sum(1 for r in res if any(f[0] == lv for f in r["findings"]))
    A(f"| {lv} | {n} | {nf} |")
A(f"| **合计** | **{total_hits}** | **{sum(1 for r in res if r['findings'])}** |")
A("")
A(f"扫描 {total_files} 份，其中 **{n_block_files} 份**含至少一个阻断项（占 {n_block_files/total_files:.0%}）。")
A("")
A("## 四、按类别分布")
A("")
A("| 级别 | 类别 | 命中 | 判定依据 |")
A("| --- | --- | ---: | --- |")
for lv in LEVELS:
    rows = sorted([(c, n) for (l, c), n in by_cat_level.items() if l == lv], key=lambda x: -x[1])
    for c, n in rows:
        A(f"| {lv} | {c} | {n} | {CAT_DESC.get(c, '')} |")
A("")
A("## 五、按组与学科分布")
A("")
A("| 组 | 学科 | 扫描文件 | 含阻断项文件 | 阻断 | 重要 | 排版 |")
A("| --- | --- | ---: | ---: | ---: | ---: | ---: |")
for (g, s) in sorted(tot_files, key=lambda k: (k[0], -files_block[k])):
    A(f"| {g} | {s} | {tot_files[(g,s)]} | {files_block[(g,s)]} | "
      f"{lvl_by_group[(g,s)]['阻断项']} | {lvl_by_group[(g,s)]['重要项']} | {lvl_by_group[(g,s)]['排版项']} |")
A("")
A("## 六、与计划阶段二检查项的覆盖情况")
A("")
A("| 计划检查项 | 本轮机器覆盖 | 说明 |")
A("| --- | --- | --- |")
A("| 文字（乱码/OCR错字/断词/页眉页脚/跨栏串行） | 已覆盖 4 项 | 段落次序无法机器判定，需人工 |")
A("| 公式（等号缺失/上下标/根号/分式/正负号/变量定义） | 部分 | 上下标断裂、变量未定义、乱码已检；"
  "根号/分式仅记录；**正负号、等号缺失无法可靠机器判定** |")
A("| 单位（kg/k、N、lb、cm、in、kt 混淆，乘号与小数点） | 部分 | 断裂/空格/小数点误识已检；"
  "**单位混淆的语义判定需人工** |")
A("| 表格（列错位/缺行缺列/表头单位/总计与分项） | 部分 | 列错位、表头无单位已检；"
  "**总计与分项一致性未做数值验算** |")
A("| 图文（图片丢失/图号断链/只剩“如图”/图例坐标轴） | 已覆盖 | 图例与坐标轴缺失需人工 |")
A("| 语义条件（基准面/符号约定/机型/版本/有效日期） | 弱覆盖 | 仅检“含公式但无任何条件说明”，不判断条件正确性 |")
A("| 法规（条款编号/章节顺序/完整性/版本引用） | 弱覆盖 | 仅检条款号重复；章节顺序与完整性需人工 |")
A("| 题目混入（题干/选项/答案/解析） | 已覆盖 | 阶段一与本次均检 |")
A("")
A("## 七、结论与限制")
A("")
wl = collections.Counter()
for r in res:
    if r["subject"] == "载物平衡与飞行计划":
        for lv, cat, _m, _e in r["findings"]:
            if lv == "阻断项":
                wl[cat] += 1
fp = collections.Counter()
for r in res:
    if r["subject"] == "飞行性能":
        for lv, cat, _m, _e in r["findings"]:
            if lv == "阻断项":
                fp[cat] += 1

A("1. 本轮为定位性扫描。**阻断项未经人工回原件核对前，不作为已确认缺陷，也不得据此直接修改正文**。")
A("2. `载物平衡与飞行计划` 4 份中 **2 份达阻断级**（第8课 罕见字率 3.60%、第10-11课 2.68%），另 2 份为重要级；"
  "4 份全部出现括号不配对、公式数字断裂、小数点误识，与计划阶段三列出的已知问题一致，应作为首批样本优先回原件核对。")
A(f"3. `飞行性能` 73 份中 **52 份**含阻断项，构成："
  + "、".join(f"{c} {n}" for c, n in fp.most_common())
  + "。所缺图件需确认是否为 `整理归档/` 40 份图文一体 PDF 中的对应页。")
A("4. `飞行原理` 172 份中仅 1 份含阻断项，机器结构层面为各科中最干净；但其正文来自 OCR 教材，"
  "专业正确性仍未经人工审核。")
A("5. 法规条款号重复多数为条文交叉引用，需人工区分“真实重复”与“正常引用”。")
A("6. 本报告不代表专业内容复审，也不代表逐页精校完成。")
A("")
A(f"机器明细：`管理/质量扫描明细_{DATE.replace('-','')}.json`；阻断项逐文件清单：`管理/阻断项队列_{DATE.replace('-','')}.md`。")

with open(os.path.join(OUT, "质量扫描报告_20261025.md"), "w", encoding="utf-8") as f:
    f.write("\n".join(L) + "\n")

# ---------------- 报告 2：阻断项队列
L2 = []
B = L2.append
B(f"# 阻断项队列（{DATE}）")
B("")
B("仅列**阻断项**（计划定义：公式/数值/条件失真、必要图表缺失）。")
B("阻断项未经修复的内容不进入正式命题依据。本表按学科分组，每条给出路径、类别、说明与证据片段；")
B("**处理前须回原件页图核对，不得凭常识补字或靠算术反推**。")
B("")
B(f"含阻断项文件 **{n_block_files}** 份 / 扫描 {total_files} 份；阻断项命中 **{sum(v for (l,_),v in by_cat_level.items() if l=='阻断项')}** 条。")
B("")

order = ["整理归档", "知识库法律"]
buckets = collections.defaultdict(list)
for r in res:
    fs = [f for f in r["findings"] if f[0] == "阻断项"]
    if fs:
        buckets[(r["group"], r["subject"])].append((r["path"], fs))

B("## 按学科汇总")
B("")
B("| 组 | 学科 | 含阻断项文件 | 阻断项条数 |")
B("| --- | --- | ---: | ---: |")
for k in sorted(buckets, key=lambda k: (k[0], -len(buckets[k]))):
    n_f = len(buckets[k])
    n_h = sum(len(fs) for _p, fs in buckets[k])
    B(f"| {k[0]} | {k[1]} | {n_f} | {n_h} |")
B("")

for k in sorted(buckets, key=lambda k: (k[0], -len(buckets[k]))):
    B(f"## {k[0]} · {k[1]}（{len(buckets[k])} 份）")
    B("")
    B("| 文件 | 类别 | 说明 | 证据（截断） |")
    B("| --- | --- | --- | --- |")
    for path, fs in sorted(buckets[k]):
        for i, (lv, cat, msg, ev) in enumerate(fs):
            name = path if i == 0 else ""
            ev_s = (ev or "").replace("|", "／").replace("\n", " ")[:70]
            B(f"| `{path if i==0 else ''}` | {cat} | {msg} | {ev_s} |")
    B("")

with open(os.path.join(OUT, "阻断项队列_20261025.md"), "w", encoding="utf-8") as f:
    f.write("\n".join(L2) + "\n")

print("已生成：")
print("  管理/质量扫描报告_20261025.md")
print("  管理/阻断项队列_20261025.md")
print(f"  含阻断项文件 {n_block_files}/{total_files}；阻断项命中 {sum(v for (l,_),v in by_cat_level.items() if l=='阻断项')} 条")
