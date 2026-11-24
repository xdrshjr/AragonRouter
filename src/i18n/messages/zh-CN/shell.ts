import type { shell as EnShell } from '@/i18n/messages/en/shell';

/** Simplified Chinese copy of the console shell (rail, topbar, masks, footer). */
export const shell: Record<keyof typeof EnShell, string> = {
  'shell.skipToContent': '跳到主要内容',
  'shell.nav.open': '打开导航',
  'shell.drawer.label': '控制台导航',
  'shell.sections.label': '控制台分区',
  'shell.badge.adminOnly': '仅管理员',
  'shell.badge.admin': '管理员',
  'shell.inbox.waiting': '{count} 项待确认',
  'shell.role.admin': '管理员',
  'shell.role.member': '成员',
  'shell.session.checking': '正在检查登录状态',
  'shell.signIn': '登录',
  'shell.signInOther': '换一个账号登录',
  'shell.signOut': '退出登录',
  'shell.signingOut': '正在退出…',
  'shell.signedOutToast': '已退出登录',
  'shell.theme.toLight': '亮色',
  'shell.theme.toDark': '暗色',
  'shell.theme.toLightAria': '切换到亮色主题',
  'shell.theme.toDarkAria': '切换到暗色主题',
  'shell.locale.toZh': '中文',
  'shell.locale.toEn': 'EN',
  'shell.locale.toZhAria': '切换到中文',
  'shell.locale.toEnAria': '切换到英文 (English)',
  'shell.product.definition': 'AI 协同进化路由平台',
  'shell.brand.home': 'AragonRouter 首页',
  'shell.product.tagline': '一个入口，连接模型与记忆',
  'shell.product.intro':
    '通过同一个自托管网关转发 Anthropic 与 OpenAI 兼容请求。'
    + '模型支持 Agent 记忆且账号已启用时，后续请求可复用你保存的笔记和偏好。',
  'shell.rail.platform': '平台',
  'shell.rail.guestHint': '登录后即可打开你的页面。控制台识别出你的身份后，分区会出现在这里。',
  'shell.rail.relayLabel': '转发',
  'shell.rail.relayPrefix': '客户端流量由',
  'shell.rail.relaySuffix': ' 提供。',
  'shell.footer.note':
    'AragonRouter 会把请求转发到你配置的上游。凭证在静态存储时加密，本控制台永不回显。',
  'shell.guestMask.title': '登录后查看此面板',
  'shell.guestMask.description':
    '控制台外壳对所有人开放，但面板数据绑定到账号。登录即可载入你自己的用量、请求日志、'
    + '可用模型与客户端密钥；管理员还会看到整个实例的页面。',
  'shell.guestMask.action': '登录',
  'shell.guestMask.registerAction': '注册账号',
  'shell.guestMask.footNote': '浏览外壳无需登录。在你登录之前，不会请求任何面板数据。',
  'shell.guestMask.openLoginPage': '打开完整登录页',
  'shell.adminRequired.title': '需要管理员权限',
  'shell.adminRequired.description':
    '此页面管理整个实例，因此仅限管理员。你自己的凭证、用量、请求日志、可用模型与账号设置'
    + '对你的账号开放：请使用「我的凭证」「概览」「日志」「模型」「设置」，'
    + '或请管理员提升此账号。',
  'shell.adminRequired.selfServiceLabel': '对你开放的页面',
};
