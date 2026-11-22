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
} as const;
