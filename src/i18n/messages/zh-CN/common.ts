import type { common as EnCommon } from '@/i18n/messages/en/common';

/**
 * Simplified Chinese copy of the design system's shared words.
 *
 * Typed as `Record<keyof typeof EnCommon, string>`, so a key added to the English file
 * without a translation is a compile error rather than an English phrase in a Chinese UI.
 * Punctuation follows the design's style rules: full-width for sentences, none on labels.
 */
export const common: Record<keyof typeof EnCommon, string> = {
  'common.state.loading': '加载中',
  'common.state.working': '处理中',
  'common.state.never': '从未',
  'common.actions.cancel': '取消',
  'common.actions.confirm': '确认',
  'common.actions.copied': '已复制',
  'common.a11y.notifications': '通知',
  'common.a11y.dismissNotification': '关闭通知',
  'common.a11y.closeDialog': '关闭对话框',
  'common.a11y.closePanel': '关闭面板',
  'common.a11y.copyToClipboard': '复制到剪贴板',
  'common.a11y.copiedToClipboard': '已复制到剪贴板',
  'common.error.title': '出错了',
  'common.confirm.typePrefix': '输入',
  'common.confirm.typeSuffix': '以确认。',
  'common.confirm.typeAria': '输入 {value} 以确认',
  'common.time.justNow': '刚刚',
  'common.time.minutesAgo': '{count} 分钟前',
  'common.time.hoursAgo': '{count} 小时前',
  'common.time.daysAgo': '{count} 天前',
  'common.baseUrl.title': '网关地址',
  'common.baseUrl.derived': '由当前访问地址自动推导',
  'common.baseUrl.anthropic': 'Anthropic 客户端',
  'common.baseUrl.openai': 'OpenAI 兼容客户端',
  'common.baseUrl.messages': 'Anthropic 消息接口',
  'common.baseUrl.chat': 'OpenAI 对话补全接口',
  'common.baseUrl.endpoints': '完整端点',
  'common.baseUrl.models': '模型发现',
  'common.baseUrl.copy': '复制',
  'common.baseUrl.copyAnthropic': '复制 Anthropic 基础地址',
  'common.baseUrl.copyOpenai': '复制 OpenAI 兼容基础地址',
  'common.baseUrl.differs': '已配置 PUBLIC_BASE_URL：{origin}',
  'common.baseUrl.privateHint': '当前为内网地址，对外请以你的域名为准。',
};
