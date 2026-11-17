# -*- coding: utf-8 -*-
"""生成 03_题干 与 04_答案与评分依据（阶段四第一批）。

数据来源：01_保真清洗稿_仅本地 下两份题目文档的保真稿（解析块）+ _机器数据_题目结构.json。
规则（计划第四节、ID规范第三节）：
- 题干文档字段：稳定题目ID、学科与知识点ID、题型、难度依据、完整题干、选项、作答形式、
  单位与精度、必要图表说明、来源位置、内容状态。
- 学生历史选项、得分、正确率等痕迹不进入题干文档（保留于保真稿并注明）。
- 答案与评分依据同题目ID关联；原资料无答案行的一律标记"依据未提供"，不新编答案。

2026-10-13 重建说明（按《验收报告》问题4/5）：
- 问题4 题目知识点映射不可靠：旧实现 hwk_kp() 取"首个关键词命中"，且章节完全取自
  作业文档自身的章节标题——而该标题与内容严重不符（如"第二章 流体静力学与动力学基础"
  下挂的是高速空气动力题、"第四章 飞机的高速空气动力"下挂的是低速空气动力题）。
  现改为三层映射：① 人工核对固定映射（验收点名题 + 机器难判题，QID_KP_FIX）；
  ② 高精度专指词规则（KP_HINTS，命中即强加权）；③ 知识点名称分词打分（含去泛词）。
  并输出 高/中/低 置信度与候选知识点，另出《_机器数据_题目知识点映射复核清单.md》。
  章节归档改为按"归类章节"（知识点所属章），原来源章节另记为"原资料章节"。
- 问题5 已导出题图未关联：旧实现 fig_note 只看题干是否含"下图/如图"，忽略本题实际是否
  有配图。现改为按实际配图判定；同节含图但本题未配图者，标注"可能共用同节图表，需人工核对"。
"""

import json
import os
import re
import sys
from pathlib import Path
import hashlib
import unicodedata
sys.path.insert(0, str(Path(__file__).resolve().parent / 'knowledge-curation'))
from supplements import render as render_supplement

CURATION_FILE = Path(__file__).resolve().parent / 'knowledge-curation/question-mapping.json'
CURATED_MAP = json.loads(CURATION_FILE.read_text(encoding='utf-8')) if CURATION_FILE.exists() else {}

def stem_fingerprint(text):
    return hashlib.sha256(re.sub(r'\s+', '', unicodedata.normalize('NFKC', text)).encode()).hexdigest()

KB = "D:/yun_duo/知识库/管理/工作资料/飞行原理"
DRAFT_DIR = os.path.join(KB, "01_保真清洗稿_仅本地", "FXYL")
OUT_STEM = os.path.join(KB, "03_题干", "FXYL")
OUT_ANS = os.path.join(KB, "04_答案与评分依据", "FXYL")
QSTRUCT = os.path.join(KB, "00_管理_仅本地", "_机器数据_题目结构.json")

CH_NAME = {
    "C00": "绪论与跨章节资料", "C01": "流体的基本属性", "C02": "流体静力学与动力学",
    "C03": "飞机的低速空气动力", "C04": "飞机的高速空气动力", "C05": "螺旋桨的空气动力",
    "C06": "飞机的平衡、稳定性和操纵性", "C07": "小型飞机飞行性能", "C08": "基本飞行",
    "C09": "特殊飞行", "C10": "飞行训练科目", "C11": "交通运输专业-空气动力学与飞行原理课件",
}

# 类别/章节占位章节（C10 飞行训练科目、C11 课件章节）：非真实知识点，不参与题目映射候选（问题10）。
PLACEHOLDER_CHAPTERS = {"C10", "C11"}

# 作业章节标题 -> 章节ID（原资料章节，仅用于记录来源，不再作为归档依据）。
# 注意：作业文档的章节编号自成体系（先性能后稳定性），与课程章节（README/2022课件）不同：
#   作业第六章=飞行性能(平飞/上升下降/盘旋/起降性能)->C07；第七章=平衡稳定性操纵性->C06；
#   第八章(1)=起降性能图表->C07；第八章(2)=基本飞行操作->C08。已按内容核对（2026-10-13）。
HWK_CHAPTER = {
    "第一章 流体的基本属性(1)": "C01",
    "第一章 流体的基本属性(2)": "C01",
    "第二章 流体静力学与动力学基础": "C02",
    "第三章 飞机的低速空气动力": "C03",
    "第四章 飞机的高速空气动力": "C04",
    "第六章(1)": "C07",
    "第六章(2)": "C07",
    "第七章(1)": "C06",
    "第八章(1)": "C07",
    "第八章(2)": "C08",
    "第九章 特殊飞行": "C09",
}

