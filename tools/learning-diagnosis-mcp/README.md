# 飞问学习诊断 MCP

独立服务版本1.0.0，属于FlyAsk飞问，供云朵调用。2026-10-10已部署，公网Streamable HTTP地址：

`https://flyaskagent.cn/learning-diagnosis/mcp`

女娲选 `streamableHttp`，复制同目录 `女娲配置.json`。服务仅提供 `diagnose_learning`，不会暴露三个教学计算工具。服务器上的进程、端口和环境文件独立于计算MCP。

## 女娲表单

- 名称：飞问学习诊断
- 描述：根据不含身份信息的知识点答题汇总，识别待补测、重点支持、巩固与复查项，生成练习数量建议；样本不足时不判断掌握程度。不读取个人数据库，不生成题目，不保存计划。
- 安装方式：streamableHttp
- JSON：见 `女娲配置.json`。

保存并部署后应发现一个工具，挂载到云朵并试运行。公网协议验收已通过，女娲账号内的实际导入和发布后调用尚未验收。

## 合成试运行输入

```json
{
  "practice_budget": 9,
  "topics": [
    {"topic_id":"mach","topic_name":"马赫数","attempted":10,"correct":3},
    {"topic_id":"lift","topic_name":"升力关系","attempted":5,"correct":3},
    {"topic_id":"stall","topic_name":"载荷因数与失速速度","attempted":2,"correct":2}
  ]
}
```

预期：马赫数重点支持，失速速度证据不足，升力关系需巩固；按优先级排序，分别建议3题，总预算9题。正确率不是掌握概率。

输入须为同一学习者、同一统计窗口，按不同题目首次作答去重后的汇总。`correct`不能大于`attempted`，知识点ID不能重复；缺少证据先补测，不能编造历史。阈值和分配规则详见 `../flight-principles-mcp/学习诊断接入.md`。

2026-10-11按用户授权启用免费IP证书，HTTPS公网验收通过。服务仍为无凭据的公开纯计算接口，只传匿名或合成统计，不传账号、登录令牌、姓名、学号、原始题干或私人记录。未开通任何付费订阅。

## 独立运行与维护

需要Node.js20+，无外部依赖。保留工作区 `tools/` 下的两个同级目录；共享的是源代码库，不需要计算服务进程在线。

```text
node src/server.js          # stdio
node src/server.js --http   # 本机127.0.0.1:3462
```

服务器服务：`flyask-learning-diagnosis-mcp`，环境文件：`/etc/flyask-learning-diagnosis-mcp.env`。进程自启、异常重启、128MiB内存上限。公网Nginx限速每IP每秒5次、突发20次、并发10、请求体64KiB，仅开放MCP端点；插件接口和旧式SSE未开放公网。部署脚本及公网验收脚本位于 `../flight-principles-mcp/deploy/`。
