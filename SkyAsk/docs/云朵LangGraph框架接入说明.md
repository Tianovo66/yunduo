# 云朵 LangGraph 框架接入说明

更新：2026-10-30。任务：CZ-006。状态：本地代码接入及隔离回归完成；未部署公网，未执行本轮真实模型与真实数据库端到端验收。

## 选型与定位

采用 **LangGraph.js（LangChain生态的开源智能体编排框架）**。官方将其定位为可混合确定性逻辑与模型决策的编排运行时，适合保留云朵已有的身份、教学和数据约束：[官方概览](https://docs.langchain.com/oss/javascript/langgraph/overview)、[Graph API](https://docs.langchain.com/oss/javascript/langgraph/graph-api)。本次使用StateGraph和Annotation API；实际安装版本与导出已通过本地运行验证。

锁定依赖：@langchain/langgraph 1.5.3、@langchain/core 1.1.48、zod 4.2.0。core版本满足当前框架的对等依赖，未无差别升级原有依赖。安装使用pnpm，最终锁文件位于server/pnpm-lock.yaml。Node要求至少20，本机验证为22.23.1；部署优先使用与验收一致的Node版本。历史package-lock.json未作为本次安装或部署依据。

选型理由：当前后端是JavaScript/CommonJS，可直接使用框架而不增加Python服务；显式条件边便于保留规则判分、授权拒绝与有限工具循环。没有另建低代码平台账号、迁移知识库或替换现有模型网关。

## 实际分工

| 层 | 本次职责 | 位置 |
| --- | --- | --- |
| LangGraph | 节点执行、条件分支、工具循环、请求内图状态及结束条件 | server/services/localAgentGraph.js |
| 云朵智能体 | 注册业务节点，保留提示词、工具声明、调用校验、教学意图和最终引用核验 | server/services/localAgent.js |
| 自研扩展 | 本地知识检索、出题审题、客观判分、简答评价证据校验、计算工具 | localKnowledge、localPractice、groundedGeneration及tools原模块 |
| 飞问后端 | JWT身份、授权、MySQL会话租约、学习证据、幂等写回及用量预算 | 现有controller、db与middleware |

这是框架实际承担流程编排的接入，已移除原localAgent里的手写五轮for循环；没有把原循环整体包进一个框架节点，也没有仅安装未使用的依赖。

## 实际执行图

```mermaid
flowchart TD
  start([开始]) --> dispatch[dispatch 教学意图分流]
  dispatch --> respond[respond 确定性练习响应]
  dispatch --> plan[plan 模型选择工具]
  dispatch --> answer[answer 有依据回答与引用校验]
  plan --> tools[tools 业务工具执行]
  plan --> answer
  tools --> plan
  tools --> answer
  tools --> finish([结束])
  respond --> finish
  answer --> finish
```

框架生成的原始结构见[运行图导出](../../比赛资料/传智杯/验收与证据/CZ006_langgraph.mmd)。实际路径已由隔离测试验证：出题经过dispatch→plan→tools；明确作答经过dispatch→respond；清晰概念问题可直接dispatch→answer。

图状态包含round、conversation、sources、decision、route、result。身份、授权和练习存储绑定仍由服务端闭包持有，不由模型生成，也不改变现有数据库结构。

## 兼容性与恢复策略

- 保持createLocalAgent/localAgentChat现有调用方式与返回text/practice/sources语义；增加的onGraphEvent是可选内部诊断钩子，不是新的公开平台字段。
- HTTP路径、JWT、SSE的session/status/tool_result/chunk/usage/done/error结构及工具名不变。无需修改女娲工具声明或重新绑定现有插件。
- 保留五轮规划上限、每轮最多三个工具、生产模型调用预算以及原有引用核验。未把框架递归默认值当成业务额度。
- 每个节点显式maxAttempts=1，禁止框架自动重复写回。原业务内已存在的结构修复、审题与状态恢复策略保留。
- 模型/业务调用继续接收原AbortSignal；节点边界检查取消。等待当前业务操作结束后再由finally释放数据库租约，避免请求取消与持久化并发造成状态竞争。
- 没有启用LangGraph持久化checkpoint、自动断点重放或第二份长期记忆；跨请求状态仍由现有MySQL及练习状态文件维护。不得宣称已具备框架所有可选特性。
- 框架缺失或执行失败会显式失败，不静默切回旧编排。恢复使用版本回滚，避免两套逻辑长期并行。

## 数据与诊断

节点诊断仅包含随机run_id、framework、node、state、round和elapsed_ms，生产接入既有logger.debug；不输出学生答案、知识正文、工具参数或练习令牌。

未启用云端追踪。检测到LANGSMITH_TRACING、LANGCHAIN_TRACING_V2、LANGCHAIN_TRACING或LANGCHAIN_VERBOSE为非空且不是false/0时拒绝图执行，提示关闭开关；不修改进程全局环境，也不依赖不稳定的单次请求回调覆盖来阻止外发。

在隔离测试中发现单次RunTree禁用不能可靠覆盖框架节点的追踪设置，最终改为配置门禁。测试样本与生产资料分离；最终回归验证开关开启时零外部请求。LangSmith仍可能作为框架传递依赖存在，但没有独立云服务配置和使用授权。

## 验证结果

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| server/pnpm test:agent | 81项通过、0失败/跳过 | [后端回归](../../比赛资料/传智杯/验收与证据/CZ006_agent-regression.tap) |
| original-practice-plugin全套测试 | 17项通过、0失败/跳过 | [练习插件回归](../../比赛资料/传智杯/验收与证据/CZ006_practice-regression.tap) |
| SkyAsk/pnpm check | TypeScript与ESLint通过，退出0 | [静态检查](../../比赛资料/传智杯/验收与证据/CZ006_pnpm-check.txt) |
| pnpm install --frozen-lockfile --offline --ignore-scripts | 使用已有缓存安装通过，退出0 | 本轮命令执行；锁文件与清单一致 |

新增8项框架测试覆盖：图驱动出题/作答/写回、五轮上限、失败不重试、非法工具/过量调用、取消中的租约生命周期、提前取消、并发状态隔离、追踪门禁与诊断异常。另新增1项真实本机HTTP测试，穿过JWT→controller→LangGraph→模型适配→SSE，验证身份隔离、usage、授权拒绝和既有返回事件。模型与数据库使用隔离替代实现，绝不把这些结果称为真实模型教学准确率。

原练习引擎会trim存储答案的首尾空格；新测试确认编排层传给业务层的学生原文未改写，不在本次迁移中偷偷改变原引擎契约。

## 安装与发布步骤

本地依赖已安装，用户无需删除重装插件或重新配置知识库。正式发布时：

1. 备份当前部署的源码、锁文件与运行版本，保留.env、数据库、练习密钥及状态文件。
2. 将localAgent.js、localAgentGraph.js、package.json、pnpm-lock.yaml及相关回归测试作为同一个版本交付，不能只覆盖JS漏装依赖。
3. 在隔离暂存目录使用pnpm install --prod --frozen-lockfile --ignore-scripts，核对Node版本；开发/验收目录保留开发依赖并运行pnpm test:agent。
4. 核对追踪开关关闭、知识目录与原模型配置一致。不要读取或上传生产密钥到日志。
5. 在受控环境跑真实模型的答疑、各题型、提示、授权写回、失败恢复和再读取流程，再核验正式入口。此项本轮尚未执行。
6. 按现有发布流程切换并保留回滚点；本轮未执行远程发布或重启现有应用进程。

已检查现有scripts/pack-security-release.py会递归包含services目录及pnpm锁，stage-security-release.py使用pnpm冻结锁安装，因此新模块能进入该源码打包路径；未执行这些部署脚本，也未重新生成旧比赛交付包。旧发布包不自动获得本次改动。

## 回滚

接入前localAgent.js、package.json和pnpm-lock.yaml备份位于[接入前备份](../../比赛资料/传智杯/管理/CZ006_框架接入前备份/)。这是本地接入前版本，不等同于公网版本备份。

本地回滚时先确认没有其他会话改动这些文件，将三份备份恢复到对应位置，再用pnpm冻结锁安装；localAgentGraph.js和新增测试可保留为不被旧运行入口引用的文件。保留.env、数据库、练习密钥与状态目录。生产回滚应恢复生产部署前备份的整套版本，并按既有服务流程重启，不使用本地备份冒充线上版本。

## 参赛说明口径

可以准确描述为：“基于LangGraph.js构建民航教学智能体，将自主工具选择与确定性教学规则组合编排，扩展自研知识检索、授权学习证据、客观判分和简答评价模块。”不要写成Dify/Coze作品，不宣称LangGraph带来的全部高级特性均已启用。

这是本地代码事实，不是组委会资格确认。赛道列举为“如Dify、Coze、LangChain等”，LangGraph属于LangChain生态，但仍应在资料包/官方沟通中核对具体报名与提交要求。框架接入也不替代应用质量、真实模型和发布态验收。
