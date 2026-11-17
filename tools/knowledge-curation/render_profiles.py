from pathlib import Path
import re,yaml
from knowledge_profiles import PROFILES

ROOT=Path(__file__).resolve().parents[2]
ALIASES={
'01-003':['Density','Pressure','Temperature','完全气体状态方程','空气变热与密度变化条件'],
'02-001':['Euler hydrostatic equation','静压梯度','哈密顿算子'],
'02-004':['Eulerian','Lagrangian','流线与迹线'],
'02-006':['Vorticity','Circulation','涡量','环量'],
'02-007':['Continuity','质量流率','质量守恒'],
'02-008':['Bernoulli','总压','动压','静压'],
'02-009':['Pitot-static','皮托静压系统'],
'02-010':['IAS','CAS','EAS','TAS','GS','指示空速','校准空速','当量空速','真空速','地速'],
'02-011':['Boundary layer','层流','湍流','转捩','分离'],
'03-001':['Airframe','飞机五大组成部分'],
'03-002':['Flight instruments','六个基本飞行仪表'],
'03-004':['Airfoil','Aspect ratio','翼型','展弦比','梢根比'],
'03-005':['Angle of attack','AOA','迎角与姿态角'],
'03-011':['Lift equation','升力计算','动压'], '03-012':['Lift coefficient','C_L','升力系数'],
'03-013':['Kutta–Joukowski','单位展长升力'],
'03-022':['Induced drag','翼尖涡','下洗'],
'03-024':['Lift-to-drag ratio','L/D','最大升阻比'], '03-025':['Polar','有利迎角','最小阻力迎角'],
'03-026':['Ground effect'], '03-027':['Slat','前缘增升装置'], '03-028':['Flap','后缘增升装置'],
'04-002':['Mach','M','声速','飞行马赫数','局部马赫数'], '04-005':['Compressibility','马赫数与压缩性'],
'04-004':['Shock wave','Expansion wave','正激波','斜激波'],
'04-009':['Critical Mach','M_cr','临界马赫数与阻力发散马赫数'],
'04-012':['Buffet','抖振升限','抖振边界'],
'05-003':['Propeller thrust','拉力与速度'], '05-008':['Propeller efficiency','轴功率','有效功率'],
'05-009':['Gyroscopic precession'], '05-012':['P-factor'],
'06-007':['Static stability','静稳定性与动稳定性'],
'06-008':['Damping','阻尼与恢复力矩'],
'06-009':['Longitudinal stability','重心与焦点'],
'06-015':['Dutch roll','荷兰滚','飘摆'], '06-016':['Spiral mode','螺旋模态'],
'06-026':['VMCA','最小操纵速度'], '07-001':['Level flight','升力与重量','平飞速度翻倍升力是否四倍'],
'07-003':['Power required','VMD','VMP','剩余拉力','剩余功率'],
'07-006':['Range','Endurance','远航','久航','航程','航时'],
'07-010':['Vx','Vy','ROC','陡升','快升','理论升限','实用升限'],
'07-013':['Glide','滑翔比','最小下沉率'], '07-015':['Emergency descent','应急下降'],
'07-017':['Load factor','n','载荷因数与坡度','失速速度与载荷因数'],
'07-018':['Turn radius','Turn rate','转弯半径','转弯率'],
'07-025':['Linear interpolation'], '07-034':['VA','VNE','VNO','VFE','VLE','速度限制'],
'08-025':['Headwind','Crosswind','逆风分量','侧风分量'],
'09-002':['Stall','临界迎角','失速速度'], '09-004':['Critical engine','关键发动机'],
'09-008':['V-n diagram','限制载荷因数','极限载荷因数'],
'09-010':['Wind shear','低空风切变'], '09-011':['Wake turbulence','尾涡'],
}
RELATIONS={
'03-011':['03-012','07-001','09-002'], '03-012':['03-011','03-014','08-006'],
'02-007':['02-008'], '02-008':['02-007','02-009'], '02-009':['02-010','09-009'],
'02-010':['04-002','08-025'], '04-002':['02-010','04-009'],
'04-009':['04-002','04-012'], '06-007':['06-008'], '06-015':['06-014','06-016'],
'07-001':['03-011','07-003','08-006'], '07-017':['07-018','09-002'],
'07-003':['07-006','07-010'], '07-014':['08-025','09-010'],
'07-025':['07-024','07-030'], '08-025':['02-010','08-019'],
'09-001':['09-002','09-003','06-016'], '09-008':['09-002','07-034'],
}

