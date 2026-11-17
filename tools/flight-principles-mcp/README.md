# 飞问飞行原理计算 MCP

2026-10-11交付更新：本服务只开放三个计算工具；学习诊断位于 `../learning-diagnosis-mcp/`，有独立进程与入口。公网地址 `https://flyaskagent.cn/flight-principles/mcp`，女娲选择streamableHttp并复制 `女娲配置.json`。两个服务的本地测试共41项通过，公网HTTPS合成验收通过，使用正式免费域名证书且未跳过证书校验；女娲账号内挂载尚未验收。权威接入说明见 [女娲部署说明](女娲部署说明.md)，实际部署记录见 [独立部署验收](独立部署验收.md)。

这是参赛方案中第一个已实现的独立能力：马赫数、升力关系、载荷因数与失速速度关系三个确定性计算工具。输入参数、换算后的单位、公式、结果、假设及参考链接一起返回，缺参和不适用参数会报错，供智能体继续询问。

本服务不读取教材、课件、题库、数据库或用户学习记录，不调用语言模型。实现、说明与测试均为本项目编写，数学关系附官方核对链接；没有搬运参考材料的正文或图片。用途为教学，不提供真实机型运行性能与飞行操作决策。

## 当前交付状态

- 已实现三个计算工具，支持升力关系的五种单未知量求解。
- 已实现 stdio、Streamable HTTP、兼容旧版 HTTP+SSE，以及同计算核心的HTTP插件接口。
- 已完成本机计算、协议与真实本机网络测试，详见 `测试记录.md`。
- 已部署公网、尚未在女娲参赛账号中挂载验证。公网协议测试通过不等于平台接入完成。

## 启动

需要 Node.js 20或更新版本，无第三方依赖，不需要安装包。推荐直接运行，避免包管理器的自动安装行为。

PowerShell，在此项目目录执行：

```powershell
# 本地MCP客户端启动的进程模式；此命令启动后等待JSON-RPC输入。
node src/calculation-server.js

# 女娲远程接入所需的HTTP服务（先在本机验证）
node src/calculation-server.js --http

# 完整测试；包含临时本机端口与子进程测试
node --test
```

独立计算服务默认HTTP监听 `127.0.0.1:3461`，诊断服务为3462。原 `src/server.js` 的合并启动入口仅保留兼容测试用途，不用于独立部署。程序不会自动加载 `.env`。

如果系统没有Node，可使用此工作区已经提供的运行时，例如：

```powershell
node src/server.js --http
```

该绝对路径仅用于当前电脑；部署时使用目标服务器自己的Node。

## 三个工具

### calculate_mach

必填参数：`true_airspeed`（非负数）、`airspeed_unit`、`speed_of_sound`（正数）、`sound_speed_unit`。

两种速度的单位分别支持 `m/s`、`km/h`、`kt`。必须确认是真空速且声速对应同一当地状态；不接收地速、指示空速或高度估算参数。工具不根据高度自动猜测声速。结果只比较低于、等于或高于当地声速，不把马赫数小于1误写成不可能有局部跨声速现象。

### calculate_lift

`solve_for` 指定以下五个量之一：

| 参数 | 含义与单位 |
| --- | --- |
| `lift_n` | 非负升力大小，N |
| `density_kg_m3` | 空气密度，kg/m³ |
| `true_airspeed` | 真空速；输入时还需 `airspeed_unit` |
| `wing_area_m2` | 机翼参考面积，m² |
| `lift_coefficient` | 升力系数，无量纲 |

待求量不要传值，其余四个量必填。求真空速时不传 `airspeed_unit`，结果固定为m/s。密度和面积始终须为正数；用作除数的速度和升力系数也须为正数。允许零升力系数求零升力，不接受负升力问题。

公式：`L = 0.5 × ρ × V_TAS² × S × C_L`。不默认升力等于重量，不自行推断迎角、升力系数或失速后的气动变化。

### calculate_stall_speed_ratio

必填 `load_factor`（正数）；可选同时提供 `baseline_stall_speed`（1g基准失速速度，正数）和 `speed_unit`。

在同重量、同构型、同空气密度、同最大升力系数等假设下，计算 `V_s,n / V_s,1 = sqrt(n)`。不传基准速度时只返回倍数；传入时同时返回m/s和原单位下的速度。拒绝零或负载荷因数，不从倾斜角自行推断载荷因数。

## 本机HTTP试用

先启动HTTP服务，在另一窗口运行：

```powershell
Invoke-RestMethod 'http://127.0.0.1:3460/health'

$body = @{
  true_airspeed = 900
  airspeed_unit = 'km/h'
  speed_of_sound = 295
  sound_speed_unit = 'm/s'
} | ConvertTo-Json
Invoke-RestMethod 'http://127.0.0.1:3460/api/tools/calculate_mach' -Method Post -ContentType 'application/json' -Body $body
```

另外两个接口为 `/api/tools/calculate_lift` 和 `/api/tools/calculate_stall_speed_ratio`。完整调用样例在 `examples/calls.json`。

所有成功结果包含 `result`、`formula`、`inputs_si`、`assumptions`、`explanation`、`purpose`、`references`。客户端展示时可适当四舍五入，程序输出保留计算精度。参数错误时，HTTP返回422；MCP返回 `isError: true` 和需要核对的字段。

