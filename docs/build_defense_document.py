from pathlib import Path
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT

ROOT = Path(r'D:\yun_duo')
OUT = ROOT / 'docs' / '飞问项目创新说明与答辩准备.docx'
doc = Document()
sec = doc.sections[0]
sec.page_width, sec.page_height = Inches(8.5), Inches(11)
sec.top_margin, sec.bottom_margin = Inches(.72), Inches(.68)
sec.left_margin = sec.right_margin = Inches(.8)
sec.header_distance = sec.footer_distance = Inches(.3)

def font(style, size, bold=False):
    s = doc.styles[style]
    s.font.name = 'Microsoft YaHei'
    s.font.size = Pt(size)
    s.font.bold = bold
    s.font.color.rgb = RGBColor(0, 0, 0)
    s.element.get_or_add_rPr().rFonts.set(qn('w:eastAsia'), 'Microsoft YaHei')
    s.paragraph_format.space_after = Pt(6)
    s.paragraph_format.line_spacing = 1.23

font('Normal', 10.5)
font('Title', 22, True)
font('Subtitle', 10.5)
font('Heading 1', 16, True)
font('Heading 2', 12, True)
for name in ['Heading 1', 'Heading 2']:
    doc.styles[name].paragraph_format.space_before = Pt(10)
    doc.styles[name].paragraph_format.keep_with_next = True

header = sec.header.paragraphs[0]
header.text = '飞问  AI＋软件创新答辩准备'
header.runs[0].font.size = Pt(9)
header.runs[0].font.color.rgb = RGBColor(0, 0, 0)
footer = sec.footer.paragraphs[0]
footer.alignment = WD_ALIGN_PARAGRAPH.RIGHT
footer.add_run('第 ')
field = OxmlElement('w:fldSimple'); field.set(qn('w:instr'), 'PAGE')
footer._p.append(field)
footer.add_run(' 页')
for r in footer.runs: r.font.size = Pt(9)

def p(text, bold=False):
    para = doc.add_paragraph()
    para.add_run(text).bold = bold
    para.paragraph_format.widow_control = True
    return para

def h(text, level=1): doc.add_heading(text, level)
def page(): doc.add_page_break()
def table(headers, rows, widths):
    for row in rows:
        h(row[0], 2)
        for label, value in zip(headers[1:], row[1:]):
            p(label + '：' + value)
    return
    t = doc.add_table(rows=1, cols=len(headers))
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    for c, width in zip(t.columns, widths): c.width = Inches(width)
    for i, label in enumerate(headers): t.rows[0].cells[i].text = label
    for row in rows:
        cells = t.add_row().cells
        for i, value in enumerate(row): cells[i].text = value
    for ri, row in enumerate(t.rows):
        trpr = row._tr.get_or_add_trPr()
        cant = OxmlElement('w:cantSplit'); trpr.append(cant)
        if ri == 0:
            repeat = OxmlElement('w:tblHeader'); trpr.append(repeat)
        for ci, cell in enumerate(row.cells):
            cell.width = Inches(widths[ci])
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            props = cell._tc.get_or_add_tcPr()
            borders = OxmlElement('w:tcBorders')
            for side in ['top', 'left', 'bottom', 'right']:
                edge = OxmlElement('w:' + side)
                for k, v in [('val', 'single'), ('sz', '4'), ('color', 'D9D9D9')]: edge.set(qn('w:' + k), v)
                borders.append(edge)
            props.append(borders)
            margins = OxmlElement('w:tcMar')
            for side in ['top', 'bottom', 'left', 'right']:
                el = OxmlElement('w:' + side); el.set(qn('w:w'), '90'); el.set(qn('w:type'), 'dxa'); margins.append(el)
            props.append(margins)
            shade = OxmlElement('w:shd'); shade.set(qn('w:fill'), 'E5EDF4' if ri == 0 else 'FFFFFF'); props.append(shade)
            for para in cell.paragraphs:
                para.paragraph_format.space_after = Pt(2)
                para.paragraph_format.line_spacing = 1.13
                for run in para.runs:
                    run.font.size = Pt(9.5); run.bold = ri == 0
    doc.add_paragraph().paragraph_format.space_after = Pt(0)

