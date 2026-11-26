import type { CapabilityId } from '@/components/console/capability-types';
import type { Locale, MessageKey } from '@/i18n/types';

export type SnippetLanguage = 'curl' | 'powershell' | 'python' | 'node';
export type AgentTarget = 'codex' | 'claude' | 'cursor' | 'generic';
export type InstallShell = 'posix' | 'powershell';
/** The environment variables a `{placeholder}` may bind to. A closed union on purpose. */
export type PathBinding =
  | 'ARAGON_JOB_ID'
  | 'ARAGON_ASSET_ID'
  | 'ARAGON_CAPABILITY_ID'
  | 'ARAGON_SKILL_SLUG'
  | 'ARAGON_RUN_ID';

export type DocHeader =
  | 'anthropic-version' | 'Accept' | 'Content-Type' | 'Range' | 'If-None-Match';

export interface DocField {
  name: string;
  type: string;
  required: boolean;
  descriptionKey: MessageKey;
  defaultValue?: string;
  discoveryPath?: string;
}

/**
 * The one `{placeholder}` of an example and the environment binding it reads.
 *
 * The validator already proved the two agree, so a renderer may take the first entry
 * instead of hard-coding `{id}` - which is what lets a `{slug}` path render correctly.
 */
export function pathBindingOf(
  example: Pick<DocExample, 'pathParameters'>,
): { name: string; binding: string } | null {
  const first = Object.entries(example.pathParameters ?? {})[0];
  return first ? { name: first[0], binding: first[1] } : null;
}

export interface DocExample {
  id: string;
  titleKey: MessageKey;
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  pathParameters?: Readonly<Record<string, PathBinding>>;
  headers?: Readonly<Partial<Record<DocHeader, string>>>;
  body?: Readonly<Record<string, unknown>>;
  responseKind: 'json' | 'sse' | 'binary' | 'empty';
  workflowKind: 'request' | 'video-poll';
  successStatuses: readonly number[];
  responseContentTypes?: readonly string[];
  responseExample?: Readonly<Record<string, unknown>>;
  responseText?: string;
  noteKeys: readonly MessageKey[];
}

export interface DocOperation {
  id: string;
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  auth: 'key' | 'key-or-session';
  capabilityId?: CapabilityId;
  fields: readonly DocField[];
  successStatuses: readonly number[];
  examples: readonly DocExample[];
  responseType: string;
  sourcePath: string;
}

export interface DocSection {
  id: string;
  groupKey: MessageKey;
  titleKey: MessageKey;
  summaryKey: MessageKey;
  paragraphKeys: readonly MessageKey[];
  operations: readonly DocOperation[];
  relatedOperationIds?: readonly string[];
}

export interface DocArtifact {
  path: string;
  file: 'SKILL.md' | 'references/api-reference.md';
  bytes: number;
  sha256: string;
}

export interface DocManifest {
  schemaVersion: 1;
  docsVersion: string;
  locale: Locale;
  artifacts: { skill: DocArtifact; reference: DocArtifact };
  runtime?: SkillRuntimeArtifact;
}

export interface SkillRuntimeArtifact {
  file: 'scripts/aragon.mjs';
  path: '/api/docs/runtime';
  bytes: number;
  sha256: string;
  schemaVersion: 1;
}
