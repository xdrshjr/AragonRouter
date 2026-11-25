/**
 * Error codes of the skill library (spec §7.1). `SKILL_ERROR_STATUS` is the single source of
 * truth for the HTTP status of each code: the routes never decide one themselves.
 *
 * Deliberately a separate table from `AGENT_ERROR_STATUS` (lesson L-3/L-4): `SKILL_*` codes do
 * not fit the closed `AgentErrorCode` union, and 503 (`SKILL_IMPORT_UNAVAILABLE`) means
 * something an agent error would call a 409 conflict.
 */

export const SKILL_ERROR_STATUS = {
  SKILL_VALIDATION: 400,
  SKILL_TAG_REJECTED: 400,
  SKILL_SECRET_DETECTED: 422,
  SKILL_NOT_FOUND: 404,
  SKILL_CONFLICT: 409,
  SKILL_LIMIT_REACHED: 409,
  SKILL_PAYLOAD_TOO_LARGE: 413,
  SKILL_URL_REJECTED: 400,
  SKILL_IMPORT_UNAVAILABLE: 503,
  SKILL_IMPORT_FAILED: 502,
  SKILL_DISABLED: 403,
} as const;

export type SkillErrorCode = keyof typeof SKILL_ERROR_STATUS;

export class SkillError extends Error {
  readonly code: SkillErrorCode;
  readonly status: number;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(code: SkillErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.status = SKILL_ERROR_STATUS[code];
    this.details = details;
  }
}

/** A field failed validation; `field` names it so the editor can highlight it. */
export function skillValidationError(field: string, message: string): SkillError {
  return new SkillError('SKILL_VALIDATION', message, { field });
}

/** Not there, or not the caller's: one 404 for both, so there is no existence oracle. */
export function skillNotFoundError(what = 'skill'): SkillError {
  return new SkillError('SKILL_NOT_FOUND', `${what} not found`);
}

export function skillConflictError(message: string, details?: Record<string, unknown>): SkillError {
  return new SkillError('SKILL_CONFLICT', message, details);
}

export function skillLimitError(message: string, details?: Record<string, unknown>): SkillError {
  return new SkillError('SKILL_LIMIT_REACHED', message, details);
}

export function skillTooLargeError(message: string): SkillError {
  return new SkillError('SKILL_PAYLOAD_TOO_LARGE', message);
}
