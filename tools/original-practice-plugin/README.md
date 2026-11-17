# 2026-10-13 多题型升级说明

当前服务已升级至2.0.0，保留全部旧数值接口，新增 `/plugins/original-practice/aviation/` 下的五个工作流工具。新版知识来源是用户人工整理后上传的女娲知识库，不部署本地原始资料，也不额外调用模型。节点职责、题型、授权边界、一次性配置与未验收项目详见 [正式配置说明](../../比赛资料/智能体大赛/交付/平台/女娲/多题型插件/配置说明.md)。

生产启用需要 `PRACTICE_STATE_DIRECTORY` 指向私有可写目录；systemd采用StateDirectory并使用已有题目密钥，不能替换现有密钥。部署脚本为deploy-v2.py，包含旧接口回归与自动回滚。没有知识库检索、出题JSON与独立审题结果时，除保留的三类数值模板外，不会伪造新题。

下面内容为旧版数值接口说明，供现有Web与历史女娲流程兼容使用。

# 飞问原创练习与判分插件

独立HTTP服务，三个知识点（马赫数、升力关系、正载荷失速速度）各有基础与迁移题模板。题干、提示、解析独立编写，数字按规则生成，不读取原始教材或现有题库。支持按知识点出题、学生数值作答、确定性判分、解析、待验证错因和后续练习建议。公式来源为NASA与FAA，返回来源链接供核对；不代表这些机构审核或认可本插件。

## 女娲接入

名称：飞问原创练习与判分。描述：按飞行原理知识点生成原创教学自测，学生作答后给出判分、解析与错因线索。

女娲原生导入文件位于 `比赛资料/智能体大赛/交付/平台/女娲/插件配置/原生插件/`：原创练习知识点.plugin、原创练习出题.plugin、原创练习判分.plugin。每个文件是一个HTTP工具，应分别导入并试运行、发布，再挂到云朵。按官方后端提交0497caabd42dbaa8b0e13b6dd53f041ba427766c的ExportTemplateDto/PluginDto/HttpPluginConfigDto/Arg结构生成，并按导出参数完成公网调用与嵌套出参核对；实际女娲版本的导入尚待用户验证。OpenAPI JSON仅为接口描述，不能直接用于原生组件导入口。手填方法如下，超时均10秒：

| 工具 | 方法与完整URL | 请求格式 | 入参 |
| --- | --- | --- | --- |
| getPracticeTopics | GET https://flyaskagent.cn/plugins/original-practice/catalog | 无 | 无 |
| createOriginalQuestion | POST https://flyaskagent.cn/plugins/original-practice/question | json | topic：string，Body，必填，mach/lift/stall；difficulty：string，Body，可选，basic/transfer，默认basic |
| gradeOriginalAnswer | POST https://flyaskagent.cn/plugins/original-practice/grade | json | question_token：string，Body，必填，上一工具原样返回；answer：number，Body，必填，学生的数值答案，按题目单位 |

出参用“自动解析”；完整字段类型见OpenAPI。createOriginalQuestion试运行输入 `{"topic":"mach","difficulty":"basic"}`；gradeOriginalAnswer必须使用本次返回的question_token和学生答案，不能使用示例占位字符串。

云朵调用规则：先确认知识点和难度，调用出题工具，展示题干、单位和适用条件，然后等待学生作答。保留question_token供判分，不必展示给学生。收到学生答案再调用判分，按工具结果解释；不能由模型替学生填答案。学生明确要求解析时可直接讲解，但不能将代答计为学生正确。题目过期则重新出题；请求失败要报告失败，不编造判分结果。

## 工程与统计边界

- 独立进程、端口127.0.0.1:3472、systemd自启，公网仅HTTPS，限制请求大小与频率。
- AES-256-GCM保护题目标识，有效期30分钟；私钥仅存服务器，由systemd凭据传入，不打包、不输出、不提供给女娲。
- 无账号和数据库访问。结果固定 `record_saved:false`；允许重复自测，不用于考试、积分、首次作答诊断或实际掌握率统计。不能声称已保存错题或更新学习档案。
- 不改变飞问现有题库判分、学习记录、SM-2状态。将来保存此类原创练习需经飞问登录身份与正式业务接口接入。
- 此组件提供教学练习，不提供真实机型性能或飞行操作建议。

## 运行与部署

Node20及以上，无第三方依赖。`node --test`运行测试，`node scripts/export.js`更新标准描述及比赛交付文件。

启动需要设置 `PRACTICE_KEY_FILE` 指向32字节密钥的十六进制文本文件；密钥保密并持久保留，否则历史题目标识失效。服务器部署使用同目录 `deploy.py`，同时更新学习档案插件schema；部署目录、凭据加载、Nginx回滚和健康检查均在脚本中明确。`verify-live.py`使用公开合成练习验证六种题型，不访问学生账号。

当前验证：两个插件合计10项本地测试通过，包含已知数学样例、答案分阶段公开、重启后同题判分一致、标识篡改/过期、身份参数拒绝与HTTP错误处理。公网部署与女娲联调状态以根目录项目说明为准。
