/**
 * The Chinese tree, merged the same way as the English one.
 *
 * Typed `Record<MessageKey, string>` against the English tree, so a key that exists in
 * English but not here (or the other way round) fails `tsc --noEmit` instead of surfacing
 * as an English sentence inside a Chinese screen.
 */
import type { MessageKey } from '@/i18n/messages/en';
import { agent } from '@/i18n/messages/zh-CN/agent';
import { agentCapability } from '@/i18n/messages/zh-CN/agent-capability';
import { api } from '@/i18n/messages/zh-CN/api';
import { auth } from '@/i18n/messages/zh-CN/auth';
import { billing } from '@/i18n/messages/zh-CN/billing';
import { capability } from '@/i18n/messages/zh-CN/capability';
import { common } from '@/i18n/messages/zh-CN/common';
import { egress } from '@/i18n/messages/zh-CN/egress';
import { graph } from '@/i18n/messages/zh-CN/graph';
import { docs } from '@/i18n/messages/zh-CN/docs';
import { install } from '@/i18n/messages/zh-CN/install';
import { intelligence } from '@/i18n/messages/zh-CN/intelligence';
import { intelligenceCapability } from '@/i18n/messages/zh-CN/intelligence-capability';
import { landing } from '@/i18n/messages/zh-CN/landing';
import { media } from '@/i18n/messages/zh-CN/media';
import { meta } from '@/i18n/messages/zh-CN/meta';
import { nav } from '@/i18n/messages/zh-CN/nav';
import { overview } from '@/i18n/messages/zh-CN/overview';
import { skill } from '@/i18n/messages/zh-CN/skill';
import { shell } from '@/i18n/messages/zh-CN/shell';
import { trace } from '@/i18n/messages/zh-CN/trace';

export const zhCN: Record<MessageKey, string> = {
  ...common,
  ...nav,
  ...shell,
  ...auth,
  ...api,
  ...meta,
  ...capability,
  ...media,
  ...egress,
  ...overview,
  ...docs,
  ...install,
  ...agent,
  ...agentCapability,
  ...intelligence,
  ...intelligenceCapability,
  ...billing,
  ...landing,
  ...skill,
  ...graph,
  ...trace,
};
