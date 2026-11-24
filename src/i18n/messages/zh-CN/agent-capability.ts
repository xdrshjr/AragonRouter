/**
 * 成员「RSI进化」页面里的能力提示：中文文案。
 *
 * 能力提示会提醒成员的 Agent：路由站可以画图、配音、做视频，也能检索素材。
 */
export const agentCapability = {
  'agent.capability.title': '能力提示',
  'agent.capability.hint':
    '当你的请求需要画图、配音、做视频或找素材时，提醒你的 Agent 使用路由站的相应能力。当你的请求不明确提到画图 / 配音，但任务显然需要时，路由站也会判断并提醒（需要已开启反思）。',
  'agent.capability.blockedMaster': '管理员已关闭 Agent 功能，所以没有什么可以提醒你的 Agent。',
  'agent.capability.blockedMember': '请先打开你的 Agent。只有它开着，能力提示才会生效。',
  'agent.capability.blockedReflection': '需要先开启「复盘」。能力提示是在复盘环节里判断的，请先打开复盘开关。',
  'agent.capability.aboutQ': '路由站会提醒「RSI进化」它能做图像、视频和语音吗？',
  'agent.capability.aboutA':
    '当管理员已开启此功能，而你的请求要画图、配音、做视频或找素材时，会附上一条简短提示，告诉你的 Agent 路由站能做这件事以及怎么调用。请求里没有这类需求就什么也不加。你可以在「设置」里关闭它，也可以在请求头里加上 x-aragon-capabilities: off。',
  'agent.capability.simulateTitle': '模拟工具',
  'agent.capability.simulateShell': '有 shell 工具',
  'agent.capability.simulateHint': '有 shell 工具的客户端会收到完整卡片；没有的话，预览里只会看到指向 Studio 的提示。',
  'agent.capability.segment': '能力提示',
  'agent.capability.kind': '能力提示',
  'agent.capability.passPlaceholder': '预览中的通行证为占位符。真实请求会带一枚短期通行证。',
  'agent.capability.manifestLine': '能力提示：{names}，{mode}，{units} 单位',
  'agent.capability.modeCard': '完整卡片',
  'agent.capability.modeContinue': '简短提醒',
  'agent.capability.modePointer': '指向 Studio',
  'agent.capability.modeReminder': '任务补提醒',
  'agent.capability.modeMenu': '到达菜单',
  'agent.capability.sourceLexicon': '词表',
  'agent.capability.sourceReflection': '复盘',
  'agent.capability.sourceGap': '缺口检测',
  'agent.capability.sourceSticky': '延续',
  'agent.capability.sourceIntake': '任务分诊',
  'agent.capability.sourceMenu': '到达菜单',
  'agent.capability.runHint': '能力提示：{names} · {sources}',
  'agent.capability.needChip': '需求：{id}',
  'agent.capability.previewNoTriage': '预览不模拟分诊：任务是否被判定需要某项能力，取决于快速模型。',
  'agent.capability.triageKind': '任务分诊',
  'agent.capability.triageLine': '任务分诊：{names} · {outcome}',
  'agent.capability.triageLineBare': '任务分诊：{outcome}',
  'agent.capability.triageHit': '已注入',
  'agent.capability.triageLate': '晚到',
  'agent.capability.triageNone': '判定无需',
  'agent.capability.triageTimeout': '等待超时',
  'agent.capability.triageUnparsed': '无法解析',
  'agent.capability.triageFailed': '调用失败',
} as const;