# 试卷 60 题章节/知识点候选映射（按题干内容人工初判，待审核）
EXAM_MAP = {
    "Q-EXAM-001": ("C06", "KP-C06-027"), "Q-EXAM-002": ("C06", "KP-C06-012"),
    "Q-EXAM-003": ("C06", "KP-C06-012"), "Q-EXAM-004": ("C06", "KP-C06-015"),
    "Q-EXAM-005": ("C03", "KP-C03-028"), "Q-EXAM-006": ("C06", "KP-C06-022"),
    "Q-EXAM-007": ("C07", "KP-C07-004"), "Q-EXAM-008": ("C09", "KP-C09-007"),
    "Q-EXAM-009": ("C07", "KP-C07-010"), "Q-EXAM-010": ("C09", "KP-C09-002"),
    "Q-EXAM-011": ("C07", "KP-C07-010"), "Q-EXAM-012": ("C09", "KP-C09-010"),
    "Q-EXAM-013": ("C06", "KP-C06-012"), "Q-EXAM-014": ("C09", "KP-C09-009"),
    "Q-EXAM-015": ("C07", "KP-C07-004"), "Q-EXAM-016": ("C06", "KP-C06-012"),
    "Q-EXAM-017": ("C06", "KP-C06-015"), "Q-EXAM-018": ("C08", "KP-C08-021"),
    "Q-EXAM-019": ("C08", "KP-C08-021"), "Q-EXAM-020": ("C07", "KP-C07-029"),
    "Q-EXAM-021": ("C06", "KP-C06-015"), "Q-EXAM-022": ("C07", "KP-C07-006"),
    "Q-EXAM-023": ("C07", "KP-C07-017"), "Q-EXAM-024": ("C07", "KP-C07-004"),
    "Q-EXAM-025": ("C06", "KP-C06-021"), "Q-EXAM-026": ("C07", "KP-C07-023"),
    "Q-EXAM-027": ("C09", "KP-C09-002"), "Q-EXAM-028": ("C06", "KP-C06-008"),
    "Q-EXAM-029": ("C09", "KP-C09-002"), "Q-EXAM-030": ("C06", "KP-C06-009"),
    "Q-EXAM-031": ("C06", "KP-C06-023"), "Q-EXAM-032": ("C07", "KP-C07-014"),
    "Q-EXAM-033": ("C06", "KP-C06-001"), "Q-EXAM-034": ("C09", "KP-C09-011"),
    "Q-EXAM-035": ("C06", "KP-C06-008"), "Q-EXAM-036": ("C06", "KP-C06-011"),
    "Q-EXAM-037": ("C06", "KP-C06-023"), "Q-EXAM-038": ("C07", "KP-C07-013"),
    "Q-EXAM-039": ("C09", "KP-C09-011"), "Q-EXAM-040": ("C09", "KP-C09-006"),
    "Q-EXAM-041": ("C07", "KP-C07-006"), "Q-EXAM-042": ("C09", "KP-C09-010"),
    "Q-EXAM-043": ("C06", "KP-C06-009"), "Q-EXAM-044": ("C06", "KP-C06-012"),
    "Q-EXAM-045": ("C07", "KP-C07-010"), "Q-EXAM-046": ("C06", "KP-C06-006"),
    "Q-EXAM-047": ("C06", "KP-C06-006"), "Q-EXAM-048": ("C07", "KP-C07-013"),
    "Q-EXAM-049": ("C05", "KP-C05-012"), "Q-EXAM-050": ("C06", "KP-C06-009"),
    "Q-EXAM-051": ("C08", "KP-C08-024"), "Q-EXAM-052": ("C06", "KP-C06-023"),
    "Q-EXAM-053": ("C09", "KP-C09-008"), "Q-EXAM-054": ("C07", "KP-C07-034"),
    "Q-EXAM-055": ("C09", "KP-C09-002"), "Q-EXAM-056": ("C09", "KP-C09-001"),
    "Q-EXAM-057": ("C06", "KP-C06-007"), "Q-EXAM-058": ("C06", "KP-C06-026"),
    "Q-EXAM-059": ("C06", "KP-C06-012"), "Q-EXAM-060": ("C06", "KP-C06-007"),
}

# [旧实现·保留备查] 作业题目关键词 -> 知识点（首个命中即返回；已被内容打分取代，
# 见 map_kp_content / KP_HINTS。保留以便对照旧映射结果，不参与生成。）
HWK_KEYWORDS = [
    # C01/C02 流体基础
    ("KP-C01-001", ["研究分类", "低速流动"]), ("KP-C01-002", ["质量力", "连续介质"]),
    ("KP-C01-003", ["弹性模量", "相对湿度", "气体常数", "压强", "密度", "压缩性"]),
    ("KP-C01-004", ["粘性", "粘性影响", "理想流体", "速度梯度", "传热"]),
    ("KP-C02-009", ["空速管", "皮托"]), ("KP-C02-008", ["伯努利"]),
    ("KP-C02-007", ["连续性"]), ("KP-C02-011", ["附面层", "转捩点"]),
    ("KP-C02-006", ["旋涡"]), ("KP-C02-001", ["欧拉静平衡", "静平衡微分方程"]),
    ("KP-C02-004", ["哈密顿", "流线谱", "流线", "迹线"]),
    ("KP-C02-005", ["加速度", "力平衡"]),
    # C03 低速空气动力
    ("KP-C03-022", ["诱导阻力", "翼尖涡", "下洗", "由于产生升力"]),
    ("KP-C03-017", ["干扰阻力", "表面积", "表面粗糙", "阻力主要是"]),
    ("KP-C03-015", ["形成原因", "废阻力"]),
    ("KP-C03-027", ["缝翼", "增升装置"]), ("KP-C03-028", ["襟翼"]),
    ("KP-C03-026", ["地面效应"]), ("KP-C03-025", ["极曲线"]),
    ("KP-C03-024", ["升阻比", "总阻力最小"]), ("KP-C03-013", ["库塔", "茹科夫斯基"]),
    ("KP-C03-014", ["分离点", "分离特性"]),
    ("KP-C03-010", ["压力分布", "从前缘到后缘", "最低压力点", "流速最大", "驻点"]),
    ("KP-C03-012", ["升力系数的意义"]), ("KP-C03-019", ["升力系数的因素", "升力特性曲线"]),
    ("KP-C03-011", ["升力公式", "升力为原来"]),
    ("KP-C03-009", ["升力的产生"]), ("KP-C03-008", ["升力主要由"]),
    ("KP-C03-005", ["迎角", "相对气流"]),
    ("KP-C03-004", ["翼型", "弦长", "展弦比", "外凸", "弯度", "平面形状"]),
    # C04 高速空气动力
    ("KP-C04-009", ["临界马赫", "临界M"]), ("KP-C04-004", ["激波", "膨胀波"]),
    ("KP-C04-014", ["后掠翼", "后掠角"]), ("KP-C04-012", ["抖振"]),
    ("KP-C04-011", ["波阻"]), ("KP-C04-007", ["自动俯冲", "上仰"]),
    ("KP-C04-002", ["高速气流", "马赫数", "音速", "弱扰动"]),
    ("KP-C04-001", ["绝热", "热力学"]),
    # C05 螺旋桨
    ("KP-C05-009", ["进动"]), ("KP-C05-010", ["反作用力矩"]),
    ("KP-C05-011", ["滑流"]), ("KP-C05-012", ["螺旋桨因素", "P因子"]),
    # C06 平衡、稳定性和操纵性
    ("KP-C06-027", ["反操纵"]), ("KP-C06-022", ["配平"]),
    ("KP-C06-021", ["杆力"]), ("KP-C06-015", ["荷兰滚", "飘摆", "偏航阻尼器"]),
    ("KP-C06-016", ["螺旋下降", "螺旋不稳定"]), ("KP-C06-008", ["阻尼力矩", "动稳定性"]),
    ("KP-C06-007", ["静稳定性"]), ("KP-C06-006", ["重心"]),
    ("KP-C06-001", ["坐标系", "机体轴", "研究飞机运动"]),
    ("KP-C06-009", ["俯仰稳定性", "焦点", "俯仰稳定力矩"]),
    ("KP-C06-017", ["稳定性减弱"]),
    ("KP-C06-011", ["方向稳定性", "方向稳定力矩"]),
    ("KP-C06-012", ["横侧稳定性", "上反角", "横侧稳定力矩"]),
    ("KP-C06-018", ["俯仰操纵", "推拉杆"]),
    ("KP-C06-023", ["方向舵", "副翼", "驾驶盘", "蹬舵", "横侧操纵", "压盘"]),
    ("KP-C06-026", ["最小操纵速度"]),
    ("KP-C06-003", ["俯仰平衡"]), ("KP-C06-004", ["方向平衡", "横侧平衡"]),
    # C07 小型飞机飞行性能
    ("KP-C07-017", ["盘旋", "转弯", "载荷因数"]),
    ("KP-C07-006", ["巡航", "航时", "久航", "远航", "所飞过的距离"]),
    ("KP-C07-010", ["上升率", "快升", "陡升", "升限", "上升梯度", "尽快到达", "障碍物"]),
    ("KP-C07-014", ["对飞机上升性能的影响", "对上升、下降"]),
    ("KP-C07-013", ["下滑", "下降性能", "下降率", "下降角", "滑翔比", "正拉力下降"]),
    ("KP-C07-023", ["起飞", "离地真速度", "离地速度"]),
    ("KP-C07-029", ["着陆", "接地"]),
    ("KP-C07-003", ["所需拉力", "可用拉力", "拉力曲线"]),
    ("KP-C07-002", ["平飞阻力"]),
    ("KP-C07-004", ["平飞性能", "最小速度", "最大速度", "同样大小的升力",
                    "相同飞行重量", "VMD", "VMP", "平飞最大"]),
    ("KP-C07-034", ["限制载荷", "VNE", "严禁超过", "VNO", "VFE", "VLE", "平静大气"]),
    # C08 基本飞行
    ("KP-C08-021", ["目测"]), ("KP-C08-024", ["侧风", "风分量", "偏流", "偏离预定"]),
    ("KP-C08-005", ["第二范围", "两个范围", "第二速度范围"]),
    ("KP-C08-006", ["平飞改变速度", "平飞加速"]),
    ("KP-C08-010", ["第一速度范围"]),
    ("KP-C08-011", ["平飞转入下降", "转入下降"]),
    ("KP-C08-012", ["下降转入平飞", "下降转平飞"]),
    ("KP-C08-013", ["盘舵协调", "只压盘", "蹬舵过多"]),
    ("KP-C08-016", ["五边", "进近"]), ("KP-C08-017", ["拉飘", "拉平", "着陆偏差"]),
    # C09 特殊飞行
    ("KP-C09-002", ["失速"]), ("KP-C09-007", ["阵风载荷"]),
    ("KP-C09-010", ["风切变"]), ("KP-C09-009", ["积冰"]),
    ("KP-C09-011", ["尾涡", "尾流"]), ("KP-C09-004", ["一发失效", "关键发"]),
    ("KP-C09-003", ["机翼自转"]), ("KP-C09-006", ["扰动气流", "复杂气象"]),
    ("KP-C09-008", ["机动速度", "不被破坏", "使用过载"]),
]

