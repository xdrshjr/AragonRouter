/** Longest error preview kept in a log row. */
export const ERROR_PREVIEW_LIMIT = 800;
export const MODEL_MAX_LENGTH = 200;

/** The model name the client asked for, clipped to the column budget. */
export function modelFromBody(body: Record<string, unknown>): string | null {
  const model = body.model;
  return typeof model === 'string' && model.length > 0 ? model.slice(0, MODEL_MAX_LENGTH) : null;
}
