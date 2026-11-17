import type { nav as EnNav } from '@/i18n/messages/en/nav';

/** Simplified Chinese labels and hints of the twelve navigation entries (≤ 5 Han per label). */
export const nav: Record<keyof typeof EnNav, string> = {
  'nav.overview.label': '概览',
  'nav.overview.hint': '流量、延迟与错误',
  'nav.keys.label': 'API 密钥',
  'nav.keys.hint': '签发与吊销客户端密钥',
  'nav.providers.label': '服务商',
  'nav.providers.hint': '上游凭证与健康状态',
  'nav.airports.label': '机场',
  'nav.airports.hint': '订阅、出网节点与健康状态',
  'nav.models.label': '模型',
  'nav.models.hint': '模型目录与档位授权',
  'nav.routes.label': '路由',
  'nav.routes.hint': '虚拟模型与上游目标池',
  'nav.capabilities.label': '能力管理',
  'nav.capabilities.hint': '图片、视频、语音与检索的上游',
  'nav.media.label': '创作室',
  'nav.media.hint': '生成图片、视频与语音，或检索素材',
  'nav.logs.label': '日志',
  'nav.logs.hint': '每一次转发的请求',
  'nav.users.label': '用户',
  'nav.users.hint': '控制台账号、角色与权限',
  'nav.myKeys.label': '我的凭证',
  'nav.myKeys.hint': '你自己的客户端密钥',
  'nav.settings.label': '设置',
  'nav.settings.hint': '注册开关与运行环境',
};