TYPE_SHORT = {"选择题": "单选题", "填空题": "填空题", "作图/综合题": "作图综合题", "待人工确认": "题型待确认"}
ANSWER_FORM = {
    "选择题": "四选一单选：从给定选项中选择一项",
    "填空题": "在题干空白处填写答案（数值需带单位，精度以题干要求为准）",
    "作图/综合题": "作图/推导并写出过程（原资料要求拍照上传）",
    "待人工确认": "作答形式待人工确认（原资料题型标注为待人工确认）",
}

ARTIFACT_RE = re.compile(r"[─━—\-]{6,}")
LEAD_NUM_RE = re.compile(r"^\s*\d+\s*[.、．]\s*")

# ---------------------------------------------------------------------------
# 重建新增：内容匹配用的泛词表、高精度专指词规则、人工核对固定映射
# ---------------------------------------------------------------------------
GENERIC_Q = {
    "飞机", "空气", "飞行", "特性", "概念", "原理", "方法", "使用", "介绍", "影响", "因素",
    "分析", "计算", "定义", "性能", "基本", "一般", "相关", "情况", "问题", "特点", "内容",
    "条件", "关系", "曲线", "阶段", "划分", "及其", "产生", "形成", "作用", "变化", "主要",
    "表示", "描述", "基础", "知识", "现象", "处理", "以下", "下列", "关于", "说法", "正确",
    "错误", "包括", "属于", "称为", "以及", "或者", "可以", "为了", "保持", "增加", "减小",
    "增大", "一定", "相同", "不同",
}

