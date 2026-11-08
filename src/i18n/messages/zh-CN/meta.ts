import type { meta as EnMeta } from '@/i18n/messages/en/meta';

/** Simplified Chinese page titles. `titleTemplate` is a brand string and stays as it is. */
export const meta: Record<keyof typeof EnMeta, string> = {
  'meta.site.defaultTitle': 'AragonRouter 控制台',
  'meta.site.titleTemplate': '%s · AragonRouter',
  'meta.site.description': 'AragonRouter 管理控制台：转发 API 密钥、上游服务商、请求日志与用量。',
  'meta.site.openGraphTitle': 'AragonRouter 控制台',
  'meta.site.openGraphDescription':
    '自托管 Anthropic 与 OpenAI 兼容转发网关：API 密钥、上游服务商、请求日志与用量。',
  'meta.console.title': '控制台',
  'meta.login.title': '登录',
  'meta.providerKeys.title': '服务商密钥',
};
