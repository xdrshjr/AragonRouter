import type { meta as EnMeta } from '@/i18n/messages/en/meta';

/** Simplified Chinese page titles. `titleTemplate` is a brand string and stays as it is. */
export const meta: Record<keyof typeof EnMeta, string> = {
  'meta.site.defaultTitle': 'AragonRouter 控制台',
  'meta.site.titleTemplate': '%s · AragonRouter',
  'meta.site.description':
    'AragonRouter · AI 协同进化路由平台。通过自托管网关转发模型请求，按需启用 Agent 记忆。',
  'meta.site.openGraphTitle': 'AragonRouter 控制台',
  'meta.console.title': '控制台',
  'meta.login.title': '登录',
  'meta.providerKeys.title': '服务商密钥',
};
