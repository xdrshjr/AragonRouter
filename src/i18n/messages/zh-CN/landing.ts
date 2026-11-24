import type { landing as EnLanding } from '@/i18n/messages/en/landing';

/**
 * 落地页（`/`）的简体中文文案。
 *
 * 键、键数与英文树完全一致（`Record<keyof typeof EnLanding, string>` 在编译期保证；
 * 值必须含汉字且不等于英文，由 `tests/ui/i18n-dictionary.test.ts` 保证）。
 */
export const landing: Record<keyof typeof EnLanding, string> = {
  'landing.meta.title': 'RSI进化',
  'landing.meta.description':
    '自托管的 AI 网关：双协议转发、模型路由、凭证池与出网，把每一次经验沉淀成基因与记忆，下一次请求自动带上。',

  'landing.nav.label': '落地页导航',
  'landing.nav.platform': '平台',
  'landing.nav.rsi': 'RSI进化',
  'landing.nav.quickstart': '接入',

  'landing.hero.chip': 'RSI进化 · 已上线',
  'landing.hero.title': 'RSI进化',
  'landing.hero.lead':
    'AragonRouter 是单进程自托管的 AI 网关。你在用它的时候，它把每一次经验沉淀成基因与记忆，'
    + '下一次请求自动带上——这就是 RSI 进化。',
  'landing.hero.ctaPrimary': '进入 RSI进化',
  'landing.hero.ctaSecondary': '进入控制台',
  'landing.hero.note': '文档与安装无需登录；RSI进化需要账号。',
  'landing.hero.imageAlt':
    '示意图：一块三/四视角的石墨板，一条翡翠绿通道从左侧进入，在中右侧的圆形机加工接合点分成三路，'
    + '其中一路弯回板面上的一处铣削凹槽',

  'landing.platform.eyebrow': '平台',
  'landing.platform.title': '一个网关，收敛你的全部上游',
  'landing.platform.lead':
    'Anthropic 与 OpenAI 兼容两种协议、模型路由、凭证池、机场出网、媒体能力与计费，'
    + '都在同一个进程里。数据留在你自己的机器上。',
  'landing.platform.items.gateway.title': '双协议转发',
  'landing.platform.items.gateway.body':
    '同一份上游凭证同时服务两种客户端；流式请求逐块透传，不整体缓冲。',
  'landing.platform.items.names.title': '对外模型名',
  'landing.platform.items.names.body':
    '给客户端一个名字，背后是一个目标池：按序切换、轮转或加权，命中冷却的目标排到队尾。',
  'landing.platform.items.pool.title': '凭证池与健康',
  'landing.platform.items.pool.body':
    '上游密钥加密入库、列表只回掩码；失败自动计数、冷却与回收，管理员看得见每一次状态变化。',
  'landing.platform.items.egress.title': '机场出网',
  'landing.platform.items.egress.body':
    '订阅同步与节点健康探测；默认直连，池子为空时报错，绝不悄悄回落到服务器自己的 IP。',
  'landing.platform.items.media.title': 'AI 媒体能力',
  'landing.platform.items.media.body':
    '图片、视频、语音生成，以及图片、视频、音效检索；需要管理员配置上游与 Key，成员按档位与日配额使用。',
  'landing.platform.items.observe.title': '观测与计费',
  'landing.platform.items.observe.body':
    '每一次转发一行日志，带模型、上游、耗时与用量；套餐、档位与订阅在同一张表里对话。',

  'landing.rsi.eyebrow': 'RSI进化',
  'landing.rsi.acronym': 'RSI = Recursive Self-Improvement（递归自我改进）',
  'landing.rsi.lead':
    '它不是一个聊天窗口。它把「这个模型对你意味着什么」存下来，再在合适的时机送回模型自己的上下文里。',
  'landing.rsi.steps.remember.title': '记住',
  'landing.rsi.steps.remember.body':
    '你明确要它记的、以及它判断值得记的，落在你自己的记忆表里：可钉住、可导出、可删除。',
  'landing.rsi.steps.gene.title': '沉淀成基因',
  'landing.rsi.steps.gene.body':
    '反复有效的做法被写成知识或技能条目，同一指纹只留一份，每次修改留一版历史。',
  'landing.rsi.steps.reflect.title': '反思',
  'landing.rsi.steps.reflect.body':
    '在快速模型上定期回看这段对话做对了什么、错在哪，产出的是建议，不是对你数据的直接改写。',
  'landing.rsi.steps.inject.title': '下次请求自动带上',
  'landing.rsi.steps.inject.body':
    '命中的基因与记忆以固定信封注入上下文；日志只记「带了几条」，从不存正文。',
  'landing.rsi.trust.title': '你始终拥有它',
  'landing.rsi.trust.toggle': '总开关在你手里：关掉之后，对请求逐字节零影响。',
  'landing.rsi.trust.grant':
    '哪些模型允许反思、基因与记忆，由管理员按模型配置；未开启的模型不留任何痕迹。',
  'landing.rsi.trust.onboard': '学习在你完成首次引导确认之前恒为关闭，你不需要担心它在偷偷学。',
  'landing.rsi.trust.holdout':
    '反思到底有没有用，用留出组对比来回答；度量只按天聚合，不含任何内容。',
  'landing.rsi.cta': '打开 RSI进化',
  'landing.rsi.caption': '回路里的每一步都可以单独关闭、查看与导出。',
  'landing.rsi.imageAlt':
    '示意图：四块带圆角的石墨导槽呈环形排布，由一条连续的翡翠绿带串起；右上那一块略微抬起并描着绿边',

  'landing.proof.eyebrow': '证据',
  'landing.proof.title': '不是概念图，是已经跑起来的东西',
  'landing.proof.lead': '下面每一条都能在这个仓库里数出来。',
  'landing.proof.facts.protocols': '种协议',
  'landing.proof.facts.media': '类媒体能力',
  'landing.proof.facts.tiers': '个档位',
  'landing.proof.facts.process': '个进程，一份数据库',
  'landing.proof.caption': '图取自本项目自己跑起来的控制台，数据由本地桩上游产生。',
  'landing.proof.imageAlt': '控制台概览页：请求数、错误率、平均延迟与用量折线',

  'landing.quickstart.eyebrow': '接入',
  'landing.quickstart.title': '三步完成第一次调用',
  'landing.quickstart.lead': '不需要改任何客户端 SDK：它说 Anthropic 或 OpenAI 协议，网关就听得懂。',
  'landing.quickstart.step1.title': '签发一把 Key',
  'landing.quickstart.step1.body':
    '在「我的凭证」里创建 ar- 开头的客户端密钥，明文只在创建时显示一次。',
  'landing.quickstart.step2.title': '把请求发到网关',
  'landing.quickstart.step2.body': '换成网关地址与这把 Key，其余请求体一个字都不用改。',
  'landing.quickstart.step3.title': '在日志里看到它',
  'landing.quickstart.step3.body': '每次转发一行，带模型、真实上游、耗时与 token 用量。',
  'landing.quickstart.codeLabel': '最小请求',
  'landing.quickstart.docs': '阅读完整调用文档',
  'landing.quickstart.install': '让 Agent 自动接入',

  'landing.closing.title': '开始你的第一次进化',
  'landing.closing.lead':
    '单进程、一个数据库文件、你自己的上游凭证。部署到自己的机器上，然后让它开始学。',
  'landing.closing.cta': '进入控制台',
  'landing.closing.secondary': '阅读调用文档',
  'landing.closing.imageAlt': '石墨板的局部：翡翠绿接合点与从它向外分出的通道',

  'landing.footer.navLabel': '页脚导航',
  'landing.footer.builtWith': 'Next.js 15 · TypeScript · SQLite（node:sqlite）· 单进程',
  'landing.footer.security':
    '请求转发到你配置的上游，凭证在静态存储时加密。本页不收集任何访问数据。',
  'landing.footer.docs': '调用文档',
  'landing.footer.install': '安装',
  'landing.footer.signIn': '登录',
  'landing.footer.console': '控制台',

  'landing.footer.localeLabel': '界面语言',
  'landing.footer.localeZh': '中文',
  'landing.footer.localeEn': '英文',
};