交付目录另有静态 `openapi.json` 和 `examples/demo-results.json`，便于导入、检查与准备演示。代码变更后运行 `node scripts/export.mjs` 可重新生成这两份文件。它们不代表女娲平台实际调用记录。

## 女娲接入

当前已安装两个独立systemd服务与Nginx路径代理，见 `女娲部署说明.md` 和 `独立部署验收.md`。下文为历史通用传输与鉴权说明，不作为当前公网地址配置；以同目录 `女娲配置.json` 为准。

### 先提供女娲云端可达的服务

云端女娲无法访问这台电脑的 `127.0.0.1` 或 `D:/` 路径。需要将本项目部署在可达的服务器，通过HTTPS代理转发这些路径：`/mcp`、`/sse`、`/messages`。如使用插件后备方式，还需 `/api/tools/*` 和 `/openapi.json`。SSE代理须关闭缓冲并允许长连接。

优先在服务器绑定回环地址，通过HTTPS反向代理提供访问。配置凭据：

```powershell
$env:MCP_TOKEN = '<至少32字符的随机凭据>'
$env:MCP_PORT = '3460'
node src/server.js --http
```

非回环监听时程序强制要求至少32字符凭据。`/health`不要求凭据，其余功能在设置MCP_TOKEN后需要 `Authorization: Bearer <凭据>` 或 `X-Skyask-Service-Token: <凭据>`。凭据只填入服务器环境与女娲工具认证配置，不放进系统提示词、网页或分享材料。

默认拒绝所有携带Origin的浏览器请求。若实际调用方式确实需要浏览器跨域，再在 `MCP_ALLOWED_ORIGINS` 填入确认过的精确来源，用逗号分隔；不要填写 `*`。服务器之间不带Origin的调用正常处理。

### 在女娲登记

1. 创建MCP服务。若安装方式提供远程SSE，地址填 `https://实际域名/sse`；提供Streamable HTTP时填 `https://实际域名/mcp`。
2. 填写认证请求头，保存并部署。
3. 确认能够发现三个工具，依次运行 `examples/calls.json` 的样例。
4. 挂载到云朵。加入下面的使用约定，再在智能体对话中测试，最后用发布链接和非作者账号验证。

`examples/mcp-remote.example.json` 是常见客户端配置结构示意，域名和凭据为占位符；女娲实际导入结构及安装方式以当前账号界面为准。`examples/mcp-local.json` 仅供能在本机启动子进程的桌面MCP客户端，不能作为云端服务地址。

### 云朵调用约定

```text
涉及马赫数、升力关系或载荷因数与失速速度的数值问题时，使用对应教学计算工具。
调用前核对已知量、单位和适用条件；缺少参数时向用户询问，不自行假设。
地速、指示空速不能直接作为真空速；高度本身不能替代当地声速。
工具返回错误时依据fields继续澄清，不把错误内容当成计算结果。
回答包含关键换算、公式、计算值及必要假设；引用工具给出的参考链接。
根据用户阅读需要对展示数值取合理精度，不改写原始计算记录。
对真实飞行操作或机型安全速度请求，说明本工具仅用于教学，并引导使用适用运行资料与专业人员渠道。
```

### 插件后备接入

如果MCP部署或传输方式不兼容，可以用同一服务的HTTP接口。`/openapi.json` 返回OpenAPI 3.1描述，供支持该版本的插件导入器使用；如平台不支持其JSON Schema条件字段，按工具表手动配置参数，服务端仍执行全部校验。认证方式相同，结果没有额外协议包裹。

## 协议范围

- stdio和Streamable HTTP实现固定的MCP `2025-03-26` 工具协议，协商时对其他新版本返回本服务支持的版本，由客户端决定是否继续。
- 旧式HTTP+SSE支持协商 `2024-11-05`；`GET /sse`返回消息投递地址，`POST /messages?sessionId=...`投递请求，响应经对应SSE连接返回。
- Streamable HTTP为无状态模式，`POST /mcp`返回JSON；通知返回202且无正文。不分配HTTP会话ID；不提供服务器主动推送，`GET /mcp`返回405是预期行为。
- 客户端向 `/mcp` POST时的Accept须包含 `application/json, text/event-stream`。不提供SSE断线重放、动态工具变更、资源读取或提示词列表。
- 单次输入上限64KiB，SSE连接上限100，SSE心跳15秒。HTTP默认仅本机监听；公网部署仍需配置HTTPS、访问控制及反向代理限流。

## 核对来源

- [NASA 马赫数定义](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/role-of-the-mach-number/)
- [NASA 升力关系](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/lift-equation-2/)
- [FAA PHAK 第5章 载荷因数与失速速度关系](https://www.faa.gov/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/phak/07_phak_ch5.pdf)
- [MCP 2025-03-26 传输规范](https://modelcontextprotocol.io/specification/2025-03-26/basic/transports)
- [MCP 工具规范](https://modelcontextprotocol.io/specification/2025-03-26/server/tools)

这些链接用于公式与协议核对，不表示已经完成专业教师审核或女娲平台认证，也不表示取得了参考网站所有材料的再发布许可。
