/**
 * English copy for the two transport messages the UI is allowed to translate.
 *
 * The transport constants themselves stay English forever (they are part of the wire
 * contract, pinned by `tests/ui/pages.test.ts`); `api-error-copy.ts` maps them onto these
 * keys at the display edge. Anything else the server says is shown verbatim.
 */
export const api = {
  'api.sessionExpired': 'Your session has expired. Sign in again.',
  'api.adminRequired':
    'Administrator access required. Ask an administrator to grant your account the admin role.',
  // Media plane error codes (spec 7.5): each says what went wrong and what to do next.
  'api.mediaError.invalidRequest':
    'The request was rejected: a field is missing or invalid. Check the form and try again.',
  'api.mediaError.textTooLong':
    'The text is longer than this voice allows. Shorten it or split it into parts.',
  'api.mediaError.invalidCursor':
    'The page position is no longer valid, or the upstream was disabled. Reload the list.',
  'api.mediaError.noCredential':
    'This upstream has no credential to test with. Add a key to its pool first.',
  'api.mediaError.confirmRequired':
    'This sample is billed. Tick the confirmation box to run it.',
  'api.mediaError.authenticationError':
    'You are not signed in, or the session has ended. Sign in again.',
  'api.mediaError.capabilityDisabled':
    'This capability is switched off. An administrator can switch it on in Capabilities.',
  'api.mediaError.tierDenied':
    'Your account tier is not allowed to use this capability. Ask an administrator to open it.',
  'api.mediaError.notFound':
    'That item does not exist or does not belong to you. Refresh the list.',
  'api.mediaError.jobAlreadyFinished':
    'The job has already finished, so there is nothing left to cancel.',
  'api.mediaError.scopeChanged':
    'The set of credentials changed since you looked. Review the new count and try again.',
  'api.mediaError.conflict': 'That name is already taken. Choose another name.',
  'api.mediaError.requestTooLarge':
    'The request is too large. Send less data per request.',
  'api.mediaError.assetTooLarge':
    'The file is larger than the allowed asset size. Use a smaller file.',
  'api.mediaError.storageQuotaExceeded':
    'The storage limit of this account is used up. Delete old assets, then try again.',
  'api.mediaError.unsupportedMedia':
    'This file type is not supported. Use a common image, video or audio format.',
  'api.mediaError.contentRejected':
    'The upstream rejected the content. Change the prompt and try again.',
  'api.mediaError.quotaExceeded':
    'The daily quota is used up. It resets at 00:00 UTC, or an administrator can raise it.',
  'api.mediaError.tooManyInflight':
    'Too many requests are running at once. Wait for one to finish and retry.',
  'api.mediaError.tooManyJobs':
    'Too many video jobs are active. Wait for one to finish before submitting another.',
  'api.mediaError.upstreamRateLimited':
    'Every credential of this upstream is rate limited. Retry shortly, or add more keys.',
  'api.mediaError.probeThrottled':
    'Tests are throttled to protect the upstream. Wait a few seconds and test again.',
  'api.mediaError.upstreamUnavailable':
    'The upstream could not be reached or answered with an error. Retry later; if it keeps ' +
    'happening, check the provider status page.',
  'api.mediaError.invalidProviderResponse':
    'The upstream answered with something unusable. Retry; if it persists, tell the provider.',
  'api.mediaError.capabilityNotConfigured':
    'This capability is not set up yet. An administrator has to add an upstream and a key.',
  'api.mediaError.capabilityUnavailable':
    'Every credential of the upstream failed (invalid, out of balance or not enabled). ' +
    'Check them in Capabilities.',
  'api.mediaError.egressUnavailable':
    'No egress node is available for this upstream. Check the airport binding or allow ' +
    'direct fallback.',
  'api.mediaError.upstreamTimeout':
    'The upstream did not answer in time. Retry, or raise the upstream timeout.',
  // Task-level error codes of a video job (the sixth, invalid_provider_response, shares a key).
  'api.jobError.submissionUnknown':
    'We could not confirm that the upstream accepted the job. Check the provider console ' +
    'before retrying, or you may be billed twice.',
  'api.jobError.upstreamGenerationFailed':
    'The upstream failed to generate the result. Change the prompt or retry.',
  'api.jobError.upstreamTaskExpired':
    'The upstream task expired before it finished. Submit it again.',
  'api.jobError.localDeadlineExceeded':
    'The job ran past its time limit. Submit it again.',
  'api.jobError.assetDownloadFailed':
    'The upstream finished but the result could not be downloaded. Retry the job.',
} as const;
