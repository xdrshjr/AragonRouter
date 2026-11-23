/** Stable error codes of the agent layer (spec 7.1). Renaming one is a breaking change. */
export const AGENT_ERROR_STATUS = {
  AGENT_VALIDATION: 400,
  AGENT_CONFIRM_REQUIRED: 400,
  AGENT_SECRET_DETECTED: 422,
  AGENT_NOT_FOUND: 404,
  AGENT_CONFLICT: 409,
  AGENT_LIMIT_REACHED: 409,
  AGENT_FAST_UNAVAILABLE: 409,
  AGENT_FAST_FAILED: 502,
  AGENT_DISABLED: 403,
  AGENT_BUSY: 409,
  AGENT_UNPROBEABLE: 422,
  AGENT_PAYLOAD_TOO_LARGE: 413,
  AGENT_RATE_LIMITED: 429,
} as const;

export type AgentErrorCode = keyof typeof AGENT_ERROR_STATUS;

export class AgentError extends Error {
  readonly code: AgentErrorCode;
  readonly status: number;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(code: AgentErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AgentError';
    this.code = code;
    this.status = AGENT_ERROR_STATUS[code];
    this.details = details;
  }
}

export function validationError(path: string, message: string): AgentError {
  return new AgentError('AGENT_VALIDATION', message, { path });
}

export function notFoundError(what: string): AgentError {
  return new AgentError('AGENT_NOT_FOUND', `${what} not found`);
}

export function conflictError(message: string): AgentError {
  return new AgentError('AGENT_CONFLICT', message);
}
