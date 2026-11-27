/**
 * The English tree: one namespace per file, merged into a single flat key map.
 *
 * `MessageKey` is derived from this object, so the shell-side namespaces are always
 * present and a panel namespace is only added on the line where its first key lands
 * (a namespace file with no consumer would be dead copy - `CLAUDE.md` §四).
 */
import { agent } from '@/i18n/messages/en/agent';
import { agentCapability } from '@/i18n/messages/en/agent-capability';
import { api } from '@/i18n/messages/en/api';
import { auth } from '@/i18n/messages/en/auth';
import { billing } from '@/i18n/messages/en/billing';
import { capability } from '@/i18n/messages/en/capability';
import { common } from '@/i18n/messages/en/common';
import { egress } from '@/i18n/messages/en/egress';
import { graph } from '@/i18n/messages/en/graph';
import { docs } from '@/i18n/messages/en/docs';
import { install } from '@/i18n/messages/en/install';
import { intelligence } from '@/i18n/messages/en/intelligence';
import { intelligenceCapability } from '@/i18n/messages/en/intelligence-capability';
import { landing } from '@/i18n/messages/en/landing';
import { media } from '@/i18n/messages/en/media';
import { meta } from '@/i18n/messages/en/meta';
import { nav } from '@/i18n/messages/en/nav';
import { overview } from '@/i18n/messages/en/overview';
import { skill } from '@/i18n/messages/en/skill';
import { shell } from '@/i18n/messages/en/shell';
import { trace } from '@/i18n/messages/en/trace';

export const en = {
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

/** Every key the console can translate. Chinese must define exactly the same set. */
export type MessageKey = keyof typeof en;
