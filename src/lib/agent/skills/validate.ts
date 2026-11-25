/**
 * The single gate a skill passes before it is stored (spec SK 5.4.3, 5.10, 7.7).
 *
 * Two refusals live here and nowhere else: an envelope tag inside the text (it could forge or
 * close the injected block) and anything that looks like a credential (lesson R-SK-12). Both
 * name the field and never echo the match.
 */
import type { AgentTier } from '@/lib/agent/types';
import { sha256Hex, normalizeForFingerprint, singleLine, normalizeTags } from '@/lib/agent/text';
import { screenSecrets } from '@/lib/agent/secrets';
import { SKILL_LIMITS, isValidSkillFilePath, isValidSkillSlug, slugFromName } from '@/lib/agent/skills/limits';
import {
  skillLimitError,
  skillValidationError,
  SkillError,
} from '@/lib/agent/skills/errors';
import { SKILL_SOURCES, type CleanSkill, type Skill, type SkillInput, type SkillSource } from '@/lib/agent/skills/types';

/** Tags the envelope reserves for itself: text containing one is rejected at save time. */
const ENVELOPE_TAG =
  /<\s*\/?\s*(aragon_agent|memory|gene_context|agent_review|agent_notice|org_guidance|aragon_capabilities|aragon_skills)\b/i;

const TIERS: readonly AgentTier[] = ['basic', 'standard', 'premium'] as const;

function cleanLine(value: string): string {
  return singleLine(value).trim();
}

/** Multi-line text keeps its line breaks but loses CRLF, trailing spaces and blank runs. */
export function cleanBody(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function slugOf(candidate: string | undefined | null, fallbackName: string): string {
  const raw = (candidate ?? '').trim().toLowerCase();
  if (raw.length > 0 && isValidSkillSlug(raw)) return raw;
  const derived = slugFromName(raw.length > 0 ? raw : fallbackName);
  if (derived.length >= 2) return derived;
  throw skillValidationError('slug', 'a slug of 2-64 lowercase letters, digits or dashes is required');
}

/** `sha256(normalize(name) NUL normalize(body))`: the identity of a skill's content. */
export function fingerprintOf(name: string, body: string): string {
  return sha256Hex(`${normalizeForFingerprint(name)}\u0000${normalizeForFingerprint(body)}`);
}

function readString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw skillValidationError(field, `${field} must be a string`);
  return value;
}

function readBool(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw skillValidationError(field, `${field} must be a boolean`);
  return value;
}

function readArray(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw skillValidationError(field, `${field} must be an array`);
  return value.map((item) => {
    if (typeof item !== 'string') throw skillValidationError(field, `${field} must contain strings`);
    return item;
  });
}

/** `null` (explicitly "no scope"), an array of model names, or `undefined` for "unchanged". */
function readModels(value: unknown): string[] | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const list = readArray(value, 'models') ?? [];
  const out: string[] = [];
  for (const raw of list) {
    const model = raw.trim().toLowerCase();
    if (model.length === 0 || out.includes(model)) continue;
    if (model.length > 200) throw skillValidationError('models', 'a model name is too long');
    out.push(model);
  }
  if (out.length > SKILL_LIMITS.modelsMax) {
    throw skillLimitError(`at most ${SKILL_LIMITS.modelsMax} models per skill`);
  }
  return out;
}

function readTiers(value: unknown): AgentTier[] | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const list = readArray(value, 'tiers') ?? [];
  const out: AgentTier[] = [];
  for (const raw of list) {
    if ((TIERS as readonly string[]).includes(raw) && !out.includes(raw as AgentTier)) {
      out.push(raw as AgentTier);
    }
  }
  return out.length === 0 ? null : TIERS.filter((tier) => out.includes(tier));
}

/**
 * The provenance of the row. A create may name it (`adopted`, `bundle`, `url`), a patch may
 * not rewrite it, and anything unrecognised falls back to the row's current value.
 */
function readSource(value: unknown, base?: Skill): SkillSource {
  if (typeof value === 'string' && (SKILL_SOURCES as readonly string[]).includes(value)) {
    return value as SkillSource;
  }
  return base?.source ?? 'manual';
}

/** Every textual field of a skill at once, so one save cannot hide a key in a second field. */
function assertNoSecrets(fields: Record<string, string | null | undefined>): void {
  const field = screenSecrets(fields);
  if (field === null) return;
  throw new SkillError('SKILL_SECRET_DETECTED', `${field} looks like it contains a credential`, {
    field,
  });
}

/** Reject any text that carries an envelope tag: it could forge or close the injected block. */
export function assertNoEnvelopeTags(fields: Record<string, string | null | undefined>): void {
  for (const [field, value] of Object.entries(fields)) {
    if (typeof value === 'string' && ENVELOPE_TAG.test(value)) {
      throw new SkillError(
        'SKILL_TAG_REJECTED',
        `${field} contains a tag the gateway reserves: <aragon_agent>, <aragon_skills> and the other envelope tags are not allowed in skill text`,
        { field },
      );
    }
  }
}

/**
 * Validate a create (no `base`) or a patch (`base` supplies every field the patch omits) and
 * return the clean payload the repository writes. Nothing is stored here.
 *
 * @throws SkillError `SKILL_VALIDATION`, `SKILL_TAG_REJECTED`, `SKILL_SECRET_DETECTED` or
 *   `SKILL_LIMIT_REACHED`
 */
