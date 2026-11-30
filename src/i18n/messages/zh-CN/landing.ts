import type { landing as EnLanding } from '@/i18n/messages/en/landing';

/**
 * 落地页（`/`）的简体中文文案。
 *
 * 键、键数与英文树完全一致（`Record<keyof typeof EnLanding, string>` 在编译期保证；
 * 值必须含汉字且不等于英文，由 `tests/ui/i18n-dictionary.test.ts` 保证）。
 *
 * 证据数字、基准分数、模型与基准名称、代码片段都不在这里：它们在两种语言里相同，
 * 放在 `src/components/landing/` 的数据文件里并由测试对照代码。例外是两个中性占位的
 * 「主流模型 A / B」——它们需要翻译，所以在这里。
 *
 * 基准区的句子带 `{占位符}`：标题写「追平 / 接近 / 对标」、徽标写「实测 / 示意」、
 * 出处说明写哪一种，都由基准数据算出来，不由改这份文件的人决定。
 */
export const landing: Record<keyof typeof EnLanding, string> = {
  'landing.meta.title': 'RSI进化',
  'landing.meta.description':
    '自托管的 AI 网关：双协议转发、模型路由、凭证池与出网，把每一次经验沉淀成基因与记忆，下一次请求自动带上。',

  // 页头
  'landing.nav.label': '落地页导航',
  'landing.nav.benchmarks': '基准对比',
  'landing.nav.hexagon': '六边形战士',
  'landing.nav.rsi': 'RSI进化',
  'landing.nav.platform': '平台',
  'landing.nav.quickstart': '接入',

  // 首屏
  'landing.hero.title': 'RSI进化',
  'landing.hero.headline': '把你的模型，进化成六边形战士',
  'landing.hero.lead':
    'AragonRouter 是单进程自托管的 AI 网关。模型本来只会生成 Token；路由站为它的每一次调用'
    + '补上记忆、经验、反思、工具与流程，同一个模型在下一次请求里带着它们上场——这就是 RSI 进化。',
  'landing.hero.ctaPrimary': '进入 RSI进化',
  'landing.hero.ctaSecondary': '进入控制台',
  'landing.hero.note': '文档与安装无需登录；RSI进化需要账号。',
  'landing.hero.hud.caption': '一次被加持的请求',
  'landing.hero.imageAlt':
    '渲染图：一块直立的六边形石墨板，中心是翡翠接合点，六条翡翠光缝从中心通向六个角，'
    + '六条外边都嵌着翡翠光线，一条翡翠通道从画面左侧接入中心',

  // 基准对比：证据。标题、徽标与出处说明都由数据决定。
  'landing.benchmarks.title.matches': '{model} 进化后追平 {reference}',
  'landing.benchmarks.title.near': '{model} 进化后接近 {reference}',
  'landing.benchmarks.title.behind': '{model} 在主流基准上的进化前后',
  'landing.benchmarks.lead':
    '同一个模型、同一套题：原始模型的得分，与经过 RSI 进化聚合加持后的得分放在一起看。'
    + '竖线是参照模型的得分。',
  'landing.benchmarks.badge.measured': '实测数据',
  'landing.benchmarks.badge.illustrative': '示意数据',
  'landing.benchmarks.rival.a': '主流模型 A',
  'landing.benchmarks.rival.b': '主流模型 B',
  'landing.benchmarks.chart.caption':
    '横轴是得分，从 {min} 到 {max}；竖线是 {reference} 的得分，空心点是其他主流模型。',
  'landing.benchmarks.legend.base': '原始模型',
  'landing.benchmarks.legend.ours': 'RSI进化加持',
  'landing.benchmarks.legend.reference': '参照',
  'landing.benchmarks.legend.competitor': '其他主流模型',
  'landing.benchmarks.row.gain': '提升 {gain} 分',
  'landing.benchmarks.replay': '重播动画',
  'landing.benchmarks.table.caption': '各模型在主流基准上的得分，分数越高越好',
  'landing.benchmarks.table.suite': '基准',
  'landing.benchmarks.table.delta': '距参照',
  'landing.benchmarks.method.title': '这些分数怎么来的',
  'landing.benchmarks.method.measured': '{date} 实测，{harness}，每项基准 {samples} 次运行。',
  'landing.benchmarks.method.illustrative':
    '页面上的数值用于展示对比方式，不是实测结果；录入实测数据后这句话会自动消失。',
  'landing.benchmarks.trademark':
    '基准名称与第三方模型名称归其各自所有者所有，此处仅用于标识比较对象。',
  'landing.benchmarks.cta': '在自己的上游上试一次',

  // 六边形战士：裸模型自带什么，路由站在每一次调用里补什么
  'landing.hexagon.title': '模型本来只会生成 Token',
  'landing.hexagon.lead':
    'LLM 的原生能力只有一样：把上文的续写出来。路由站在它的每一次调用里补上另外五边——'
    + '不是换一个更强的模型，而是让同一个模型带着记忆、经验、反思、工具与流程上场。',
  'landing.hexagon.edge.generation.name': '生成',
  'landing.hexagon.edge.generation.fact': '模型自带：理解与续写 Token。',
  'landing.hexagon.edge.memory.name': '记忆',
  'landing.hexagon.edge.memory.fact': '你要它记的、以及它判断值得记的，按相关度回到上下文。',
  'landing.hexagon.edge.experience.name': '经验',
  'landing.hexagon.edge.experience.fact': '反复有效的做法沉淀成基因；平台技能以卡片随每一次调用送达。',
  'landing.hexagon.edge.reflection.name': '反思',
  'landing.hexagon.edge.reflection.fact': '快速模型回看最近几轮，下一轮带上纠偏建议。',
  'landing.hexagon.edge.tools.name': '工具',
  'landing.hexagon.edge.tools.fact': '画图、视频、配音与素材检索：路由站告诉 Agent 怎么调、结果怎么取。',
  'landing.hexagon.edge.workflow.name': '流程',
  'landing.hexagon.edge.workflow.fact': '图工作流按任务自动触发，把多步流程一步步带进对话。',
  'landing.hexagon.chart.label': '能力覆盖图',
  'landing.hexagon.chart.caption': '覆盖示意：面积表示路由站为这个模型提供了哪些机制，不是性能分数。',
  'landing.hexagon.before': '只会续写',
  'landing.hexagon.after': '六边形战士',
  'landing.hexagon.illustration.alt':
    '三联渲染图：左边是一块只在一条边上嵌着浅色光线的六边形石墨板，中间是同一块板，'
    + '中心有翡翠接合点与六条短通道，右边是六条边都嵌着翡翠、表面覆着层叠石墨甲片的成型六边形',

  // 平台：六张能力卡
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

  // RSI进化：回路与四条承诺
  'landing.rsi.title': '每一次请求，都带着上一次的经验',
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

  // 证据：在这个仓库里数得出来的东西
  'landing.proof.title': '不是概念图，是已经跑起来的东西',
  'landing.proof.lead': '下面每一条都能在这个仓库里数出来。',
  'landing.proof.facts.protocols': '种协议',
  'landing.proof.facts.media': '类媒体能力',
  'landing.proof.facts.tiers': '个档位',
  'landing.proof.facts.process': '个进程，一份数据库',
  'landing.proof.caption': '图取自本项目自己跑起来的控制台，数据由本地桩上游产生。',
  'landing.proof.imageAlt': '控制台概览页：请求数、错误率、平均延迟与用量折线',

  // 接入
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

  // 收尾
  'landing.closing.title': '开始你的第一次进化',
  'landing.closing.lead':
    '单进程、一个数据库文件、你自己的上游凭证。部署到自己的机器上，然后让它开始学。',
  'landing.closing.cta': '进入控制台',
  'landing.closing.secondary': '阅读调用文档',
  'landing.closing.imageAlt': '石墨板的局部：翡翠绿接合点与从它向外分出的通道',

  // 页脚
  'landing.footer.navLabel': '页脚导航',
  'landing.footer.builtWith': 'Next.js 15 · TypeScript · SQLite（node:sqlite）· 单进程',
  'landing.footer.security':
    '请求转发到你配置的上游，凭证在静态存储时加密。本页不收集任何访问数据。',
  'landing.footer.docs': '调用文档',
  'landing.footer.install': '安装',
  'landing.footer.signIn': '登录',
  'landing.footer.console': '控制台',

  // 页脚语言切换：三个键而不是一个选择器，因为这是两个互斥的按钮，各自用自己的语言自称。
  'landing.footer.localeLabel': '界面语言',
  'landing.footer.localeZh': '中文',
  'landing.footer.localeEn': '英文',
};