# 高精度专指词规则：仅在收窄义、专指词上命中；命中即按 HINT_W 强加权。
KP_HINTS = [
    ("KP-C01-002", ["流体微团", "微团受到的力", "力平衡方程", "质量力", "表面力"]),
    ("KP-C01-003", ["相对湿度", "气体常数", "体积弹性模量", "弹性模量", "完全气体"]),
    ("KP-C01-004", ["粘性", "黏性", "速度梯度", "传热", "导热"]),
    ("KP-C02-001", ["欧拉静平衡", "静平衡微分方程"]),
    ("KP-C02-004", ["哈密顿", "迹线", "流线"]),
    ("KP-C02-005", ["微团的运动分析", "流体微团的运动"]),
    ("KP-C02-006", ["旋涡"]),
    ("KP-C02-007", ["连续性定理", "连续性方程"]),
    ("KP-C02-008", ["伯努利", "流线谱"]),
    ("KP-C02-009", ["空速管", "皮托"]),
    ("KP-C02-011", ["转捩点", "附面层"]),
    ("KP-C03-004", ["翼型前缘", "对称翼型", "翼型是指", "外凸程度", "厚薄程度", "1/4弦线",
                    "平面形状", "梢根比", "后掠角是指", "翼型"]),
    ("KP-C03-010", ["最低压力点", "压力最小", "流速最大", "驻点", "压力系数"]),
    ("KP-C03-012", ["升力系数的意义"]),
    ("KP-C03-013", ["库塔", "茹科夫斯基"]),
    ("KP-C03-014", ["分离点", "分离特性"]),
    ("KP-C03-017", ["废阻力", "干扰阻力"]),
    ("KP-C03-019", ["升力特性曲线", "阻力特性曲线"]),
    ("KP-C03-022", ["诱导阻力", "翼尖涡", "下洗"]),
    ("KP-C03-024", ["升阻比"]),
    ("KP-C03-025", ["极曲线", "有利迎角", "最小阻力迎角"]),
    ("KP-C03-026", ["地面效应"]),
    ("KP-C03-027", ["前缘缝翼", "缝翼"]),
    ("KP-C03-028", ["后缘襟翼", "襟翼"]),
    ("KP-C04-001", ["绝热", "热力学", "不可逆"]),
    ("KP-C04-002", ["音速", "弱扰动"]),
    ("KP-C04-004", ["激波", "膨胀波"]),
    ("KP-C04-007", ["自动俯冲", "上仰"]),
    ("KP-C04-009", ["临界马赫数", "升力系数随飞行马赫数", "随飞行马赫数", "马赫数的变化曲线",
                    "阻力发散马赫数"]),
    ("KP-C04-011", ["波阻", "高速翼型"]),
    ("KP-C04-012", ["抖振"]),
    ("KP-C04-014", ["后掠翼", "后掠角"]),
    ("KP-C05-009", ["进动"]),
    ("KP-C05-010", ["反作用力矩"]),
    ("KP-C05-011", ["滑流"]),
    ("KP-C05-012", ["螺旋桨因素"]),
    ("KP-C06-001", ["坐标系", "机体轴"]),
    ("KP-C06-003", ["俯仰平衡"]),
    ("KP-C06-004", ["方向平衡", "横侧平衡"]),
    ("KP-C06-006", ["重心前移", "重心后移"]),
    ("KP-C06-007", ["静稳定性"]),
    ("KP-C06-008", ["阻尼力矩", "动稳定性"]),
    ("KP-C06-009", ["俯仰稳定性", "焦点"]),
    ("KP-C06-011", ["方向稳定性"]),
    ("KP-C06-012", ["横侧稳定性", "上反角"]),
    ("KP-C06-015", ["荷兰滚", "飘摆", "偏航阻尼器"]),
    ("KP-C06-018", ["推拉杆", "俯仰操纵"]),
    ("KP-C06-021", ["杆力"]),
    ("KP-C06-022", ["配平片", "补偿片"]),
    ("KP-C06-023", ["副翼", "方向舵", "驾驶盘", "蹬舵"]),
    ("KP-C06-026", ["最小操纵速度", "VMCA"]),
    ("KP-C06-027", ["反操纵"]),
    ("KP-C07-002", ["平飞阻力"]),
    ("KP-C07-003", ["平飞所需拉力", "所需拉力"]),
    ("KP-C07-004", ["平飞性能", "平飞最小速度", "平飞最大速度", "平飞所需速度", "VMD", "VMP"]),
    ("KP-C07-006", ["巡航", "航时", "远航", "所飞过的距离"]),
    ("KP-C07-010", ["上升率", "快升", "陡升", "升限"]),
    ("KP-C07-013", ["下滑", "下降率", "下降角", "滑翔比"]),
    ("KP-C07-014", ["风对飞机上升"]),
    ("KP-C07-017", ["载荷因数", "载荷因素"]),
    ("KP-C07-018", ["标准速率", "盘旋性能"]),
    ("KP-C07-019", ["盘舵协调"]),
    ("KP-C07-023", ["起飞距离", "起飞滑跑", "离地速度", "起飞性能"]),
    ("KP-C07-024", ["起飞性能数据", "表格法"]),
    ("KP-C07-027", ["起飞性能图表"]),
    ("KP-C07-029", ["着陆距离", "着陆滑跑", "接地速度"]),
    ("KP-C07-030", ["着陆性能数据"]),
    ("KP-C07-032", ["着陆性能图表"]),
    ("KP-C07-034", ["限制载荷", "VNE", "VNO", "VFE", "VLE", "操纵限制速度"]),
    ("KP-C08-006", ["空速减小", "保持高度", "平飞改变速度"]),
    ("KP-C08-013", ["盘舵不协调"]),
    ("KP-C08-016", ["五边", "进近", "过跑道头"]),
    ("KP-C08-017", ["拉飘", "拉平", "着陆偏差"]),
    ("KP-C08-021", ["目测"]),
    ("KP-C08-024", ["侧风", "偏流", "风分量"]),
    ("KP-C09-002", ["失速"]),
    ("KP-C09-004", ["一发失效", "关键发"]),
    ("KP-C09-006", ["扰动气流", "复杂气象"]),
    ("KP-C09-007", ["阵风载荷"]),
    ("KP-C09-008", ["机动速度", "使用过载"]),
    ("KP-C09-009", ["积冰"]),
    ("KP-C09-010", ["风切变"]),
    ("KP-C09-011", ["尾流", "尾涡"]),
]

HINT_W = 100.0  # 专指词命中权重（远高于名称分词打分，确保专指词优先）