doc.add_heading('飞问项目创新说明与答辩准备', 0)
p('AIC 算法创新赛道 AI＋软件创新  |  整理日期 2026年10月12日')
p('本文整理项目定位、对评委的解释、可核实工具能力与教学工作流设计。核心主张是：将专业 AI 能力接入民航学生的真实做题过程，降低组织 AI 学习的负担。项目优势应由实际实现与比较证据支持。')
h('一  向评委补充说明', 1)
p('评委老师您好：')
p('感谢您在答辩中提出的意见。我们复盘后认识到，本次展示没有充分呈现飞问的完整软件能力，也没有清楚说明 AI 与民航学习业务之间的结合方式，导致作品容易被理解为知识库问答加题库。我们希望补充说明项目的定位与技术贡献。')
p('飞问参加的是算法创新赛道中的 AI＋软件创新赛题。我们的工作，是围绕民航学生的练习、理解、纠错和复习任务，将专业 AI 能力转化为可直接使用的软件产品。')
p('我们围绕专业资料清洗与向量化、Agent 框架、题库和学习记录开展建设，并将自有 MCP 服务、业务插件和教学智能体集成到软件中。以做题答疑为例，学生点击“去问云朵”，就能带着当前题目与作答背景进入讲解，减少重新拍题、复制内容和说明背景的操作。')
p('通用 Agent 可以通过配置进行引导式教学。飞问希望将这些教学要求落实为产品行为，让学生从“这道题我不会”出发，就能获得有步骤的帮助，无需先掌握提示词设计，也无需自行组织多个工具和学习记录。')
p('我们认为值得评价的贡献，是专业上下文组织、模型与确定性工具协同，以及教学能力和学习业务的结合。MCP、插件与工作流是实现手段，其数量本身不代表创新程度。')
p('我们认可，通用工具通过接入和开发，也可能实现类似能力。因此，需要通过同等条件下的任务对照和真实用户验证，说明飞问对操作负担、任务完成质量和学习效果的实际贡献。本次展示未能充分说明这些内容，我们将以完整演示和可核验结果改进表达。')

page()
h('二  赛道定位与创新主张')
p('AIC 官方赛题鼓励 AI 算法的工程化落地，认可功能、体验和架构方面的创新。因此，使用外部基础模型不排除软件创新；但符合赛题范围，并不等于创新程度已经获得证明。')
p('现阶段宜将飞问定位为面向民航理论学习的 AI 软件应用。自研业务逻辑、专业工具与教学流程可以形成贡献；是否构成算法方法创新，需要另外说明方法改进、基线与可复现实验。')
table(['创新主张', '具体工作', '应补的证明'], [
('学习上下文适配', '题目与作答背景直接进入答疑，减少学生重新描述', '对比有无上下文的讲解质量与操作步骤'),
('教学交互设计', '针对直接解析和引导思考设计交互策略', '记录真实输出，验证提示层级与学生独立作答'),
('专业工具协同', '计算、判分和统计由可检查的业务逻辑承担', '工具正确性、异常处理及实际调用证据'),
('连续学习体验', '将做题、答疑、错题与复习组织到同一软件', '完整流程演示与真实使用反馈')
], [1.25, 2.85, 2.8])
h('三  MCP 与插件能力')
table(['组件', '本机源码可确认的能力'], [
('飞行原理计算 MCP', '马赫数、升力关系、载荷因数与失速速度关系计算；单位与参数校验；返回公式、结果和假设。'),
('学习诊断 MCP', '依据知识点首次作答汇总，区分待补测、重点支持、巩固和复查，给出练习数量建议。属于规则诊断。'),
('原创练习与判分插件', '三个知识点的基础与迁移模板；参数化出题、服务端数值判分、解析及待验证错因。'),
('学习档案插件', '依据登录身份或短期只读授权，读取本人学习概览与答题趋势。')
], [1.7, 5.2])
p('需要区分：公式和协议本身不是原创算法；自主工作在工具实现、教学模板、规则与业务适配。本机原创练习插件未写入正式学习记录；学习档案统计可能包含重复作答，不能直接充当诊断所需的首次作答统计。完整版本如已补齐，应以相应证据更新。')

page()
h('四  理解验证工作流设计')
p('本节为新设计方案，尚不作为已实现成果。目标是持续收集理解证据，而非直接给学生贴上“猜对”或“真正理解”的标签。')
table(['环节', '教学动作', '证据与分支'], [
('首次作答', '记录原始答案、是否已看解析及提示使用情况；可选询问把握程度。', '答对仅代表本题正确；自信程度只作辅助。'),
('关键理由', '提出一个针对概念的短问题，支持选择、公式或口头解释。', '检查概念，不以表达流畅代替理解。'),
('分级提示', '依次给出条件提醒、关系提醒和局部步骤提示。', '记录帮助程度；提示后正确与独立正确分开。'),
('独立变式', '改变数值、求解方向或适用条件，让学生独立作答。', '检查应用；仅换数字不能充分证明迁移。'),
('延迟复查', '在后续复习中安排未见过的相关题。', '收集保持证据；当场正确不等于长期掌握。'),
('更新建议', '根据证据决定补讲、巩固或后续复查。', '不足时保持待验证，允许学生纠正判断。')
], [1, 3.05, 2.85])
h('马赫数教学示例', 2)
p('学生原题答对后，云朵询问：“计算前，这两个速度的单位需要怎么处理？”如果回答不清楚，先给单位提示，再让学生尝试。随后生成已知马赫数与当地声速、反求真空速的题目，最后追问：“如果给的是地速，还能直接代入吗？”')
p('原题正确说明本题答对；理由正确提供概念证据；无提示完成反向题提供应用证据；延迟新题正确提供保持证据。模型对解释的评价不确定时，应继续追问，不强行认定掌握。')
h('实施需要补充的能力', 2)
p('复用计算与原创练习工具，新增或扩展提示使用、解析展示、独立作答、理由评价和复查结果记录。由业务后端保存原始事件，教学工作流据此选择下一步。现有诊断 MCP 仅接收答题数和正确数，需要扩展后才能表达上述证据。')
p('学生说“懂了”、回答很快或看解析后重做正确，都不能单独作为掌握依据。初版判断规则应公开说明，并通过专业审核与用户测试校准。')

