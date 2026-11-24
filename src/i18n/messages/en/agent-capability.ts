/**
 * Capability hints on the member "RSI Evolution" page: English copy.
 *
 * Hints remind the member's Agent that the router can draw, narrate and film, and can find
 * stock media. Keys use camelCase segments only.
 */
export const agentCapability = {
  'agent.capability.title': 'Capability hints',
  'agent.capability.hint':
    'When a request needs a picture, narration, a video or stock media, remind your Agent that the router can do it. When your request does not mention drawing or narration but the task clearly needs it, the router also judges that and reminds your Agent (this needs Reviews to be on).',
  'agent.capability.blockedMaster':
    'The Agent layer is switched off by an administrator, so there is nothing to remind your Agent about.',
  'agent.capability.blockedMember': 'Turn your Agent on first. Hints only work while it is on.',
  'agent.capability.blockedReflection':
    'Needs reviews to be on. Capability hints are decided during the review step, so turn on Reviews first.',
  'agent.capability.aboutQ': 'Does the router remind RSI Evolution that it can make images, video and speech?',
  'agent.capability.aboutA':
    'When your request asks for a picture, narration, a video or stock media and an administrator has switched this on, a short hint tells your Agent that the router can do it and how to call it. A request that does not ask for any of that gets nothing. Turn it off under Settings, or send the header x-aragon-capabilities: off.',
  'agent.capability.simulateTitle': 'Simulate tools',
  'agent.capability.simulateShell': 'Has a shell tool',
  'agent.capability.simulateHint':
    'A client with a shell tool gets a full card. Without one, the preview shows a pointer to the Studio instead.',
  'agent.capability.segment': 'Capability hint',
  'agent.capability.kind': 'Capability hint',
  'agent.capability.passPlaceholder':
    'The pass in the preview is a placeholder. A real request carries a short-lived pass.',
  'agent.capability.manifestLine': 'Capability hint: {names}, {mode}, {units} units',
  'agent.capability.modeCard': 'full card',
  'agent.capability.modeContinue': 'short reminder',
  'agent.capability.modePointer': 'pointer to the Studio',
  'agent.capability.modeReminder': 'task reminder',
  'agent.capability.modeMenu': 'arrival menu',
  'agent.capability.sourceLexicon': 'word list',
  'agent.capability.sourceReflection': 'review',
  'agent.capability.sourceGap': 'gap check',
  'agent.capability.sourceSticky': 'follow-up',
  'agent.capability.sourceIntake': 'task triage',
  'agent.capability.sourceMenu': 'arrival menu',
  'agent.capability.runHint': 'Capability hint: {names} · {sources}',
  'agent.capability.needChip': 'Need: {id}',
  'agent.capability.previewNoTriage':
    'The preview does not simulate task triage: whether a task is judged to need a capability depends on the fast model.',
  'agent.capability.triageKind': 'Task triage',
  'agent.capability.triageLine': 'Task triage: {names} · {outcome}',
  'agent.capability.triageLineBare': 'Task triage: {outcome}',
  'agent.capability.triageHit': 'injected',
  'agent.capability.triageLate': 'arrived late',
  'agent.capability.triageNone': 'judged not needed',
  'agent.capability.triageTimeout': 'timed out',
  'agent.capability.triageUnparsed': 'could not be read',
  'agent.capability.triageFailed': 'failed',
} as const;
