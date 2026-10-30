import {
  AUTO_DISABLE_MAX,
  CREDENTIAL_NOTE_MAX_LENGTH,
  PATROL_INTERVAL_MAX,
  PATROL_INTERVAL_MIN,
  RPM_LIMIT_MAX,
  RPM_LIMIT_MIN,
  type CredentialPublic,
  type UpdateCredentialPayload,
} from '@/components/console/types';
import { expiryInputValue } from '@/components/console/credential-view';

/**
 * Editable metadata of a key (note, expiry, soft RPM cap) as form text, with the checks
 * that mirror the gateway's. The gateway stays the authority; these only spare a round trip.
 */

export interface CredentialMetaValues {
  note: string;
  /** `YYYY-MM-DD` from a date input, or `''` for "never". */
  expiresOn: string;
  /** Digits, or `''` for "no cap". */
  rpmLimit: string;
}

export interface CredentialMetaErrors {
  note?: string;
  expiresOn?: string;
  rpmLimit?: string;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const END_OF_DAY_MS = 24 * 60 * 60 * 1000 - 1;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export function metaValuesOf(credential: CredentialPublic): CredentialMetaValues {
  return {
    note: credential.note ?? '',
    expiresOn: expiryInputValue(credential.expiresAt),
    rpmLimit: credential.rpmLimit === null ? '' : String(credential.rpmLimit),
  };
}

export function validateNote(raw: string): string | null {
  if (CONTROL_CHARACTERS.test(raw.replace(/\n/g, ' '))) {
    return 'The note contains characters that are not allowed.';
  }
  if (raw.trim().length > CREDENTIAL_NOTE_MAX_LENGTH) {
    return `The note must be at most ${CREDENTIAL_NOTE_MAX_LENGTH} characters.`;
  }
  return null;
}

/** A blank value clears the cap. */
export function validateRpmText(raw: string): string | null {
  const text = raw.trim();
  if (text.length === 0) return null;
  const value = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isInteger(value) || value < RPM_LIMIT_MIN || value > RPM_LIMIT_MAX) {
    return `Enter a whole number between ${RPM_LIMIT_MIN} and ${RPM_LIMIT_MAX}, or leave it empty.`;
  }
  return null;
}

/** A blank value clears the expiry; a day that is already over is refused. */
export function validateExpiryText(raw: string, now: number): string | null {
  const text = raw.trim();
  if (text.length === 0) return null;
  const start = DATE_ONLY.test(text) ? Date.parse(`${text}T00:00:00.000Z`) : Number.NaN;
  if (!Number.isFinite(start)) return 'Choose a date.';
  if (start + END_OF_DAY_MS <= now) return 'Choose today or a later day.';
  return null;
}

export function validateCredentialMeta(
  values: CredentialMetaValues,
  now: number,
): CredentialMetaErrors {
  const errors: CredentialMetaErrors = {};
  const note = validateNote(values.note);
  if (note) errors.note = note;
  const expiresOn = validateExpiryText(values.expiresOn, now);
  if (expiresOn) errors.expiresOn = expiresOn;
  const rpmLimit = validateRpmText(values.rpmLimit);
  if (rpmLimit) errors.rpmLimit = rpmLimit;
  return errors;
}

/**
 * The PATCH body for what changed; `null` when nothing did. An unchanged expiry is not
 * sent at all, because the gateway refuses a date in the past - saving only a new note on
 * an expired key must still work.
 */
export function buildMetaPatch(
  saved: CredentialMetaValues,
  edited: CredentialMetaValues,
): UpdateCredentialPayload | null {
  const patch: UpdateCredentialPayload = {};
  if (edited.note.trim() !== saved.note.trim()) {
    patch.note = edited.note.trim().length > 0 ? edited.note.trim() : null;
  }
  if (edited.expiresOn.trim() !== saved.expiresOn.trim()) {
    patch.expiresAt = edited.expiresOn.trim().length > 0 ? edited.expiresOn.trim() : null;
  }
  if (edited.rpmLimit.trim() !== saved.rpmLimit.trim()) {
    patch.rpmLimit = edited.rpmLimit.trim().length > 0 ? Number(edited.rpmLimit.trim()) : null;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/* ----------------------------------------------------------- patrol settings --- */

export interface PatrolFormValues {
  enabled: boolean;
  intervalMin: string;
  autoDisableAfter: string;
}

export interface PatrolFormErrors {
  intervalMin?: string;
  autoDisableAfter?: string;
}

function wholeNumberError(raw: string, min: number, max: number): string | null {
  const text = raw.trim();
  const value = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isInteger(value) || value < min || value > max) {
    return `Enter a whole number between ${min} and ${max}.`;
  }
  return null;
}

export function validatePatrolForm(values: PatrolFormValues): PatrolFormErrors {
  const errors: PatrolFormErrors = {};
  const interval = wholeNumberError(values.intervalMin, PATROL_INTERVAL_MIN, PATROL_INTERVAL_MAX);
  if (interval) errors.intervalMin = interval;
  const auto = wholeNumberError(values.autoDisableAfter, 0, AUTO_DISABLE_MAX);
  if (auto) errors.autoDisableAfter = auto;
  return errors;
}