page()
h('五  严格评委六问与回答准备')
questions = [
('微调模型究竟做到哪一步', '回答基础模型、微调方法、数据来源和规模、当前训练状态，以及独立测试结果。说明为什么仅靠提示词或检索不足。微调不自动构成算法创新；尚未完成时应说明为研发内容。'),
('同等条件下通用 Agent 还能否做到', '承认同样数据与开发投入下可能实现。选一道具体学习任务，比较双方操作、上下文获取与后续记录。没有实测时，只主张已完成的产品交付，不声称性能领先。'),
('MCP 和插件的核心贡献是什么', '挑最强工具说明输入、处理逻辑、输出、异常和自主开发内容。说明工具怎样提高任务可靠性；接口包装和工具数量不能单独证明创新。'),
('如何区分答对和理解', '按首次作答、理由追问、提示、独立变式和延迟复查收集证据。本节方案尚待实现；现有模式选择和规则统计不能直接表述为已完成的自适应教学。'),
('有什么证据说明学生学会了', '分别说明软件正确性、使用体验与教学效果证据。测试通过证明可运行，反馈证明感受；保持和迁移需要延迟复测与新题验证。没有教学实验就明确说明。'),
('只能选一个核心贡献会选什么', '优先选择最成熟且有证据的机制。解释删除后损失的具体能力，并保留其他条件进行对照。不能仅用“删掉 Agent 就不能聊天”证明深度融合。')
]
for i, (title, body) in enumerate(questions, 1):
    h(str(i) + '  ' + title, 2)
    p(body)
h('核心贡献建议表达', 2)
p('云朵接住学生在练习中暴露的具体困难，直接获得当前题目与作答背景，调用专业工具辅助讲解，并由教学流程组织后续学习。其价值在于降低学生搬运背景、组织提问和安排检验的负担。理解验证的完整流程，须在实现与验证后再写成成果。')

page()
h('六  证据边界与定稿清单')
p('本文依据本轮沟通及本机代码整理。本机并非完整项目，不能据此否定其他版本的能力；完整版本新增能力也需要相应材料，不能默认全部已验收。')
table(['信息状态', '本次整理内容', '定稿要求'], [
('团队补充', '较成熟的软件；知识库清洗与向量化；Agent 框架与题库集成；做题后进入云朵。', '补完整版本演示、架构及相关记录。'),
('本机可核实', '两个独立 MCP、原创练习插件、学习档案插件及其逻辑。', '确认参赛版本实际调用和端到端集成状态。'),
('待补信息', '微调模型的完成状态、数据、方法、模型产物和对比结果。', '补训练与评测证据，再确定表述强度。'),
('新设计方案', '基于理由、提示、变式和延迟复查的理解验证流程。', '完成开发与验证前，保留方案标识。'),
('尚无充分证据', '专业准确率领先、学习成绩提升、优于通用 Agent 等比较结论。', '开展同等条件对照，披露样本与限制。')
], [1.15, 3.25, 2.5])
h('建议优先准备的材料', 2)
p('一条真实流程录屏：原题作答 → 去问云朵 → 携带上下文讲解 → 工具调用 → 错题或复习记录。尚未接通的步骤不拼接为完整实测。')
p('一组同等条件对照：固定模型与资料，比较通用使用方式、带上下文版本和完整软件流程；记录操作步骤、完成时间、任务正确性与人工干预。')
p('一份教学验证方案：区分独立作答和提示后作答，用未见过的相关题及延迟复测观察表现，不将目标指标写成实测结果。')
h('资料依据', 2)
p('AIC 官方 AI＋软件创新赛题与评分规则\nhttps://www.aicomp.cn/tracks/tracks-2/3792.html')
p('本机核对路径\ntools/flight-principles-mcp/src/calculations.js\ntools/flight-principles-mcp/src/diagnosis.js\ntools/original-practice-plugin/src/practice.js\ntools/learning-records-plugin/README.md\n项目说明.md')
p('表述原则：不把标准 SM-2、向量化或 MCP 协议本身写成原创算法；不把统计正确率直接写成掌握概率；不将后续新增成果倒推为早期答辩版本已有能力。')

doc.core_properties.title = '飞问项目创新说明与答辩准备'
doc.core_properties.subject = 'AIC AI＋软件创新项目定位 工具能力与教学工作流设计'
doc.core_properties.author = '飞问项目团队'
doc.save(OUT)
print(OUT)
