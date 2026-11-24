/**
 * The "Capability awareness" tab of the administrator Intelligence console: English copy.
 *
 * Written for the operator who decides whether the router reminds users' Agents that it can
 * generate images, video and speech and find stock media. Keys use camelCase segments only.
 */
export const intelligenceCapability = {
  'intelligence.tabs.capability': 'Capability awareness',
  'intelligence.capability.title': 'Capability awareness',
  'intelligence.capability.description':
    'Remind your users’ Agents that the router can generate images, video and speech and find stock media, so people who only set up the LLM connection get those abilities without installing a Skill. Nothing changes until the switch below is on.',
  'intelligence.capability.loadFailed': 'Capability data could not be loaded',

  // Settings card
  'intelligence.capability.settingsTitle': 'Settings',
  'intelligence.capability.settingsDescription':
    'A short hint is added to the request the Agent sends to the model, and only when the request calls for one.',
  'intelligence.capability.masterLabel':
    'Remind Agents that the router can make images, video and speech and find stock media',
  'intelligence.capability.estimate':
    'About 300-450 tokens are added when a hint is triggered, and none when it is not.',
  'intelligence.capability.sourcesTitle': 'When to remind',
  'intelligence.capability.sourceLexicon': 'Word list',
  'intelligence.capability.sourceLexiconHint':
    'Match the wording of the request against fixed rules. Instant and free.',
  'intelligence.capability.sourceReflection': 'Fast-model reflection',
  'intelligence.capability.sourceReflectionHint':
    'The fast model that already reviews the conversation also says which capability the user needs.',
  'intelligence.capability.sourceGap': 'Gap detection',
  'intelligence.capability.sourceGapHint':
    'Notice when an Agent tells the user it cannot do something the router could have done.',
  'intelligence.capability.sourceSticky': 'Follow-up',
  'intelligence.capability.noFastModelHint': 'No fast model is set, so this source cannot run.',
  'intelligence.capability.noFastModelLink': 'Open the Fast model tab',
  'intelligence.capability.passLabel': 'Give the Agent a short-lived pass',
  'intelligence.capability.passHint':
    'A scoped credential in the hint lets an Agent that cannot read its own API key make the call. When off, the hint tells it to use the same key as the LLM connection.',
  'intelligence.capability.passTtl': 'Pass lifetime (seconds)',
  'intelligence.capability.passTtlHint': 'How long a pass stays valid.',
  'intelligence.capability.originLabel': 'Public origin',
  'intelligence.capability.originHint':
    'The address printed in the hints, for example https://router.example.com. Leave it empty to use the address this console was opened from.',
  'intelligence.capability.originInvalid':
    'Enter a bare address such as https://router.example.com, without a path, query or credentials.',
  'intelligence.capability.originTooLong': 'The address is longer than 200 characters.',
  'intelligence.capability.detected': 'Detected: {origin}',
  'intelligence.capability.detectedNone': 'Detected: none',
  'intelligence.capability.excludeTitle': 'Leave out',
  'intelligence.capability.excludeHint':
    'A ticked capability is never offered in a hint, even when it is ready.',
  'intelligence.capability.advancedTitle': 'Advanced',
  'intelligence.capability.budgetLabel': 'Budget (units)',
  'intelligence.capability.budgetHint': 'The most the hint block may use.',
  'intelligence.capability.maxCardsLabel': 'Most cards per request',
  'intelligence.capability.maxCardsHint': 'How many capabilities one request may mention.',
  'intelligence.capability.stickyLabel': 'Follow-up turns',
  'intelligence.capability.stickyHint':
    'Turns a short reminder keeps going after the first hint. 0 turns it off.',
  'intelligence.capability.compactLabel': 'Short-form window (seconds)',
  'intelligence.capability.compactHint':
    'Within this time a repeated need gets the short form instead of the full card.',
  'intelligence.capability.pointerLabel': 'Point clients without a shell to the Studio',
  'intelligence.capability.pointerHint':
    'A client that cannot send an HTTP request gets a one-line pointer to the Media Studio instead of a card.',
  'intelligence.capability.save': 'Save changes',
  'intelligence.capability.revert': 'Revert',
  'intelligence.capability.saved': 'Capability settings saved',
  'intelligence.capability.saveFailed': 'Capability settings could not be saved',

  // Warnings
  'intelligence.capability.warnOriginHttp':
    'The origin uses plain HTTP, so a pass would travel unencrypted. Use an HTTPS origin in production.',
  'intelligence.capability.warnOriginLoopback':
    'The origin points at this machine (localhost). A client on another machine cannot reach it. Set the public origin.',
  'intelligence.capability.warnNothingReady':
    'None of the six capabilities can be served right now, so no hint will be added. Set up a provider on the Capabilities page.',
  'intelligence.capability.warnReflectionOff':
    'Hints ride on reflection, and reflection is off for every model, so no member will be reminded. Turn it on for at least one model in the Models tab.',

  // Coverage card
  'intelligence.capability.coverageTitle': 'Coverage',
  'intelligence.capability.coverageDescription':
    'Which capabilities can be served and who may use them. Counts cover the last {days} days.',
  'intelligence.capability.coverageEmpty': 'No capability data yet.',
  'intelligence.capability.colCapability': 'Capability',
  'intelligence.capability.colReadiness': 'Readiness',
  'intelligence.capability.colTiers': 'Tiers allowed',
  'intelligence.capability.colHints': 'Offered',
  'intelligence.capability.colFollowed': 'Followed',
  'intelligence.capability.colUnmet': 'Unmet',
  'intelligence.capability.goConfigure': 'Go configure',
  'intelligence.capability.excludedBadge': 'Left out',

  // Dry run
  'intelligence.capability.dryRunTitle': 'Dry run',
  'intelligence.capability.dryRunDescription':
    'See what the router would add to a request. Nothing is sent to a model and nothing is saved.',
  'intelligence.capability.dryRunText': 'User message',
  'intelligence.capability.dryRunTextHint': 'Up to {max} characters.',
  'intelligence.capability.dryRunShell': 'The client has a shell tool',
  'intelligence.capability.dryRunTier': 'Tier',
  'intelligence.capability.dryRunRun': 'Run',
  'intelligence.capability.dryRunRunning': 'Running',
  'intelligence.capability.dryRunFailed': 'The dry run failed.',
  'intelligence.capability.examplesTitle': 'Try an example',
  'intelligence.capability.exampleZh': 'Chinese request, should trigger',
  'intelligence.capability.exampleEn': 'English request, should trigger',
  'intelligence.capability.exampleNegative': 'Should stay silent (a Docker image, not a picture)',
  'intelligence.capability.hitsTitle': 'What matched',
  'intelligence.capability.hitsNone': 'No rule matched this message.',
  'intelligence.capability.executorTitle': 'Client executor',
  'intelligence.capability.executorShell': 'Shell tool',
  'intelligence.capability.executorScript': 'Script runner',
  'intelligence.capability.executorGetOnly': 'Fetch only',
  'intelligence.capability.executorNone': 'No usable tool',
  'intelligence.capability.executorShellHint':
    'Can run curl, so it gets the full card with ready-to-run commands.',
  'intelligence.capability.executorScriptHint':
    'Can run code that sends HTTP requests, so it gets the full card.',
  'intelligence.capability.executorGetOnlyHint':
    'Can only fetch pages, so it gets a pointer to the Studio page.',
  'intelligence.capability.executorNoneHint':
    'Has no way to send a request, so it gets a pointer to the Studio page.',
  'intelligence.capability.usableTitle': 'Usable right now',
  'intelligence.capability.usableLine': 'Ready:',
  'intelligence.capability.unmetLine': 'Needed but not ready:',
  'intelligence.capability.listNone': 'none',
  'intelligence.capability.envelopeTitle': 'Block that would be added',
  'intelligence.capability.modeLine': 'Form: {mode}',
  'intelligence.capability.modeCard': 'Full card',
  'intelligence.capability.modeContinue': 'Short reminder',
  'intelligence.capability.modePointer': 'Pointer to the Studio',
  'intelligence.capability.modeNone': 'Nothing added',
  'intelligence.capability.envelopeNone': 'Nothing would be added to this request.',
  'intelligence.capability.envelopeCopy': 'Copy block',
  'intelligence.capability.copyUnavailable':
    'Copying is not available in this browser. Select the text and copy it by hand.',
  'intelligence.capability.unitsOf': '{units} of {budget} units',
  'intelligence.capability.reasonsTitle': 'Why',
  'intelligence.capability.reasonsNone': 'No further notes.',
  'intelligence.capability.reasonNoIntent': 'The message does not ask for any capability.',
  'intelligence.capability.reasonUnmet':
    'A capability was asked for but cannot be served now, so it is left out.',
  'intelligence.capability.reasonNothingUsable': 'Nothing asked for can be served right now.',
  'intelligence.capability.reasonNoExecutor':
    'This client cannot send a request itself, so it gets a pointer instead of a card.',
  'intelligence.capability.reasonNothingPlaced':
    'The block did not fit the budget or the origin is unknown, so nothing is added.',

  // Adoption card
  'intelligence.capability.adoptionTitle': 'Adoption and sources',
  'intelligence.capability.adoptionDescription':
    'A hint is followed when the same key calls that capability within 30 minutes of it.',
  'intelligence.capability.windowLabel': 'Time window',
  'intelligence.capability.window7': '7 days',
  'intelligence.capability.window30': '30 days',
  'intelligence.capability.adoptionEmptyTitle': 'No hints offered yet',
  'intelligence.capability.adoptionEmptyBody':
    'Nothing was offered, followed or left unmet in the last {days} days.',
  'intelligence.capability.adoptionRate': 'Adoption {percent}%',
  'intelligence.capability.notEnoughData': 'Not enough data',
  'intelligence.capability.barHints': '{name}: hints offered',
  'intelligence.capability.barFollowed': '{name}: hints followed',
  'intelligence.capability.rowCounts': '{hints} offered, {followed} followed',
  'intelligence.capability.sourcesDistribution': 'Where hints came from',
  'intelligence.capability.executorsDistribution': 'What clients can run',
  'intelligence.capability.countShare': '{count} ({share}%)',
  'intelligence.capability.unclassifiedTitle': 'Unclassified tool names',
  'intelligence.capability.unclassifiedHint': 'Used to extend the executor table.',
  'intelligence.capability.unclassifiedNone': 'Every tool name seen was classified.',
  'intelligence.capability.unclassifiedName': 'Tool name',
  'intelligence.capability.unclassifiedCount': 'Seen',
  'intelligence.capability.countersTitle': 'Counters since the process started',
  'intelligence.capability.counterNoExecutor': 'No executor',
  'intelligence.capability.counterNoExecutorHint':
    'Hints that became a pointer because the client had no way to call.',
  'intelligence.capability.counterNoOrigin': 'No origin',
  'intelligence.capability.counterNoOriginHint':
    'Hints skipped because no valid origin was known. Set the public origin.',
  'intelligence.capability.counterNeedInvalid': 'Invalid need',
  'intelligence.capability.counterNeedInvalidHint':
    'Reflection answers that named a capability the router does not have.',
  'intelligence.capability.counterPassFailed': 'Pass failed',
  'intelligence.capability.counterPassFailedHint':
    'Hints skipped because a pass could not be issued.',

  // Task triage settings
  'intelligence.capability.sourceIntake': 'Task triage',
  'intelligence.capability.modeReminder': 'Task reminder',
  'intelligence.capability.intakeTitle': 'Task triage',
  'intelligence.capability.intakeLabel':
    'As soon as a task arrives, let the fast model judge whether it needs a router capability',
  'intelligence.capability.intakeHint':
    'A task the word list cannot read (for example "build a homepage for a coffee shop") waits up to {seconds} s in its first request while the fast model judges it. A request the word list already recognises never waits.',
  'intelligence.capability.intakeWaitLabel': 'Longest wait (ms)',
  'intelligence.capability.intakeWaitHint':
    'How long a first request may wait for the fast model.',
  'intelligence.capability.intakeWaitOverFast':
    'The fast model times out after {timeout} ms, so the wait is capped at {effective} ms. Raise the timeout on the Fast model tab to wait longer.',
  'intelligence.capability.intakeAdvancedTitle': 'More triage options',
  'intelligence.capability.intakeDetachLabel': 'Do not wait when the word list already matched',
  'intelligence.capability.intakeDetachHint':
    'The request goes out at once with the word-list card. The fast model judges in the background and its answer rides on a later request.',
  'intelligence.capability.intakeFollowLabel':
    'Keep reminding about capabilities the Agent has not used yet',
  'intelligence.capability.intakeFollowHint':
    'Later requests of the same task carry a short reminder until the Agent calls the capability. Turn it off to fall back to the plain follow-up.',

  // Gate chain
  'intelligence.capability.chainTitle': 'Why did RSI Evolution get no hint?',
  'intelligence.capability.chainDescription':
    'Walk one request through every gate between the Agent and a hint. All fifteen gates are listed, not only the first closed one.',
  'intelligence.capability.chainModel': 'Model',
  'intelligence.capability.chainNoModels': 'No model is configured yet, so there is nothing to check.',
  'intelligence.capability.chainModelsFailed': 'The model list could not be loaded.',
  'intelligence.capability.chainCheck': 'Check',
  'intelligence.capability.chainChecking': 'Checking',
  'intelligence.capability.chainFailed': 'The check failed.',
  'intelligence.capability.chainEmpty': 'Pick a model and a tier, then press Check.',
  'intelligence.capability.chainListLabel': 'Gates between the Agent and a hint',
  'intelligence.capability.chainSummaryPass':
    'All gates passed: the next matching request will get a hint.',
  'intelligence.capability.chainSummaryOne': '1 gate did not pass: {names}',
  'intelligence.capability.chainSummaryMany': '{count} gates did not pass: {names}',
  'intelligence.capability.chainStatePass': 'Passed',
  'intelligence.capability.chainStateFail': 'Not passed',
  'intelligence.capability.chainStateSkip': 'Not applicable',
  'intelligence.capability.chainCode': 'Code: {code}',
  'intelligence.capability.chainStepLayer': 'Agent layer on this host',
  'intelligence.capability.chainStepAgentEnabled': 'Agent layer master switch',
  'intelligence.capability.chainStepSubject': 'The key has an active owner',
  'intelligence.capability.chainStepMemberAgent': 'The member’s Agent is on',
  'intelligence.capability.chainStepModelPolicy': 'Reflection is on for the model',
  'intelligence.capability.chainStepTierGrant': 'The tier may use it',
  'intelligence.capability.chainStepMemberReflection': 'The member’s reviews are on',
  'intelligence.capability.chainStepMemberHints': 'The member’s capability hints are on',
  'intelligence.capability.chainStepCapabilityMaster': 'Capability awareness switch',
  'intelligence.capability.chainStepOrigin': 'A usable public origin is known',
  'intelligence.capability.chainStepFastModel': 'A fast model is set',
  'intelligence.capability.chainStepBreaker': 'The fast-model breaker is closed',
  'intelligence.capability.chainStepUsable': 'A capability is ready to offer',
  'intelligence.capability.chainStepExecutor': 'The client can send a request',
  'intelligence.capability.chainReasonLayer':
    'The Agent layer is switched off on this host (AGENT_LAYER=off). Nothing else takes effect until it is back on.',
  'intelligence.capability.chainReasonAgentEnabled':
    'The Agent layer master switch is off, so no request is touched.',
  'intelligence.capability.chainReasonSubject':
    'The key has no active owner: it is a system key, or its owner no longer exists or is disabled. Test with a member’s own key.',
  'intelligence.capability.chainReasonMemberAgent':
    'The member’s Agent is off, or an administrator disabled it for this member.',
  'intelligence.capability.chainReasonModelPolicy':
    'Reflection is not on for this model, so its requests are not reviewed.',
  'intelligence.capability.chainReasonTierGrant':
    'This tier is not allowed to use the Agent layer on this model.',
  'intelligence.capability.chainReasonMemberReflection':
    'The member turned Reviews off. Hints are decided in the review step.',
  'intelligence.capability.chainReasonMemberHints':
    'The member turned Capability hints off on their RSI Evolution page.',
  'intelligence.capability.chainReasonCapabilityMaster':
    'Capability awareness is switched off in the settings above.',
  'intelligence.capability.chainReasonOrigin':
    'No usable public origin is known, so there is no address to print in a hint. Set the public origin.',
  'intelligence.capability.chainReasonFastModel':
    'No fast model is set, so the review and triage sources cannot run.',
  'intelligence.capability.chainReasonBreaker':
    'The fast-model breaker is open after repeated failures. Hints from the fast model wait until it closes.',
  'intelligence.capability.chainReasonUsable':
    'No capability is ready, or every ready one is left out. Set up a provider on the Capabilities page.',
  'intelligence.capability.chainReasonExecutor':
    'The client has no shell or script tool, so it gets a pointer instead of a card.',
  'intelligence.capability.chainJumpOverview': 'Open the Overview',
  'intelligence.capability.chainJumpUsers': 'Open the Users tab',
  'intelligence.capability.chainJumpModels': 'Open the Models tab',
  'intelligence.capability.chainJumpTiers': 'Open the Tiers tab',
  'intelligence.capability.chainJumpSwitch': 'Go to the switch above',
  'intelligence.capability.chainJumpOrigin': 'Go to the public origin',
  'intelligence.capability.chainJumpCapabilities': 'Open the Capabilities page',

  // Trial with the real fast model
  'intelligence.capability.dryRunTextLong':
    'The plain dry run takes up to {max} characters. Use the fast-model trial for longer text.',
  'intelligence.capability.askFastRun': 'Try with the real fast model',
  'intelligence.capability.askFastRunning': 'Asking the fast model',
  'intelligence.capability.askFastNote':
    'This spends one fast-model call. It is not counted against any member and writes no activity row. Up to {max} characters.',
  'intelligence.capability.askFastFailed': 'The fast-model trial failed.',
  'intelligence.capability.askFastRateLimited':
    'Too many trials in the last minute. Wait a little and try again.',
  'intelligence.capability.askFastUnavailable':
    'No fast model can answer right now: none is set, or its breaker is open.',
  'intelligence.capability.askFastInvalid':
    'The server refused this text. Check that it is not empty or too long.',
  'intelligence.capability.askFastBusy': 'The server is busy. Try again in a moment.',
  'intelligence.capability.intakeResultTitle': 'Triage result',
  'intelligence.capability.intakeKind': 'Verdict',
  'intelligence.capability.intakeKindNeed': 'Needs a capability',
  'intelligence.capability.intakeKindNone': 'No capability needed',
  'intelligence.capability.intakeKindUnparsed': 'The reply did not follow the protocol',
  'intelligence.capability.intakeKindFailed': 'The fast-model call failed',
  'intelligence.capability.intakeKindTimeout': 'The fast model did not answer in time',
  'intelligence.capability.intakeNeeds': 'Capabilities',
  'intelligence.capability.intakeNote': 'Note for the Agent',
  'intelligence.capability.intakeNoteNone': 'No note.',
  'intelligence.capability.intakeNoteRejected': 'The note was dropped by the safety rules.',
  'intelligence.capability.intakeLatency': 'Took {ms} ms',
  'intelligence.capability.intakeEnvelope': 'What the Agent would receive',
  'intelligence.capability.intakeNoEnvelope': 'Nothing would be added to the request.',

  // Triage metrics
  'intelligence.capability.intakeMetricsTitle': 'Task triage',
  'intelligence.capability.intakeMetricsHint':
    'How often the fast model was asked about a new task, and how it went.',
  'intelligence.capability.intakeAsked': 'Triaged',
  'intelligence.capability.intakeHit': 'Hint placed',
  'intelligence.capability.intakeNone': 'Judged not needed',
  'intelligence.capability.intakeTimeout': 'Timed out',
  'intelligence.capability.intakeLate': 'Arrived late',
  'intelligence.capability.intakeUnparsed': 'Protocol not followed',
  'intelligence.capability.intakeNoteDropped': 'Note dropped',
  'intelligence.capability.intakeWaitTitle': 'Wait added to a first request',
  'intelligence.capability.intakeWaitLine': 'p50 {p50} ms, p95 {p95} ms',

  // Capability call closure (spec CG)
  'intelligence.capability.sourceMenu': 'arrival menu',
  'intelligence.capability.modeMenu': 'arrival menu',
  'intelligence.capability.closureTitle': 'Arrival menu and failure recovery',
  'intelligence.capability.menuLabel':
    'Send a short capability menu when a task arrives',
  'intelligence.capability.menuHint':
    'A deterministic block naming what this key can do over HTTP, at most once per task and under 320 characters. It needs no fast model, waits for nothing and never issues a pass.',
  'intelligence.capability.menuMaxIdsLabel': 'Capabilities in the menu',
  'intelligence.capability.menuMaxIdsHint':
    'Independent of the card limit: lowering one never shrinks the other.',
  'intelligence.capability.recoveryLabel': 'Answer a failed router call',
  'intelligence.capability.recoveryHint':
    'A failed media call gets the smallest block that changes the agent\'s next move: a fresh pass, the request fields, a short wait, or a final sentence with the Studio as the way out.',
  'intelligence.capability.recoveryEscalateLabel':
    'Include the request fields once per task',
  'intelligence.capability.recoveryEscalateHint':
    'The parameter-level block lists every field of the documented request body. At most once per task.',
  'intelligence.capability.recoveryMuteLabel': 'Quiet turns after a wait',
  'intelligence.capability.recoveryMuteHint':
    'How many later requests stay silent after the agent was told to wait.',
  'intelligence.capability.chainStepMenu': 'A task arrival gets the capability menu',
  'intelligence.capability.chainReasonMenu':
    'The arrival menu is switched off in the settings above. Cards and reminders are unaffected.',
  'intelligence.capability.reasonMenuOff': 'The arrival menu is switched off.',
  'intelligence.capability.reasonMenuSuperseded':
    'The triage answered this arrival, so the menu gave way to it.',
  'intelligence.capability.reasonMenuNoArrival':
    'This text is not a task arrival (too short, a slash command or a bare acknowledgement).',
  'intelligence.capability.reasonMenuNoSession':
    'A conversation key is needed to send the menu only once per task.',
  'intelligence.capability.reasonMenuDedup': 'This task already received its menu.',
  'intelligence.capability.reasonMenuEmpty':
    'Every usable capability is on the exclude list, so the menu would name nothing.',
  'intelligence.capability.reasonNoOrigin':
    'No usable public origin is known, so the menu has no address to point at.',
  'intelligence.capability.menuDecisionTitle': 'Arrival menu',
  'intelligence.capability.menuDecisionShow': 'The menu would be sent:',
  'intelligence.capability.menuDecisionHide': 'The menu would not be sent: {reason}',
} as const;