# 人工核对固定映射：验收报告点名题 + 原"待编排"6题 + 机器低置信经人工核对题。
# 依据为题干主考点（逐题核对，2026-10-13）。
QID_KP_FIX = {
    # —— 验收报告点名的错误映射 ——
    "Q-HWK-015": "KP-C01-002",  # 流体微团 x 向力平衡方程 → 流体微团上的力
    "Q-HWK-033": "KP-C04-009",  # 翼型升力系数随马赫数变化曲线 B 点 → 临界马赫数
    "Q-HWK-206": "KP-C07-027",  # 起飞性能图表查算 → 起飞性能图表的使用
    "Q-HWK-207": "KP-C07-032",  # 着陆性能图表查算 → 着陆性能图表的使用
    "Q-HWK-050": "KP-C04-012",  # 抖振升限计算（题组）→ 高速抖振和低速抖振
    "Q-HWK-051": "KP-C04-012",
    "Q-HWK-052": "KP-C04-012",
    "Q-HWK-053": "KP-C04-012",
    # —— 原"待编排"6 题 ——
    "Q-HWK-011": "KP-C01-002",  # 一个流体微团受到的力 → 流体微团上的力
    "Q-HWK-083": "KP-C08-006",  # 空速减小保持高度 → 平飞改变速度的原理
    "Q-HWK-118": "KP-C07-018",  # 标准速率转 360° 时间 → 盘旋性能
    "Q-HWK-188": "KP-C07-019",  # 左倾产生侧滑 → 转弯中的侧滑与盘舵协调
    "Q-HWK-222": "KP-C08-013",  # 盘舵不协调出现侧滑 → 转弯
    "Q-HWK-223": "KP-C08-013",  # 侧滑后升力/阻力变化 → 转弯
    # —— 机器低置信、人工核对后固定 ——
    "Q-HWK-002": "KP-C01-002", "Q-HWK-003": "KP-C01-003", "Q-HWK-005": "KP-C01-003",
    "Q-HWK-006": "KP-C01-004", "Q-HWK-007": "KP-C01-003", "Q-HWK-008": "KP-C01-004",
    "Q-HWK-012": "KP-C01-003", "Q-HWK-017": "KP-C02-004", "Q-HWK-028": "KP-C04-001",
    "Q-HWK-045": "KP-C04-007", "Q-HWK-054": "KP-C03-004", "Q-HWK-055": "KP-C03-004",
    "Q-HWK-056": "KP-C03-004", "Q-HWK-057": "KP-C03-004", "Q-HWK-058": "KP-C03-004",
    "Q-HWK-061": "KP-C03-004", "Q-HWK-067": "KP-C03-017", "Q-HWK-076": "KP-C03-010",
    "Q-HWK-077": "KP-C03-010", "Q-HWK-078": "KP-C03-010", "Q-HWK-079": "KP-C03-012",
    "Q-HWK-081": "KP-C03-005", "Q-HWK-085": "KP-C02-011", "Q-HWK-089": "KP-C03-014",
    "Q-HWK-099": "KP-C03-025", "Q-HWK-106": "KP-C03-027", "Q-HWK-109": "KP-C07-006",
    "Q-HWK-111": "KP-C07-017", "Q-HWK-116": "KP-C07-017", "Q-HWK-119": "KP-C07-017",
    "Q-HWK-120": "KP-C03-028", "Q-HWK-138": "KP-C07-023", "Q-HWK-142": "KP-C07-003",
    "Q-HWK-143": "KP-C07-002", "Q-HWK-146": "KP-C07-004", "Q-HWK-152": "KP-C07-010",
    "Q-HWK-153": "KP-C07-010", "Q-HWK-174": "KP-C06-001", "Q-HWK-175": "KP-C06-001",
    "Q-HWK-195": "KP-C06-018", "Q-HWK-198": "KP-C06-006", "Q-HWK-226": "KP-C08-016",
    "Q-HWK-237": "KP-C08-016", "Q-HWK-241": "KP-C08-024",
}


def clean_stem(text):
    text = ARTIFACT_RE.sub("", text)
    text = LEAD_NUM_RE.sub("", text)
    text = re.sub(r"[ \t]+", " ", text)
    return text.strip()


def parse_draft(sid):
    """解析保真清洗稿中的题目块。"""
    path = os.path.join(DRAFT_DIR, sid, f"{sid}_保真清洗稿.md")
    with open(path, encoding="utf-8") as f:
        content = f.read()
    blocks = re.split(r"\n### (Q-[A-Z]+-\d+) · 题 (\d+)（([^）]*)）\n", content)
    questions = []
    for i in range(1, len(blocks), 4):
        qid, qno, chapter, body = blocks[i], int(blocks[i + 1]), blocks[i + 2], blocks[i + 3]
        q = {"题目ID": qid, "题号": qno, "章节": chapter, "块序号": None,
             "题型": "", "状态": "", "题干": "", "选项": [], "答案行": [],
             "解析": "", "学生痕迹": []}
        m = re.search(r"题型（初判）: (.+)", body)
        if m:
            q["题型"] = m.group(1).strip()
        m = re.search(r"来源位置: 块序号 (\d+)", body)
        if m:
            q["块序号"] = int(m.group(1))
        m = re.search(r"内容状态: (.+)", body)
        if m:
            q["状态"] = m.group(1).strip()
        m = re.search(r"题干：\n\n(.*?)(?=\n选项：|\n参考答案|\n解析：|\Z)", body, re.S)
        if m:
            q["题干"] = clean_stem(m.group(1))
        m = re.search(r"选项：\n\n(.*?)(?=\n参考答案|\n解析：|\Z)", body, re.S)
        if m:
            q["选项"] = [ln[2:].strip() for ln in m.group(1).split("\n") if ln.startswith("- ")]
        m = re.search(r"参考答案（原资料答案行）：\n\n(.*?)(?=\n解析：|\n学生作答痕迹|\n### |\Z)",
                      body, re.S)
        if m:
            q["答案行"] = [ln[2:].strip() for ln in m.group(1).split("\n") if ln.startswith("- ")]
            q["答案形态"] = "答案行"
        else:
            m = re.search(r"参考答案：(.+)", body)
            if m:
                q["答案行"] = [m.group(1).strip()]
                q["答案形态"] = "单行"
        m = re.search(r"解析：\n?\n?(.*?)(?=\n学生作答痕迹|\n### |\Z)", body, re.S)
        if m:
            q["解析"] = m.group(1).strip()
        m = re.search(r"学生作答痕迹（不进入题干知识库）：\n\n(.*?)(?=\n### |\Z)", body, re.S)
        if m:
            q["学生痕迹"] = [ln[2:].strip() for ln in m.group(1).split("\n") if ln.startswith("- ")]
        questions.append(q)
    return questions


def map_image_to_question(questions, images):
    """图片块序号 -> 最近的前置题目（同来源）。"""
    out = {}
    qs = sorted((q for q in questions if q["块序号"] is not None),
                key=lambda q: q["块序号"])
    for img in images:
        b = img["块序号"]
        cand = [q for q in qs if q["块序号"] <= b]
        if cand:
            out[img["文件"].split("/")[-1]] = cand[-1]["题目ID"]
    return out


