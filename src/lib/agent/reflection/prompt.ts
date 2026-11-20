/** Bump with any wording change so a captured request names the rules the reviewer was given. */
export const REVIEW_PROMPT_VERSION = 'review-v1-2026-11';

/** The reviewer's system prompt (a protocol text for the model, therefore English). */
export function buildReviewSystem(maxChars: number, focus: string): string {
  const extra = focus.trim() ? `Additional focus from the operator: ${focus.trim()}\n` : '';
  return [
    'You are a fast reviewer watching another agent work. You see a short digest of its recent turns: the goal,',
    'the tools it called, and the tail of what it said.',
    'Answer ONE question: is this run still on track for the goal?',
    'If it is, reply with EXACTLY: OK - on track.',
    `If it is not, reply with plain prose naming the single most useful correction - at most ${maxChars} characters,`,
    'no preamble, no code fences, no lists, no headings. Write in the language of the goal.',
    'Things worth saying: repeated edits with no verification, a failing tool call that was ignored, work that has',
    'drifted from the goal, an obvious cheaper route.',
    'Things not worth saying: style opinions, praise, restating what the agent did.',
    `${extra}You cannot run tools and you are not talking to the user. You are advising the agent, and it will decide.`,
  ].join('\n');
}
