import type { landing as EnLanding } from '@/i18n/messages/en/landing';

/**
 * 落地页（`/`）的简体中文文案。
 *
 * 键、键数与英文树完全一致（`Record<keyof typeof EnLanding, string>` 在编译期保证；
 * 值必须含汉字且不等于英文，由 `tests/ui/i18n-dictionary.test.ts` 保证）。
 * 基准区的句子带 `{占位符}`：标题写「追平 / 接近 / 对标」、徽标写「实测 / 示意」、
 * 出处说明写哪一种，都由基准数据算出来，不由改这份文件的人决定。
 *
 */
export const landing: Record<keyof typeof EnLanding, string> = {
  'landing.meta.title': 'AragonRouter｜RSI 自进化与 Agent 能力增强',
  'landing.meta.description': '让 Agent 按流程做事、调用工具，也能从任务中积累经验。AragonRouter 用 RSI 自进化把反思建议和已采纳的技能带入后续请求。',

  // 页头
  'landing.nav.label': '首页导航',
  'landing.nav.benchmarks': '基准对比',
  'landing.nav.hexagon': 'Agent 能力',
  'landing.nav.rsi': 'RSI 自进化',
  'landing.nav.platform': '运行环境',
  'landing.nav.quickstart': '快速接入',

  // 首屏
  'landing.hero.title': 'RSI 自进化',
  'landing.hero.positioning': 'RSI 自进化 · Agent 能力增强',
  'landing.hero.headline': '武装你的Agent 成为自进化的多边形战士',
  'landing.hero.workflow': '将复杂任务拆解为步骤，按工作流依次执行。',
  'landing.hero.tools': '按需调用已接入的工具，完成配图生成等任务。',
  'landing.hero.feedback': '依据工具反馈识别执行偏差，调整后续步骤。',
  'landing.hero.skills': '将用户采纳的方法保存为技能，供同类任务复用。',
  'landing.hero.ctaPrimary': '进入 RSI 自进化',
  'landing.hero.ctaSecondary': '看看六项能力',
  'landing.hero.note': '接入文档可以直接看。登录 RSI 工作台后，你可以选择何时开启学习。',
  'landing.hero.hud.caption': '请求示例',
  'landing.hero.imageAlt': '象牙白接线员机器人将蓝色插头接入胸前的六孔面板。',
  'landing.hero.figure.caption': '接线员功能示意',
  'landing.hero.legend.armor': '每个接口代表一项能力',

  // 基准对比：证据。标题、徽标与出处说明都由数据决定。
  'landing.benchmarks.title.example': '同一个模型，接入 RSI 前后表现如何？',
  'landing.benchmarks.title.matches': '在这组任务上，{model} 追平了 {reference}',
  'landing.benchmarks.title.near': '同一组任务，{model} 离 {reference} 有多近？',
  'landing.benchmarks.title.behind': '看看 {model} 接入 RSI 前后的表现',
  'landing.benchmarks.lead': '每一行都是一项测试。先看同一个模型接入 RSI 前后的两个点，再用竖线对照参照模型的得分。',
  'landing.benchmarks.source.measured': '本轮实测分数',
  'landing.benchmarks.source.reference': '图中为示例分数，供了解比较方式。',
  'landing.benchmarks.rival.a': '主流模型 A',
  'landing.benchmarks.rival.b': '主流模型 B',
  'landing.benchmarks.chart.caption':
    '横轴是得分，从 {min} 到 {max}；竖线是 {reference} 的得分，空心点是其他主流模型。',
  'landing.benchmarks.legend.base': '原始模型',
  'landing.benchmarks.legend.ours': '开启 RSI 后',
  'landing.benchmarks.legend.reference': '参照',
  'landing.benchmarks.legend.competitor': '其他主流模型',
  'landing.benchmarks.row.gain': '提升 {gain} 分',
  'landing.benchmarks.replay': '重播动画',
  'landing.benchmarks.table.caption': '各模型在主流基准上的得分，分数越高越好',
  'landing.benchmarks.table.suite': '基准',
  'landing.benchmarks.table.delta': '距参照',
  'landing.benchmarks.method.title': '关于这组比较',
  'landing.benchmarks.method.measured': '{date} 实测，{harness}，每项基准 {samples} 次运行。',
  'landing.benchmarks.trademark': '基准和模型名称用于标明比较对象，商标归各自所有者。',
  'landing.benchmarks.cta': '用自己的模型试试',

  // 六边形战士：裸模型自带什么，路由站在每一次调用里补什么
  'landing.hexagon.title': '一个模型，六项本事',
  'landing.hexagon.lead': '你定过的用词、教过的做法，它下次还能用。需要出图时，也能接着把活干下去。',
  'landing.hexagon.edge.generation.name': '起草文案',
  'landing.hexagon.edge.generation.fact': '给它新品卖点，它先写出海报标题和第一版文案。',
  'landing.hexagon.edge.memory.name': '记住约定',
  'landing.hexagon.edge.memory.fact': '你定过的产品叫法，下一张海报也沿用。',
  'landing.hexagon.edge.experience.name': '复用经验',
  'landing.hexagon.edge.experience.fact': '上次采纳的排版技巧，下次做同类海报时还能用。',
  'landing.hexagon.edge.tools.name': '调用工具',
  'landing.hexagon.edge.tools.fact': '接好绘图服务后，Agent 可以按文案生成配图，取回图片。',
  'landing.hexagon.edge.reflection.name': '发现问题',
  'landing.hexagon.edge.reflection.fact': '绘图工具连续报错时，Skill Router 会提醒 Agent 检查参数。',
  'landing.hexagon.edge.workflow.name': '推进流程',
  'landing.hexagon.edge.workflow.fact': '按「定文案 → 出配图 → 检查成品」的顺序，接着做下一步。',
  'landing.hexagon.illustration.alt': '接线员机器人胸前的六个接口，各连着一项做海报时用得上的能力。',

  // 平台：六张能力卡
  'landing.platform.title': '给 Agent 接好模型、工具和运行环境',
  'landing.platform.lead': '在自己的服务器上接好模型服务和媒体工具，让 Agent 通过一个地址调用。每次任务用到哪个上游、等了多久、花了多少 token，都可以在控制台查到。',
  'landing.platform.items.gateway.title': '接入两种 API',
  'landing.platform.items.gateway.body': '使用 Anthropic 或 OpenAI 兼容客户端都能接入。模型开始输出时，客户端就能逐段收到回答。',
  'landing.platform.items.names.title': '给模型起个固定名字',
  'landing.platform.items.names.body': '客户端始终调用同一个名字。你可以在后台更换对应的模型服务，也可以把请求分给多个服务。',
  'landing.platform.items.pool.title': '管理上游密钥',
  'landing.platform.items.pool.body': '密钥加密保存，列表只显示掩码。哪把密钥连续失败、何时进入冷却，都有记录可查。',
  'landing.platform.items.egress.title': '选择出网线路',
  'landing.platform.items.egress.body': '可以直接连接上游，也可以指定代理节点。选用代理池后，如果没有可用节点，网关会报错，避免意外暴露服务器 IP。',
  'landing.platform.items.media.title': '生成和查找素材',
  'landing.platform.items.media.body': '管理员接好媒体服务后，成员就能按自己的额度生成图片、视频和语音，或搜索图片、视频和音效。',
  'landing.platform.items.observe.title': '查用量和账单',
  'landing.platform.items.observe.body': '每次转发都有记录。按模型或上游查看请求耗时和用量，再到控制台核对套餐与订阅。',

  // RSI进化：回路与四条承诺
  'landing.rsi.title': '这次踩过的坑，下次用得上',
  'landing.rsi.acronym': 'RSI 是递归自我改进（Recursive Self-Improvement）的简称。',
  'landing.rsi.lead':
    '出图连续失败时，反复发同一条请求只会浪费时间。开启反思后，RSI 可以根据工具反馈，提醒 Agent 先检查参数。找到有效的修正方法后，你可以把它收进经验库。下次遇到类似任务，这条经验就能随请求交给 Agent。',
  'landing.rsi.steps.remember.title': '记录任务线索',
  'landing.rsi.steps.remember.body': '把会影响下一次任务的细节留下，比如这组海报的用途和尺寸。你可以查看、置顶或删除这些记忆。',
  'landing.rsi.steps.gene.title': '提炼可复用的经验',
  'landing.rsi.steps.gene.body': 'RSI 把能复用的经验叫作“基因”。从任务中提炼出的技能候选先进入收件箱，由你决定采纳、修改还是丢弃。',
  'landing.rsi.steps.reflect.title': '回看偏差',
  'landing.rsi.steps.reflect.body': '快速模型回看最近几轮对话和工具反馈。如果 Agent 漏看了报错，它可以给下一轮留一条纠偏建议。',
  'landing.rsi.steps.inject.title': '带进下次调用',
  'landing.rsi.steps.inject.body': '再碰到类似任务，RSI 会把匹配的已发布经验和记忆补进请求，让 Agent 知道哪种做法值得先试。',
  'landing.rsi.trust.title': '哪些经验留下，由你决定',
  'landing.rsi.trust.toggle': '关掉总开关，请求就会按原样转发。',
  'landing.rsi.trust.grant': '管理员可以按模型分别开启记忆、基因和反思。',
  'landing.rsi.trust.onboard': '首次使用时，学习功能默认关闭，等你确认后才开启。',
  'landing.rsi.trust.holdout': '想知道反思是否有帮助，可以查看按天汇总的对照结果。统计里不含对话正文。',
  'landing.rsi.cta': '进入 RSI 工作台',
  'landing.rsi.caption': '在工作台里，你可以查看反思记录、审核技能候选，也可以预览下次请求会带上哪些经验。',
  'landing.rsi.imageAlt': '蓝色线缆绕着接线员连成回路，依次串起记忆卡、技能卡架、检查镜和回注插座。',

  // Poster layout example
  'landing.proof.label': '任务示例',
  'landing.proof.title': '上次改过的海报，这次少返一次工',
  'landing.proof.before.title': '上一张海报',
  'landing.proof.before.body': '你让 Agent 把方形海报改成竖版。它直接裁了画面，标题被切掉一半。你提醒它：“竖版要重新排，标题得留全。”',
  'landing.proof.skill.title': '留下一条经验',
  'landing.proof.skill.proposal': 'Agent 提议把这次修改存成一条排版技能。',
  'landing.proof.skill.rule': '换画幅时，先按新尺寸排标题和主体，再出图。',
  'landing.proof.skill.accepted': '你在 RSI 收件箱点了“采纳”。',
  'landing.proof.after.title': '下一张海报',
  'landing.proof.after.body': '你只说：“这张也做个竖版。”这次，RSI 把已采纳的技能带进请求。Agent 先安排标题的位置，再调用绘图工具。',

  // 接入
  'landing.quickstart.title': '用你现在的客户端，跑第一个任务',
  'landing.quickstart.lead': '如果你已经在用 Anthropic 或 OpenAI 兼容的 SDK，手边就有了需要的工具。先确认网关已连接一个可用的上游服务。',
  'landing.quickstart.step1.title': '创建客户端密钥',
  'landing.quickstart.step1.body': '在「我的凭证」创建一把以 ar- 开头的密钥。完整密钥只显示这一次，记得复制保存。',
  'landing.quickstart.step2.title': '换上网关地址',
  'landing.quickstart.step2.body': '在客户端填入网关地址和新密钥，再用平时的方式发一条消息。',
  'landing.quickstart.step3.title': '打开日志，找到这次请求',
  'landing.quickstart.step3.body': '确认模型、上游和用量后，进入 RSI 工作台开启学习。后续任务里提炼出的技能候选会出现在收件箱。',
  'landing.quickstart.codeLabel': '请求示例',
  'landing.quickstart.docs': '查看 API 接入文档',
  'landing.quickstart.install': '让 Agent 帮你接入',

  // 收尾
  'landing.closing.title': '挑一件你经常做的事，交给 Agent 试试',
  'landing.closing.lead': '比如做下一张新品海报。给它接好需要的工具，跑一遍你熟悉的流程，再到工作台看看，这一次有什么经验值得留下。',
  'landing.closing.cta': '打开 RSI 工作台',
  'landing.closing.secondary': '先看接入文档',
  'landing.closing.imageAlt': '两根蓝色线缆沿画面底部延伸，右侧的接线员将插头接入插座。',

  // 页脚
  'landing.footer.navLabel': '页脚导航',
  'landing.footer.security': '请求发往你配置的模型服务，密钥加密保存。这个首页不收集访客数据。',
  'landing.footer.hq': '总部位于纽约',
  'landing.footer.docs': '调用文档',
  'landing.footer.install': '安装',
  'landing.footer.signIn': '登录',
  'landing.footer.console': '控制台',

  // 页脚语言切换：三个键而不是一个选择器，因为这是两个互斥的按钮，各自用自己的语言自称。
  'landing.footer.localeLabel': '界面语言',
  'landing.footer.localeZh': '中文',
  'landing.footer.localeEn': '英文',
};