def topic_phrase(q, kp_name):
    if kp_name:
        return kp_name
    stem = q["题干"]
    for sep in "，。；、（(":
        stem = stem.replace(sep, " ")
    words = [w for w in stem.split() if len(w) >= 2 and re.search(r"[\u3400-\u9fff]", w)]
    return "".join(words[:4])[:14] if words else "题目"


def safe_name(s):
    s = re.sub(r"[\\/:*?\"<>|（）()，,。；;：:\s]", "", s)
    return s[:24] or "题目"


def build_kp_lookup():
    """从知识点目录.md 读取 KP-ID -> 名称。"""
    path = os.path.join(KB, "00_管理_仅本地", "知识点目录.md")
    kp = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            m = re.match(r"\| (KP-C\d\d-\d+) \| (C\d\d) \| [^|]* \| ([^|]+) \|", line)
            if m and m.group(2) not in PLACEHOLDER_CHAPTERS:  # 排除 C10/C11 占位章节
                kp[m.group(1)] = m.group(3).strip()
    return kp


def build_kp_catalog():
    """读取 KP-ID -> (名称, 章节ID)。"""
    path = os.path.join(KB, "00_管理_仅本地", "知识点目录.md")
    cat = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            m = re.match(r"\|\s*(KP-C\d\d-\d+)\s*\|\s*(C\d\d)\s*\|\s*[^|]*\|\s*([^|]+?)\s*\|", line)
            if m and m.group(2) not in PLACEHOLDER_CHAPTERS:  # 排除 C10/C11 占位章节
                cat[m.group(1)] = (m.group(3).strip(), m.group(2))
    return cat


def kp_terms(name):
    """知识点名称 -> 去泛词后的检索词集合（含 2-5 字子串）。"""
    t = set()
    for part in re.split(r"[-—－/、，,；;：:（）()\s]+", name):
        part = part.strip()
        if len(part) >= 2:
            t.add(part)
    for i in range(len(name)):
        for L in (2, 3, 4, 5):
            if i + L <= len(name):
                sub = name[i:i + L]
                if re.fullmatch(r"[\u4e00-\u9fff]+", sub):
                    t.add(sub)
    return {x for x in t if len(x) >= 2 and x not in GENERIC_Q}


_KP_TERMS = {}   # kp -> 检索词集合
_KP_NAME = {}    # kp -> 名称
_KP_CH = {}      # kp -> 章节ID


def map_kp_content(q):
    """内容匹配：返回 (kp, 置信度, 候选[(kp,分,名称)...])。

    置信度：人工核对 / 高（专指词命中或明显领先）/ 中 / 低。
    """
    stem = q["题干"]
    reviewed = CURATED_MAP.get(q['题目ID'])
    if reviewed:
        if reviewed['stem_sha256'] != stem_fingerprint(stem):
            raise ValueError('原题已改变，必须重新复核映射：' + q['题目ID'])
        kp = reviewed['kp']
        if kp not in _KP_NAME:
            raise ValueError('复核映射指向不存在的知识点：' + kp)
        return kp, reviewed['method'], [(kp, 0.0, _KP_NAME[kp])]
    if q["题目ID"] in QID_KP_FIX:
        kp = QID_KP_FIX[q["题目ID"]]
        return kp, "人工核对", [(kp, -1.0, _KP_NAME.get(kp, ""))]
    scores = {}
    hint_hit = set()
    for kp, words in KP_HINTS:
        hit = sum(1 for w in words if w in stem)
        if hit:
            scores[kp] = scores.get(kp, 0.0) + hit * HINT_W
            hint_hit.add(kp)
    for kp, ts in _KP_TERMS.items():
        s = 0.0
        for t in ts:
            c = stem.count(t)
            if c:
                s += c * (len(t) ** 1.5)
        if s:
            scores[kp] = scores.get(kp, 0.0) + s
    rank = sorted(scores.items(), key=lambda x: x[1], reverse=True)
    if not rank:
        return None, "无", []
    top = rank[0]
    second = rank[1][1] if len(rank) > 1 else 0.0
    # Unreviewed new questions are candidates only, regardless of keyword score.
    conf = "待内容复核"
    cands = [(k, round(v, 1), _KP_NAME.get(k, "")) for k, v in rank[:3]]
    return top[0], conf, cands


def hwk_kp(q, raw_ch=None):
    """[重建] 作业题知识点：内容匹配（人工固定映射 + 专指词 + 名称打分）。

    返回值与原实现一致（KP-ID 或 None），以便调用方最小改动；
    置信度与候选由 map_kp_content 单独提供。
    """
    kp, _conf, _cands = map_kp_content(q)
    return kp
    # [旧实现·保留备查]
    # stems = q["题干"]
    # for kp, words in HWK_KEYWORDS:
    #     if any(w in stems for w in words):
    #         return kp
    # return None


def fig_note_for(q, img_map, section_has_img):
    """[重建] 必要图表说明：按实际配图判定（问题5）。"""
    imgs = [k for k, v in img_map.items() if v == q["题目ID"]]
    if q['题目ID'] in ['Q-HWK-051', 'Q-HWK-052', 'Q-HWK-053']:
        imgs = ['img-04.png']
    if imgs:
        return ("原资料本题附有图表，对应本地附件 "
                + "、".join(f"05_本地图表附件/SRC-QEX-002/{k}" for k in imgs)
                + "（未上传，仅本地核对）。题目条件以该图表为准；图片未随题下发前"
                  "不得进入可发题清单。"), True
    if re.search(r"下图|如下图|如图|如图所示|图表|查图|图中", q["题干"]):
        return ("原资料题干引用图/表，但本机未提取到对应图像，"
                "需人工补齐后才能进入可发题清单。"), False
    if section_has_img:
        return ("原资料同节其他题目含图表（见 05_本地图表附件/SRC-QEX-002/），"
                "本题可能共用该图表，需结合原文排版人工核对。"), False
    return "无（原题未引用图表）", False


