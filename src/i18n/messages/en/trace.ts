/**
 * Copy of the request-forensics drawer (C-TRACE).
 *
 * `en` is the shape authority (`src/i18n/messages/index.ts:17`): `zh-CN/trace.ts` is checked
 * against this object at compile time, so a key that only exists here is a build error rather
 * than an English sentence on a Chinese screen.
 *
 * Every key below is referenced by `src/components/console/trace/**` or by the log list; the
 * repository's `no dead copy` guard fails the build for a key nobody reads.
 */
export const trace = {
  'trace.title': 'Request forensics',
  'trace.subtitle': 'Everything the gateway saw, decided and sent for this request.',
  'trace.open': 'Open forensics',
  'trace.loading': 'Reading the evidence',
  'trace.error.load': 'The evidence for this request could not be read.',
  'trace.copy': 'Copy',
  'trace.download': 'Download .json',
  'trace.wrap': 'Soft wrap',
  'trace.expand': 'Expand original',

  // --- the seven tabs (spec §8.2) -------------------------------------------
  'trace.tab.overview': 'Overview',
  'trace.tab.request': 'Request',
  'trace.tab.rsi': 'RSI injection',
  'trace.tab.inspector': 'Inspector',
  'trace.tab.upstream': 'Upstream',
  'trace.tab.response': 'Response',
  'trace.tab.timeline': 'Timeline',
  'trace.shortcuts.title': 'Keyboard shortcuts',
  'trace.shortcuts.escape': 'Close the drawer',
  'trace.shortcuts.injection': 'Go to the injection tab',
  'trace.shortcuts.response': 'Go to the response tab',
  'trace.shortcuts.help': 'Show this list',

  // --- capture state and mode (spec §6.1) -----------------------------------
  'trace.state.open': 'Capturing',
  'trace.state.closed': 'Complete',
  'trace.state.partial': 'Partial',
  'trace.state.aborted': 'Aborted',
  'trace.state.failed': 'Capture failed',
  'trace.state.partialHint': 'Some evidence was skipped or truncated; the gaps are marked below.',
  'trace.state.abortedHint': 'The client disconnected before the answer finished.',
  'trace.state.failedHint':
    'The evidence could not be written. The request and its log row are unaffected.',
  'trace.mode.meta': 'Metadata only',
  'trace.mode.full': 'Full text',
  'trace.mode.hint':
    'Metadata mode records phases and counters only; no request or response text was stored.',

  // --- overview -------------------------------------------------------------
  'trace.overview.status': 'Status',
  'trace.overview.model': 'Model',
  'trace.overview.routeModel': 'Route',
  'trace.overview.upstreamModel': 'Upstream model',
  'trace.overview.latency': 'Duration',
  'trace.overview.protocol': 'Protocol',
  'trace.overview.stream': 'Streaming',
  'trace.overview.streamYes': 'SSE',
  'trace.overview.streamNo': 'Buffered',
  'trace.overview.user': 'Account',
  'trace.overview.key': 'Key',
  'trace.overview.tokens': 'Tokens',
  'trace.overview.bytes': 'Evidence size',
  'trace.overview.truncated': 'Truncated',
  // The label above the count. Kept apart from `trace.overview.redactions`, which is a template
  // and rendered literally when used as a label.
  'trace.overview.redactionsLabel': 'Redaction',
  'trace.overview.redactions': 'Redacted {count} places',
  'trace.overview.redactionsNone': 'Nothing redacted',
  'trace.overview.expires': 'Kept until',
  'trace.overview.agentApplied': 'Agent augmentations',
  'trace.overview.rsiSummary': 'Review {reflection} · gene {gene} · memory {memory}',
  'trace.overview.rsiNone': 'The agent layer did not intervene in this request.',

  // --- request --------------------------------------------------------------
  'trace.request.original': 'What the client sent',
  'trace.request.rewritten': 'What the gateway sent',
  'trace.request.diff': 'Injected by the gateway',
  'trace.request.reserialized':
    'This is a re-serialised view, not the original bytes: the body stream is consumed before capture starts.',
  'trace.request.notInjected': 'Nothing was added before forwarding.',

  // --- RSI ------------------------------------------------------------------
  'trace.rsi.full': 'Injected text',
  'trace.rsi.items': 'Injected entries',
  'trace.rsi.unitsUsed': '{used} of {budget} units',
  'trace.rsi.unitsReview': 'Review',
  'trace.rsi.placement': 'Placement',
  'trace.rsi.placement.tail': 'Appended after the conversation',
  'trace.rsi.placement.system': 'Merged into the system prompt',
  'trace.rsi.none': 'Nothing was injected into this request.',
  'trace.rsi.noneHint': 'The envelope was empty, or every candidate was dropped by the budget.',
  'trace.rsi.notCaptured': 'The injected text was not stored for this request.',
  'trace.rsi.kind.gene': 'Gene',
  'trace.rsi.kind.memory': 'Memory',
  'trace.rsi.kind.skill': 'Skill card',
  'trace.rsi.kind.guidance': 'Organization guidance',
  'trace.rsi.kind.capability': 'Capability card',
  'trace.rsi.kind.graph': 'Workflow step',
  'trace.rsi.score': 'Score {score}',
  'trace.rsi.form.full': 'Full',
  'trace.rsi.form.compact': 'Compact',
  'trace.rsi.form.pinned': 'Pinned',
  'trace.rsi.degraded': 'Dropped by the budget',
  'trace.rsi.degradedReason.budget': 'did not fit the budget',
  'trace.rsi.degradedReason.form': 'no form fitted',
  'trace.rsi.degradedReason.skillError': 'the skill library failed',
  'trace.rsi.degradedReason.injectError': 'the injection failed',
  'trace.rsi.selectHint': 'Select an entry to highlight it in the text.',

  // --- inspector ------------------------------------------------------------
  'trace.inspector.review': 'Review',
  'trace.inspector.reviewNone': 'No review ran for this request.',
  'trace.inspector.delivery': 'Delivery',
  'trace.inspector.delivery.delivered': 'Reached the model',
  'trace.inspector.delivery.waiting': 'Parked for the next turn',
  'trace.inspector.delivery.undelivered': 'Expired before it was delivered',
  'trace.inspector.delivery.legacy': 'Recorded before delivery was tracked',
  'trace.inspector.maxChars': 'Length ceiling',
  'trace.inspector.adviceChars': 'Advice length',
  'trace.inspector.turn': 'Turn',
  'trace.inspector.prompt': 'Prompt sent to the fast model',
  'trace.inspector.reply': 'Raw reply',
  'trace.inspector.triage': 'Triage',
  'trace.inspector.triageNone': 'No triage decision was recorded.',
  'trace.inspector.fastCalls': 'Fast model calls',
  'trace.inspector.fastTokens': 'Fast model tokens',
  'trace.inspector.notCaptured': 'The inspector ran, but its prompt was not stored.',
  'trace.inspector.skipped': 'The review was skipped.',

  // --- upstream -------------------------------------------------------------
  'trace.upstream.attempt': 'Attempt {n}',
  'trace.upstream.credential': 'Credential',
  'trace.upstream.egress': 'Egress node',
  'trace.upstream.direct': 'Direct',
  'trace.upstream.retryable': 'Retryable',
  'trace.upstream.retryableYes': 'Another target could answer',
  'trace.upstream.retryableNo': 'Final answer',
  'trace.upstream.error': 'Failure',
  'trace.upstream.errorType': 'Type',
  'trace.upstream.strategy': 'Strategy',
  'trace.upstream.targets': 'Targets considered',
  'trace.upstream.none': 'No upstream call was made for this request.',
  'trace.upstream.notCaptured': 'The attempt chain was not stored for this request.',

  // --- response -------------------------------------------------------------
  'trace.response.full': 'Answer',
  'trace.response.tail': 'Stream tail',
  'trace.response.tailHint':
    'The client disconnected, so this is how far the parsed answer got - not the complete text.',
  'trace.response.stopReason': 'Stop reason',
  'trace.response.toolCalls': 'Tool calls',
  'trace.response.complete': 'Complete',
  'trace.response.aborted': 'Aborted',
  'trace.response.chars': '{count} characters',
  'trace.response.bytes': '{count} bytes',
  'trace.response.none': 'No answer text was stored for this request.',
  'trace.response.notCaptured': 'The parsed answer was not stored for this request.',
  'trace.response.parsedHint':
    'This is the answer as the gateway parsed it, not the raw upstream bytes.',

  // --- timeline -------------------------------------------------------------
  'trace.timeline.legend.ok': 'Complete',
  'trace.timeline.legend.skipped': 'Skipped',
  'trace.timeline.legend.truncated': 'Truncated',
  'trace.timeline.legend.failed': 'Failed',
  'trace.timeline.legend.aborted': 'Aborted',
  'trace.timeline.legend.denied': 'Denied',
  'trace.timeline.stageCount': '{total} phases, {skipped} not recorded',
  'trace.timeline.bodyCount': '{count} stored bodies',

  // --- stages and outcomes --------------------------------------------------
  'trace.stage.ingress': 'Arrival',
  'trace.stage.guard': 'Access check',
  'trace.stage.agentPlan': 'Agent planning',
  'trace.stage.agentFast': 'Fast model call',
  'trace.stage.agentReview': 'Review decision',
  'trace.stage.agentInject': 'RSI injection',
  'trace.stage.route': 'Route selection',
  'trace.stage.upstream': 'Upstream attempt',
  'trace.stage.tap': 'Answer observed',
  'trace.stage.response': 'Delivered',
  'trace.stage.persist': 'Evidence written',
  'trace.outcome.ok': 'OK',
  'trace.outcome.skipped': 'Skipped',
  'trace.outcome.failed': 'Failed',
  'trace.outcome.truncated': 'Truncated',
  'trace.outcome.aborted': 'Aborted',
  'trace.outcome.denied': 'Denied',

  // --- empty states (spec §8.3: never a blank cell) -------------------------
  'trace.empty.notCaptured': 'Not captured',
  'trace.empty.notCapturedHint': 'This request was not captured, or the capture failed.',
  'trace.empty.noBodies': 'No text stored',
  'trace.empty.metaMode': 'Metadata only',
  'trace.empty.truncated': 'Truncated',
  'trace.empty.truncatedHint':
    'Stored up to the size limit. The byte count and digest describe the full redacted text; the stored text is shorter.',
  'trace.empty.budget': 'Skipped by the trace budget',
  'trace.empty.flushFailed': 'Writing the evidence failed',
  'trace.empty.flushFailedHint': 'The request and its log row were written normally.',

  // --- list -----------------------------------------------------------------
  'trace.list.badge': 'RSI',
  'trace.list.badgeHint': 'Review {reflection} · gene {gene} · memory {memory}',
  'trace.list.traceOpen': 'Open the evidence',
  'trace.list.traceMissing': 'No evidence was captured',
  'trace.member.onlyAdmin': 'Full evidence is visible to an administrator only.',
};
