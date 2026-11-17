/**
 * 「关于我们」合规文档数据（2026-10 新增）。
 *
 * ⚠️ 重要：当前全部为**模板占位内容**，上线（尤其应用市场提审）前必须由法务/运营
 *    逐份替换为正式文本 —— LegalPage 会在页首渲染醒目的「示例文本」横幅，不得移除，
 *    除非全部内容已完成替换并复核（把本文档的 draft 置 false）。
 *
 * 合规要点（评审提示）：隐私政策/个人信息收集清单/第三方共享清单/SDK 说明等
 * 属于上架材料，**必须未登录可访问**，因此渲染路由 /legal/:doc 挂在 AuthGuard 之外。
 */

export interface LegalSection {
  heading: string;
  paragraphs: string[];
}

export interface LegalDoc {
  slug: string;
  title: string;
  updatedAt: string;
  /** true = 仍是模板占位（页首显示「示例文本，上线前需替换」横幅） */
  draft: boolean;
  sections: LegalSection[];
}

const DRAFT_NOTE = '本页为功能占位示例文本，正式条款以法务审核发布版本为准。';

export const LEGAL_DOCS: LegalDoc[] = [
  {
    slug: 'privacy',
    title: '隐私政策',
    updatedAt: '2026-10-08',
    draft: true,
    sections: [
      {
        heading: '引言',
        paragraphs: [
          `${DRAFT_NOTE}本政策说明飞问 SkyAsk（下称"本应用"）如何收集、使用、存储和保护你的个人信息。使用本应用即表示你已阅读并同意本政策。`,
        ],
      },
      {
        heading: '我们收集的信息',
        paragraphs: [
          '账号信息：你注册时提供的用户名；密码仅以不可逆加密形式存储，我们无法读取明文。',
          '学习数据：你的作答记录、错题、收藏、每日题进度、打卡与成长积分，用于提供刷题与复习功能。',
          '设备与日志：为保障服务安全与排查故障，服务器会记录必要的访问日志（如请求时间、接口路径、错误信息）。',
        ],
      },
      {
        heading: '信息的使用与共享',
        paragraphs: [
          '我们仅在为你提供服务所必需的范围内使用上述信息，不会向无关第三方出售或提供你的个人信息。',
          '涉及第三方服务（如大模型答疑、天气数据）时，仅传递完成对应功能所必需的最少数据，详见《第三方信息共享清单》。',
        ],
      },
      {
        heading: '你的权利',
        paragraphs: [
          '你可以随时在「我的 → 个人中心」修改密码或注销账户；注销后我们将按法律规定删除或匿名化你的个人信息。',
          '如对个人信息处理有疑问，可通过「留言反馈」联系我们。',
        ],
      },
    ],
  },
  {
    slug: 'user-agreement',
    title: '用户协议',
    updatedAt: '2026-10-08',
    draft: true,
    sections: [
      {
        heading: '服务说明',
        paragraphs: [
          `${DRAFT_NOTE}本应用为民航专业学生提供刷题练习、错题复习与在线答疑等学习辅助服务。题库内容仅供学习参考，不构成任何考试承诺。`,
        ],
      },
      {
        heading: '账号与行为规范',
        paragraphs: [
          '你应妥善保管账号凭据，因保管不当造成的损失由你自行承担；发现账号异常请及时修改密码。',
          '禁止利用本应用从事任何违法、侵权或干扰服务正常运行的行为（包括但不限于爬取题库、批量注册、恶意攻击）。',
        ],
      },
      {
        heading: '内容与知识产权',
        paragraphs: [
          '题库、解析与应用内素材的知识产权归相应权利人所有，未经许可不得复制、传播或用于商业用途。',
        ],
      },
    ],
  },
  {
    slug: 'info-collection',
    title: '个人信息收集清单',
    updatedAt: '2026-10-08',
    draft: true,
    sections: [
      {
        heading: '收集清单',
        paragraphs: [
          `${DRAFT_NOTE}`,
          '① 用户名 —— 注册与登录识别 —— 必填，用于账号体系。',
          '② 密码（加密存储）—— 账号安全验证 —— 必填。',
          '③ 作答与学习记录（题目作答、错题、收藏、打卡、积分）—— 提供刷题、错题复习与成长体系 —— 使用对应功能时产生。',
          '④ 位置信息（可选）—— 仅在天气功能中经你授权后获取，用于展示当地天气；拒绝授权不影响其他功能。',
          '⑤ 联系方式（选填，仅在你提交留言反馈并主动填写时收集）—— 用于回复你的反馈。',
        ],
      },
    ],
  },
  {
    slug: 'permissions',
    title: '个人信息权限使用说明',
    updatedAt: '2026-10-08',
    draft: true,
    sections: [
      {
        heading: '系统权限说明',
        paragraphs: [
          `${DRAFT_NOTE}`,
          '位置权限（可选）：用于天气模块定位所在城市。仅在你点击「使用当前位置」并授权后使用一次，坐标不长期存储于服务器（后端按城市级精度做短时缓存）。拒绝后可在城市选择器中手动选城市。',
          '存储权限：用于在本地保存你的登录态与少量偏好（如天气城市记忆），不涉及敏感文件。',
          '网络权限：访问本应用服务端接口以同步学习数据。',
        ],
      },
    ],
  },
  {
    slug: 'third-share',
    title: '第三方信息共享清单',
    updatedAt: '2026-10-08',
    draft: true,
    sections: [
      {
        heading: '共享清单',
        paragraphs: [
          `${DRAFT_NOTE}`,
          '① 大模型问答服务（女娲平台 / 云朵智能体）：当你使用 AI 答疑时，将题目上下文与你输入的问题发送至该服务以生成回答。',
          '② 天气数据服务（Open-Meteo）：当你使用天气展示时，将你选择/定位的城市坐标（粗粒度）发送以获取天气。该服务为公开数据接口，不接收你的账号信息。',
          '除上述完成功能所必需的最小数据外，我们不向任何第三方共享你的个人信息。',
        ],
      },
    ],
  },
  {
    slug: 'sdk',
    title: '第三方 SDK 说明',
    updatedAt: '2026-10-08',
    draft: true,
    sections: [
      {
        heading: 'SDK 清单',
        paragraphs: [
          `${DRAFT_NOTE}`,
          '本应用 Web 端当前不集成任何会收集个人信息的第三方 SDK（前端框架与 UI 组件库均为纯本地代码，不联网上报）。',
          '如后续版本接入第三方 SDK（如统计、推送），将在本页同步更新并说明其收集的个人信息类型与用途。',
        ],
      },
    ],
  },
];

export function getLegalDoc(slug: string): LegalDoc | undefined {
  return LEGAL_DOCS.find((d) => d.slug === slug);
}