def render(gen,kpid,ch,oldno,name,ch_name):
    profile=PROFILES[kpid]
    if kpid=='KP-C08-029':name,oldno='180度定点无功率进近','8.8'
    source_pages=profile['sources']
    if not source_pages:
        hits,_=gen.search(ch,name,max_passages=3)
        source_pages=list(dict.fromkeys((x[1],x[2]) for x in hits))
    if not source_pages:
        # Fail closed: do not attach unrelated sources to make a file look complete.
        raise ValueError('没有可核对的来源，停止生成：'+kpid)
    citations=[]
    for sid,page in source_pages:
        if page not in gen.load_corpus(sid):raise ValueError(f'引用不存在：{sid}/{page}')
        citations.append(f'【来源: {sid} 第{page}页】')
    key=kpid.removeprefix('KP-C')
    aliases=ALIASES.get(key,[name])
    limits='专题范围受限（中国风洞历史资料未齐）' if key=='03-007' else '已编排（未专业审核）'
    metadata={'ID':kpid,'内容类型':'知识点','学科ID':'FXYL','章节ID':ch,'章节名称':ch_name,'知识点ID':kpid,
       '原编号':oldno,'别名':aliases,'来源ID':list(dict.fromkeys(s for s,p in source_pages)),
       '来源位置':[{'来源ID':s,'PDF物理页':p} for s,p in source_pages],
       '语言':'中文','版本':'2026-10-13 本地资料重编','修订号':3,'审核状态':'未审核',
       '编写方式':'AI整理；非教员审核；原始OCR保真稿仅用于本地复核',
       '内容状态':limits,'可用于正式判分':False,'可导出':False,'上传范围':'待确认',
       '关联知识点':['KP-C'+x for x in RELATIONS.get(key,[])]}
    sentences=re.split(r'(?<=。)',profile['core'])
    core=sentences[0]
    detail=''.join(sentences[1:]).strip()
    if profile['notes']:detail+='\n\n'+profile['notes']
    if not detail:detail=profile['core']
    # Body contains clean teaching notes only; raw OCR is kept in the private source layer.
    formula=profile['formula']
    formula_text=('$$\n'+formula+'\n$$\n\n'+profile['notes']) if formula else '本条以概念、条件和资料定位说明为主，不附从OCR碎片猜测的公式。'
    related='；'.join('KP-C'+x for x in RELATIONS.get(key,[])) or '未设置无依据的关联；题目通过独立主考点映射查找。'
    body=f'''# {kpid} {name}

学科：飞行原理（FXYL）；章节：{ch} {ch_name}。本条为AI整理的教学说明，尚未获得教员专业审核。

## 名称与别名

{name}；{'；'.join(aliases)}。

## 核心结论

{core}

## 适用条件

{profile['conditions']}

## 详细说明

{detail}

## 公式与符号

{formula_text}

## 易混概念

{profile['conditions']}

## 相关知识点

{related}

## 来源与版本

{' '.join(citations)}

以上为对应本地资料的复核位置；完整原文及图表保留在01_保真清洗稿_仅本地。整理说明与公式规范化属于本轮编排，不冒充原文逐字引用；专业表述与机型适用性仍需教员核对。历史资料不作为现行运行依据。
'''
    return '---\n'+yaml.safe_dump(metadata,allow_unicode=True,sort_keys=False).strip()+'\n---\n\n'+body,len(source_pages)
