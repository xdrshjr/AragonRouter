/**
 * The add / edit credential forms as plain data.
 *
 * A pasted key is a secret: the draft is the only place it lives in the browser, it is never
 * echoed back (a row shows `keyHint`), and `emptyAddDraft()` is what the dialog resets to when
 * it closes, so reopening it never shows the previous key (lesson L-14).
 */

import type {
  AddCredentialsInput,
  BulkCredentialRequest,
  CredentialDto,
  UpdateCredentialPayload,
} from '@/components/console/capability-types';
import {
  CAPABILITY_CREDENTIALS_MAX,
  CREDENTIAL_LABEL_MAX,
  CREDENTIAL_NOTE_MAX,
} from '@/components/console/capability-types';

export type AddMode = 'single' | 'paste';

export interface AddDraft {
  mode: AddMode;
  key: string;
  label: string;
  note: string;
  /** `YYYY-MM-DD` from a date input; empty means the key never expires. */
  expiresOn: string;
  rpmLimit: string;
  /** One key per line for the paste mode. */
  pasted: string;
  labelPrefix: string;
}

export type FormProblem =
  | 'keyRequired'
  | 'labelRequired'
  | 'pasteRequired'
  | 'labelTooLong'
  | 'noteTooLong'
  | 'expiryInvalid'
  | 'rpmInvalid';

const RPM_MAX = 100_000;
const DATE_INPUT = /^\d{4}-\d{2}-\d{2}$/;

/** A blank add form; also what a closed dialog is reset to. */
export function emptyAddDraft(mode: AddMode = 'single'): AddDraft {
  return {
    mode,
    key: '',
    label: '',
    note: '',
    expiresOn: '',
    rpmLimit: '',
    pasted: '',
    labelPrefix: '',
  };
}

/** True when nothing secret is left in the draft. */
export function isAddDraftWiped(draft: AddDraft): boolean {
  return draft.key === '' && draft.pasted === '';
}

/** The end of the chosen day in UTC, or `null` for an empty or malformed date. */
export function parseExpiryDate(text: string): number | null {
  if (!DATE_INPUT.test(text)) return null;
  const at = Date.parse(`${text}T23:59:59.000Z`);
  return Number.isNaN(at) ? null : at;
}

/** The `YYYY-MM-DD` of an instant, for a date input; empty when there is none. */
export function toDateInput(at: number | null): string {
  return at === null ? '' : new Date(at).toISOString().slice(0, 10);
}

function parseRpm(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,6}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 1 && value <= RPM_MAX ? value : null;
}

interface SharedFields {
  label: string;
  note: string;
  expiresOn: string;
  rpmLimit: string;
}

function sharedProblem(fields: SharedFields): FormProblem | null {
  if (fields.label.trim().length > CREDENTIAL_LABEL_MAX) return 'labelTooLong';
  if (fields.note.trim().length > CREDENTIAL_NOTE_MAX) return 'noteTooLong';
  if (fields.expiresOn !== '' && parseExpiryDate(fields.expiresOn) === null) {
    return 'expiryInvalid';
  }
  if (fields.rpmLimit.trim() !== '' && parseRpm(fields.rpmLimit) === null) return 'rpmInvalid';
  return null;
}

/** The first problem of an add form, or `null` when it may be sent. */
export function validateAddDraft(draft: AddDraft): FormProblem | null {
  if (draft.mode === 'paste') {
    return draft.pasted.trim().length === 0 ? 'pasteRequired' : null;
  }
  if (draft.key.trim().length === 0) return 'keyRequired';
  return sharedProblem(draft);
}

/** The `POST` body: one key with its details, or the pasted block with a label prefix. */
export function buildAddInput(draft: AddDraft): AddCredentialsInput {
  if (draft.mode === 'paste') {
    const prefix = draft.labelPrefix.trim();
    return prefix.length > 0 ? { keys: draft.pasted, labelPrefix: prefix } : { keys: draft.pasted };
  }
  const input: Extract<AddCredentialsInput, { key: string }> = { key: draft.key.trim() };
  if (draft.label.trim().length > 0) input.label = draft.label.trim();
  if (draft.note.trim().length > 0) input.note = draft.note.trim();
  const expiresAt = parseExpiryDate(draft.expiresOn);
  if (expiresAt !== null) input.expiresAt = expiresAt;
  const rpm = parseRpm(draft.rpmLimit);
  if (rpm !== null) input.rpmLimit = rpm;
  return input;
}

export type EditDraft = SharedFields;

/** The edit form of an existing key (its secret is not part of it). */
export function draftFromCredential(credential: CredentialDto): EditDraft {
  return {
    label: credential.label,
    note: credential.note ?? '',
    expiresOn: toDateInput(credential.expiresAt),
    rpmLimit: credential.rpmLimit === null ? '' : String(credential.rpmLimit),
  };
}

/** The first problem of an edit form, or `null`. */
export function validateEditDraft(draft: EditDraft): FormProblem | null {
  if (draft.label.trim().length === 0) return 'labelRequired';
  return sharedProblem(draft);
}

/** The `PATCH` body of an edit: only what differs, with `null` clearing a note, expiry or limit. */
export function buildUpdatePatch(
  credential: CredentialDto,
  draft: EditDraft,
): UpdateCredentialPayload {
  const patch: UpdateCredentialPayload = {};
  if (draft.label.trim() !== credential.label) patch.label = draft.label.trim();
  const note = draft.note.trim();
  if (note !== (credential.note ?? '')) patch.note = note.length > 0 ? note : null;
  if (toDateInput(credential.expiresAt) !== draft.expiresOn) {
    patch.expiresAt = parseExpiryDate(draft.expiresOn);
  }
  const rpm = draft.rpmLimit.trim() === '' ? null : parseRpm(draft.rpmLimit);
  if (rpm !== credential.rpmLimit) patch.rpmLimit = rpm;
  return patch;
}

/** The pool's capacity, restated for the paste hint. */
export const POOL_CAPACITY = CAPABILITY_CREDENTIALS_MAX;

/**
 * The request of "clear failed keys": delete by scope, carrying the count the administrator
 * just confirmed. The server recounts and answers `409 scope_changed` (with the real number)
 * when the pool changed since, so it never deletes a key nobody looked at.
 */
export function buildClearFailedRequest(expectedCount: number): BulkCredentialRequest {
  return { action: 'delete', scope: { status: 'failed' }, expectedCount };
}
