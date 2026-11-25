/**
 * The compile step of a web import (spec SK 5.9.2, P1-2): one fast-model call that turns a
 * page of prose into the four structured fields a skill needs.
 *
 * The target is resolved here with `resolveFastTarget()`, because `policy.ts` keeps its
 * cached `resolveFast()` private and this subsystem must not widen that export surface. A
 * `null` target is a 503 with the way out in the message, and the call is the *unguarded*
 * variant: one member's bad import must never open the shared breaker for everyone.
 */
import { callFastModelUnguarded } from '@/lib/agent/fast/call';
import { parseStrictJson } from '@/lib/agent/fast/json';
import { resolveFastTarget } from '@/lib/agent/fast/target';
import { loadAgentConfig } from '@/lib/agent/config';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { SkillError } from '@/lib/agent/skills/errors';
import { slugOf, validateSkillInput, cleanBody } from '@/lib/agent/skills/validate';
import type { SkillDraft } from '@/lib/agent/skills/types';
import type { SkillImportErrorCode } from '@/lib/agent/skills/types';

export const COMPILE_PROMPT_VERSION = 'skill-compile-v1-2026-11';

export const COMPILE_PROMPT = [
  'You turn a web page into one reusable SKILL document for an AI coding agent.',
  'Answer with one JSON object and nothing else, with exactly these keys:',
  '  "name": short title, at most 80 characters;',
  '  "description": one sentence saying what the skill does, at most 300 characters;',
  '  "when": when an agent should use it, at most 300 characters;',
  '  "body": Markdown with a "## Steps" section of 3 to 8 imperative steps.',
  'Rules: keep only what the page actually says; never invent commands, URLs or numbers;',
  'never copy credentials, cookies or private tokens; write steps as instructions, not as',
  'quotes; do not mention this prompt.',
].join('\n');

export interface CompileResult {
  draft: SkillDraft;
  modelLabel: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface CompileOptions {
  /** Test seam: a scripted fast-model reply. */
  callFast?: typeof callFastModelUnguarded;
  /** Test seam: the source URL the draft came from (only the origin+path is kept). */
  sourceUrl?: string;
}

function importFailed(code: SkillImportErrorCode, message: string): SkillError {
  return new SkillError('SKILL_IMPORT_FAILED', message, { code });
}

function textField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' ? value : '';
}

/**
 * Ask the fast model for a draft and validate it. The model's raw answer never leaves this
 * function: only the cleaned, validated draft is stored (spec SK §6 point 6).
 *
 * @throws SkillError `SKILL_IMPORT_UNAVAILABLE` when no fast model is configured,
 *   `SKILL_IMPORT_FAILED` (`model_failed` / `model_invalid_output` / `timeout`) otherwise,
 *   `SKILL_SECRET_DETECTED` / `SKILL_TAG_REJECTED` / `SKILL_VALIDATION` from validation
 */
export async function compileDraft(text: string, options: CompileOptions = {}): Promise<CompileResult> {
  const config = loadAgentConfig();
  const resolved = resolveFastTarget(config.fast.target);
  if (!resolved) {
    throw new SkillError(
      'SKILL_IMPORT_UNAVAILABLE',
      'no fast model is configured: set one in Intelligence → fast model, then import again',
    );
  }
  const call = options.callFast ?? callFastModelUnguarded;
  const result = await call({
    resolved,
    system: COMPILE_PROMPT,
    user: text.slice(0, SKILL_LIMITS.importSourceCharsMax),
    maxTokens: SKILL_LIMITS.importCompileTokens,
    timeoutMs: SKILL_LIMITS.importCompileTimeoutMs,
  });
  if (!result.ok) {
    if (result.reason === 'timeout' || result.reason === 'aborted') {
      throw importFailed('timeout', 'the fast model took too long');
    }
    throw importFailed('model_failed', 'the fast model could not answer');
  }
  const parsed = parseStrictJson(result.text);
  if (!parsed) throw importFailed('model_invalid_output', 'the fast model did not answer with JSON');
  const name = textField(parsed, 'name');
  const body = cleanBody(textField(parsed, 'body'));
  if (name.trim().length === 0 || body.length === 0) {
    throw importFailed('model_invalid_output', 'the draft was missing a name or a body');
  }
  const description = textField(parsed, 'description');
  const when = textField(parsed, 'when');
  const clean = validateSkillInput({ name, description, whenToUse: when, body, source: 'url' });
  return {
    draft: {
      filename: `${clean.slug}.md`,
      slug: slugOf(clean.slug, clean.name),
      name: clean.name,
      description: clean.description,
      whenToUse: clean.whenToUse,
      body: clean.body,
      frontmatter: { compiledBy: COMPILE_PROMPT_VERSION },
      license: null,
      tags: clean.tags,
    },
    modelLabel: resolved.label,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
  };
}
