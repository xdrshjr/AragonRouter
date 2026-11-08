import type { api as EnApi } from '@/i18n/messages/en/api';

/** Simplified Chinese display copy for the two translatable transport messages. */
export const api: Record<keyof typeof EnApi, string> = {
  'api.sessionExpired': '登录已过期，请重新登录。',
  'api.adminRequired': '需要管理员权限。请让管理员为你的账号授予管理员角色。',
};