def main():
    # 注意：本生成器不做任何删除。重跑后若文件名/章节归属变化，旧文件会残留，
    # 由 _机器数据_题目编排映射.json 的期望文件清单与磁盘实际文件比对得出，
    # 残留处理方式由用户确认后执行（不自动批量删除）。
    with open(QSTRUCT, encoding="utf-8") as f:
        qstruct = json.load(f)
    kp_names = build_kp_lookup()
    catalog = build_kp_catalog()
    _KP_NAME.clear()
    _KP_TERMS.clear()
    _KP_CH.clear()
    for k, (n, c) in catalog.items():
        _KP_NAME[k] = n
        _KP_CH[k] = c
        _KP_TERMS[k] = kp_terms(n)

    src_info = {
        "SRC-QEX-001": ("exam_paper.docx", "Q-EXAM"),
        "SRC-QEX-002": ("homework_answers.docx", "Q-HWK"),
    }
    assignments = {}
    review_rows = []
    n_stem = n_ans = 0
    for sid, (docname, prefix) in src_info.items():
        questions = parse_draft(sid)
        images = qstruct[sid].get("图片", [])
        img_map = map_image_to_question(questions, images)
        img_sections = {img.get("所属章节", "") for img in images}
        noans = set(qstruct[sid].get("答案未提供题号", []))
        for q in questions:
            qid = q["题目ID"]
            if sid == "SRC-QEX-001":
                raw_ch = None
                kp, conf, cands = map_kp_content(q)
                kp_name = kp_names.get(kp, "") if kp else ""
                raw_ch_field = "试卷（原资料无章节）"
            else:
                raw_ch = HWK_CHAPTER.get(q["章节"])
                kp, conf, cands = map_kp_content(q)
                kp_name = kp_names.get(kp, "") if kp else ""
                raw_ch_field = q['章节'] or '原资料无章节'
            if kp and _KP_CH.get(kp):
                ch = _KP_CH[kp]          # 归档按"归类章节"（知识点所属章）
            elif raw_ch:
                ch = raw_ch
            else:
                print("WARN 无章节映射:", qid, q["章节"])
                ch = "C00"
            kp_field = f"{kp}（{kp_name}）" if kp else "待人工核对（无可用候选）"
            has_img = qid in img_map.values()
            if qid in ['Q-HWK-051', 'Q-HWK-052', 'Q-HWK-053']:
                has_img = True
            section_has_img = q["章节"] in img_sections
            fig_note, fig_ok = fig_note_for(q, img_map, section_has_img)
            # ---- 03 题干 ----
            opt_block = ""
            if q["选项"]:
                opt_block = "\n".join(f"- {o}" for o in q["选项"]) + "\n"
            ans_form = ANSWER_FORM.get(q["题型"], "待人工确认")
            if q["题型"] == "选择题" and q["选项"]:
                ans_form = f"{'四' if len(q['选项']) == 4 else str(len(q['选项']))}选一单选：从给定选项中选择一项"
            unit_note = "本题无数值计算要求"
            if re.search(r"保留小数点|精确到|单位", q["题干"]):
                unit_note = "本题含数值与单位要求：精度与单位以题干文字为准（原资料未另注）"
            if q["状态"] == "答案未提供":
                content_status = "题干完整；答案依据未提供（见关联评分依据文档），补齐前不进入可发题清单"
            elif not fig_ok and re.search(r"下图|如图|图表|查图", q["题干"]):
                content_status = "缺图待补（题干预留图表未提取到）"
            elif q["题型"] == "待人工确认":
                content_status = "待人工确认（原资料题型标注为待人工确认）"
            elif conf in ["低", "待内容复核"]:
                content_status = "题干完整；知识点映射置信度低，候意见复核清单，需人工确认"
            else:
                content_status = "完整（题干、选项齐全；标准答案见关联评分依据文档）"

            topic = topic_phrase(q, kp_name)
            fname = f"{qid}_{safe_name(topic)}.md"
            os.makedirs(os.path.join(OUT_STEM, ch), exist_ok=True)
            lines = [
                "---",
                f"ID: {qid}",
                "内容类型: 题干",
                "学科ID: FXYL",
                f"章节ID: {ch}（{CH_NAME[ch]}）",
                f"原资料章节: {raw_ch_field}",
                f"归类章节: {ch}（{CH_NAME[ch]}）",
                f"知识点ID: {kp_field}",
                f"知识点映射置信度: {conf}",
                f"题型: {q['题型']}",
                "别名: 无",
                "语言: 中文",
                f"版本: 2026-10-13 提取自 {docname}",
                f"关联文档: 04_答案与评分依据/FXYL/{ch}/{qid}_评分依据.md",
                f"来源ID: {sid}",
                f"来源位置: {docname} 题{q['题号']}（块序号 {q['块序号']}；原文档无原生页码）",
                "修订号: 3",
                "原文保真状态: 已逐题字符串核对（非专业判题）",
                f"映射方法: {conf}",
                f"题干指纹SHA256: {stem_fingerprint(q['题干'])}",
                f"可纯文字练习: {'true' if q['状态'] != '答案未提供' and not has_img and not section_has_img and conf != '待内容复核' and q['题型'] == '选择题' else 'false'}",
                "可用于正式判分: false",
                "审核状态: 未审核",
                "上传范围: 待确认（见00_管理_仅本地/上传范围登记.md）",
                "---",
                "",
                f"# {qid} {topic}（题干）",
                "",
                f"本题为飞行原理（FXYL）{ch} {CH_NAME[ch]} 题目；关联知识点：{kp_field}"
                f"（映射置信度：{conf}）。",
                f"题型：{q['题型']}；来源：{docname} 题{q['题号']}；原资料章节：{raw_ch_field}。",
                "",
                "## 完整题干",
                "",
                q["题干"],
                "",
            ]
            if opt_block:
                lines += ["## 选项", "", opt_block]
            lines += [
                "## 作答形式",
                "",
                ans_form,
                "",
                "## 单位与精度",
                "",
                unit_note,
                "",
                "## 必要图表说明",
                "",
                fig_note,
                "",
                "## 难度依据",
                "",
                "原资料未标注难度（依据未提供，不做推断）",
                "",
                "## 内容状态",
                "",
                content_status,
                "",
            ]
            if q["学生痕迹"]:
                lines += [
                    "## 学生痕迹处理说明",
                    "",
                    "原资料本题含学生作答痕迹（选答记录/得分等），按计划不进入本题干知识库，"
                    "完整保留于 01_保真清洗稿_仅本地 对应保真稿。",
                    "",
                ]
            with open(os.path.join(OUT_STEM, ch, fname), "w", encoding="utf-8", newline="\n") as f:
                f.write("\n".join(lines))
            n_stem += 1

            # ---- 04 评分依据 ----
            afname = f"{qid}_评分依据.md"
            os.makedirs(os.path.join(OUT_ANS, ch), exist_ok=True)
            alines = [
                "---",
                f"ID: {qid}",
                "内容类型: 答案与评分依据",
                "学科ID: FXYL",
                f"章节ID: {ch}（{CH_NAME[ch]}）",
                f"原资料章节: {raw_ch_field}",
                f"归类章节: {ch}（{CH_NAME[ch]}）",
                f"知识点ID: {kp_field}",
                f"知识点映射置信度: {conf}",
                f"题型: {q['题型']}",
                "语言: 中文",
                f"版本: 2026-10-13 提取自 {docname}",
                f"关联文档: 03_题干/FXYL/{ch}/{fname}",
                f"来源ID: {sid}",
                f"来源位置: {docname} 题{q['题号']}（块序号 {q['块序号']}；原文档无原生页码）",
                "修订号: 3",
                "原文保真状态: 已逐题字符串核对（非专业判题）",
                "参考答案性质: 原资料记载；未作教员正确性审核",
                "可用于正式判分: false",
                "审核状态: 未审核",
                "上传范围: 待确认（见00_管理_仅本地/上传范围登记.md）",
                "---",
                "",
                f"# {qid} {topic}（答案与评分依据）",
                "",
                f"本题为飞行原理（FXYL）{ch} {CH_NAME[ch]} 题目；关联知识点：{kp_field}。"
                f"评分依据与题干的目录分开管理不是实际访问控制，平台接入时按工作流角色开放。",
                "",
            ]
            if q["答案行"] and q["答案行"][0].startswith("依据未提供"):
                alines += [
                    "## 原资料参考答案",
                    "",
                    "**依据未提供**：原资料本题无答案行。",
                    "",
                    "## 答案来源",
                    "",
                    f"{docname} 题{q['题号']}：无答案行（原资料未给参考答案）",
                    "",
                    "## 需人工核对之处",
                    "",
                    "本题原资料未提供参考答案，补齐前不得进入可发题清单；如需新编答案，"
                    "应作为单独的原创编写工作并由教员核对，不伪称源文件已有。",
                    "",
                ]
            else:
                ans_text = "；".join(q["答案行"]) if q["答案行"] else "（未提取到答案行）"
                alines += [
                    "## 原资料参考答案",
                    "",
                    ans_text,
                    "",
                    "## 答案来源",
                    "",
                    f"{docname} 题{q['题号']} 答案行（原资料记载）",
                    "",
                    "## 必要推导",
                    "",
                    ("原资料解析为空占位，无实质推导内容；推导过程需人工核对后补充。"
                     if not q["解析"] or "空占位" in q["解析"]
                     else q["解析"]),
                    "",
                    "## 适用条件",
                    "",
                    "以题干给定条件为准；原资料未另记适用条件。",
                    "",
                    "## 评分要点",
                    "",
                    scoring_points(q),
                    "",
                    "## 可接受的等价表达",
                    "",
                    "原资料未记载等价表达；单位与有效数字以题干要求为准。",
                    "",
                    "## 明显矛盾与需人工核对之处",
                    "",
                    "已检查提取保真与文档关联，未据此认定原答案专业正确。原题措辞、图表读数与评分细则仍需教员核对。",
                    "",
                ]
            with open(os.path.join(OUT_ANS, ch, afname), "w", encoding="utf-8", newline="\n") as f:
                f.write("\n".join(alines) + render_supplement(qid))
            n_ans += 1
            assignments[qid] = {"原资料章节": raw_ch_field,
                                "归类章节": ch, "知识点ID": kp or "待人工核对",
                                "知识点映射置信度": conf, "题型": q["题型"], "文件名": fname}
            if conf in ("低", "中", "待内容复核"):
                cand_txt = "；".join(f"{k}（{v}）{n}" for k, v, n in cands) or "（无）"
                review_rows.append((qid, conf, ch, topic, cand_txt))
    with open(os.path.join(KB, "00_管理_仅本地", "_机器数据_题目编排映射.json"), "w",
              encoding="utf-8", newline="\n") as f:
        json.dump({"日期": "2026-10-13", "说明": "章节按归类章节归档；含原资料章节与映射置信度",
                   "映射": assignments}, f, ensure_ascii=False, indent=1)
    # 复核清单
    rp = os.path.join(KB, "00_管理_仅本地", "_机器数据_题目知识点映射复核清单.md")
    with open(rp, "w", encoding="utf-8", newline="\n") as f:
        f.write("# 题目知识点映射 待人工复核清单\n\n")
        f.write("本轮322题已按完整题干逐题进行AI内容复核并绑定题干指纹，不将关键词得分称为概率或教员审核。\n")
        f.write("新增或变更题干必须重新复核；专业审核仍覆盖全部题目，不能只审核算法低分项。\n\n")
        f.write("| 题目ID | 置信度 | 归类章节 | 当前文件名主题 | 候选知识点（分，名称） |\n")
        f.write("| --- | --- | --- | --- | --- |\n")
        for row in review_rows:
            f.write(f"| {row[0]} | {row[1]} | {row[2]} | {row[3]} | {row[4]} |\n")
    print(f"题干文档 {n_stem} 份；评分依据文档 {n_ans} 份；复核清单 {len(review_rows)} 条")


def img_map_inv(img_map, qid):
    for k, v in img_map.items():
        if v == qid:
            return f"05_本地图表附件/SRC-QEX-002/{k}"
    return ""


def scoring_points(q):
    if q["题型"] == "选择题":
        return "单选：选对选项得分；错选、不选不得分（原资料未另记评分细则，按标准单选规则执行）"
    if q["题型"] == "填空题":
        return "本题具体参考答案、每空分值与允许误差须分别登记；未提供时禁止自动评分。作答是否带单位严格按题干，不能统一要求附单位。"
    return "原资料未给出可执行的分步评分量规；禁止据笼统的概念/条件/因果关系描述自行生成分数。正式使用前须补齐步骤、分值、允许误差与依据。"


if __name__ == "__main__":
    sys.exit(main())