export function validateSkillInput(input: SkillInput, base?: Skill): CleanSkill {
  const source = input as Record<string, unknown>;
  const nameRaw = readString(source.name, 'name') ?? base?.name;
  const bodyRaw = readString(source.body, 'body') ?? base?.body;
  if (nameRaw === undefined) throw skillValidationError('name', 'name is required');
  if (bodyRaw === undefined) throw skillValidationError('body', 'body is required');

  const name = cleanLine(nameRaw);
  if (name.length === 0) throw skillValidationError('name', 'name is required');
  if (name.length > SKILL_LIMITS.nameMax) {
    throw skillValidationError('name', `name must be at most ${SKILL_LIMITS.nameMax} characters`);
  }

  const body = cleanBody(bodyRaw);
  if (body.length === 0) throw skillValidationError('body', 'body is required');
  if (body.length > SKILL_LIMITS.bodyMaxChars) {
    throw skillValidationError('body', `body must be at most ${SKILL_LIMITS.bodyMaxChars} characters`);
  }

  const description = cleanLine(readString(source.description, 'description') ?? base?.description ?? '');
  if (description.length > SKILL_LIMITS.descriptionMax) {
    throw skillValidationError('description', `description must be at most ${SKILL_LIMITS.descriptionMax} characters`);
  }
  const whenToUse = cleanLine(
    readString(source.whenToUse, 'whenToUse') ?? readString(source.when, 'when') ?? base?.whenToUse ?? '',
  );
  if (whenToUse.length > SKILL_LIMITS.whenMax) {
    throw skillValidationError('whenToUse', `whenToUse must be at most ${SKILL_LIMITS.whenMax} characters`);
  }

  const licenseRaw = source.license === undefined ? base?.license ?? null : source.license;
  if (licenseRaw !== null && typeof licenseRaw !== 'string') {
    throw skillValidationError('license', 'license must be a string or null');
  }
  const license = licenseRaw === null ? null : cleanLine(licenseRaw).slice(0, SKILL_LIMITS.licenseMax) || null;

  assertNoEnvelopeTags({ name, description, whenToUse, body });
  assertNoSecrets({ name, description, whenToUse, body, license: license ?? '' });

  const tagsInput = readArray(source.tags, 'tags') ?? base?.tags ?? [];
  const tags = normalizeTags(tagsInput, SKILL_LIMITS.tagsMax, SKILL_LIMITS.tagMax);
  assertNoEnvelopeTags({ tags: tags.join(' ') });
  assertNoSecrets({ tags: tags.join(' ') });

  const models = source.models === undefined ? base?.models ?? null : readModels(source.models) ?? null;
  const tiers = source.tiers === undefined ? base?.tiers ?? null : readTiers(source.tiers) ?? null;

  const enabled = readBool(source.enabled, 'enabled') ?? base?.enabled ?? true;
  const pinned = readBool(source.pinned, 'pinned') ?? base?.pinned ?? false;
  if (pinned && !enabled) throw skillValidationError('pinned', 'a disabled skill cannot be pinned');

  const slug = slugOf(readString(source.slug, 'slug') ?? base?.slug, name);
  const sourceUrlRaw = source.sourceUrl === undefined ? base?.sourceUrl ?? null : source.sourceUrl;
  if (sourceUrlRaw !== null && typeof sourceUrlRaw !== 'string') {
    throw skillValidationError('sourceUrl', 'sourceUrl must be a string or null');
  }

  const frontmatter = (base?.frontmatter ?? {}) as Record<string, unknown>;
  const note = cleanLine(readString(source.note, 'note') ?? '').slice(0, 200);

  return {
    slug,
    name,
    description,
    whenToUse,
    body,
    frontmatter,
    license,
    tags,
    models,
    tiers,
    enabled,
    pinned,
    source: readSource(source.source, base),
    sourceUrl: sourceUrlRaw,
    bytes: Buffer.byteLength(body, 'utf8'),
    fingerprint: fingerprintOf(name, body),
    note,
  };
}

export interface IncomingSkillFile {
  path: string;
  content: string;
}

/** Validate one attachment: path whitelist, size, envelope tags and secret screening. */
export function validateSkillFile(input: IncomingSkillFile): { path: string; content: string; bytes: number; sha256: string } {
  const raw = typeof input.path === 'string' ? input.path.trim() : '';
  if (!isValidSkillFilePath(raw)) {
    throw skillValidationError('path', 'path must look like references/x.md, scripts/y.sh or assets/z.png');
  }
  if (typeof input.content !== 'string') throw skillValidationError('content', 'content must be text');
  const bytes = Buffer.byteLength(input.content, 'utf8');
  if (bytes > SKILL_LIMITS.fileBytesMax) {
    throw skillTooLarge(`one attachment is limited to ${SKILL_LIMITS.fileBytesMax} bytes`);
  }
  assertNoEnvelopeTags({ [raw]: input.content });
  assertNoSecrets({ [raw]: input.content });
  return { path: raw, content: input.content, bytes, sha256: sha256Hex(input.content) };
}

function skillTooLarge(message: string): SkillError {
  return new SkillError('SKILL_PAYLOAD_TOO_LARGE', message);
}

/** Count and total-size ceilings of the attachment set (spec SK 7.7). */
export function assertFileBudget(count: number, totalBytes: number): void {
  if (count > SKILL_LIMITS.filesMax) {
    throw skillLimitError(`a skill may carry at most ${SKILL_LIMITS.filesMax} attachments`);
  }
  if (totalBytes > SKILL_LIMITS.filesBytesTotalMax) {
    throw skillLimitError(`attachments may total at most ${SKILL_LIMITS.filesBytesTotalMax} bytes`);
  }
}

/** True when the patch would change what the envelope or the reader sees. */
export function isContentPatch(patch: SkillInput): boolean {
  return (['name', 'description', 'whenToUse', 'body'] as const).some((key) => patch[key] !== undefined);
}
