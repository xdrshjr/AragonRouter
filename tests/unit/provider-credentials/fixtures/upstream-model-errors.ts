/**
 * Upstream error bodies the credential classifier must (not) read as "this key may not
 * use this model". Evidence level per row:
 *
 * - `documented`: wording quoted from the vendor's public API documentation / error list.
 * - `observed`: captured from a real upstream response.
 * - `synthetic`: written for this test to exercise a code path. It proves the regex
 *   branch, NOT that any vendor says it; do not cite it as "covers vendor X".
 *
 * No `observed` sample has been captured yet; add one here first, then widen the pattern.
 */
export type Evidence = 'documented' | 'observed' | 'synthetic';

export interface ModelErrorSample {
  name: string;
  evidence: Evidence;
  status: number;
  contentType: string;
  body: string;
  expected: 'model_denied' | 'invalid' | 'exhausted' | 'request';
}

const JSON_TYPE = 'application/json';

export const MODEL_ERROR_SAMPLES: ModelErrorSample[] = [
  {
    name: 'OpenAI: model does not exist or no access (404)',
    evidence: 'documented',
    status: 404,
    contentType: JSON_TYPE,
    body: '{"error":{"message":"The model `gpt-4` does not exist or you do not have access to it.","type":"invalid_request_error","code":"model_not_found"}}',
    expected: 'model_denied',
  },
  {
    name: 'OpenAI: model_not_found code only',
    evidence: 'synthetic',
    status: 404,
    contentType: JSON_TYPE,
    body: '{"error":{"code":"model_not_found","message":"No such model"}}',
    expected: 'model_denied',
  },
  {
    name: 'permission wording naming the model (403)',
    evidence: 'synthetic',
    status: 403,
    contentType: JSON_TYPE,
    body: '{"error":{"type":"permission_error","message":"Your API key does not have permission to use the specified model"}}',
    expected: 'model_denied',
  },
  {
    name: 'dotted model id: gpt-4.1 not allowed for this key',
    evidence: 'synthetic',
    status: 403,
    contentType: JSON_TYPE,
    body: '{"error":{"message":"The model `gpt-4.1` is not allowed for this key"}}',
    expected: 'model_denied',
  },
  {
    name: 'dotted model id: claude-3.5-sonnet not authorized',
    evidence: 'synthetic',
    status: 403,
    contentType: JSON_TYPE,
    body: '{"error":{"message":"You are not authorized to use model claude-3.5-sonnet-20241022"}}',
    expected: 'model_denied',
  },
  {
    name: 'permission_error that mentions the model elsewhere in the body',
    evidence: 'synthetic',
    status: 403,
    contentType: JSON_TYPE,
    body: '{"type":"error","error":{"type":"permission_error","message":"Not enabled for model claude-opus-4"}}',
    expected: 'model_denied',
  },
  {
    name: 'quota wins over model wording',
    evidence: 'synthetic',
    status: 403,
    contentType: JSON_TYPE,
    body: '{"error":{"code":"insufficient_quota","message":"You exceeded your current quota for this model"}}',
    expected: 'exhausted',
  },
  {
    name: 'Anthropic generic permission_error (no model word) stays invalid',
    evidence: 'documented',
    status: 403,
    contentType: JSON_TYPE,
    body: '{"type":"error","error":{"type":"permission_error","message":"Your API key does not have permission to use the specified resource."}}',
    expected: 'invalid',
  },
  {
    name: 'revoked key wording',
    evidence: 'synthetic',
    status: 403,
    contentType: JSON_TYPE,
    body: '{"error":{"message":"invalid x-api-key"}}',
    expected: 'invalid',
  },
  {
    name: 'empty 403 body',
    evidence: 'synthetic',
    status: 403,
    contentType: JSON_TYPE,
    body: '',
    expected: 'invalid',
  },
  {
    name: '404 JSON without model wording is the request, not the key',
    evidence: 'synthetic',
    status: 404,
    contentType: JSON_TYPE,
    body: '{"error":{"message":"Not found"}}',
    expected: 'request',
  },
];
