import { AGENT_LIMITS } from '@/lib/agent/limits';
import { clip, singleLine } from '@/lib/agent/text';
import type { TurnFrame, TurnFrameTool } from '@/lib/agent/types';

const MAX_TOOLS_PER_FRAME = 12;

export interface DigestOptions {
  /** How many of the most recent frames to show. */
  contextTurns: number;
  /** Hard cap on the whole text; defaults to the review digest bound. */
  maxChars?: number;
}

function describeTool(tool: TurnFrameTool): string {
  const arg = tool.arg ? `(${singleLine(tool.arg)})` : '()';
  const mark = tool.pending ? ' [about to run]' : tool.isError ? ' FAILED' : '';
  return `${tool.name}${arg}${mark}`;
}

function renderFrame(frame: TurnFrame): string {
  const lines = [`Turn ${frame.index}:`];
  if (frame.tools.length > 0) {
    const shown = frame.tools.slice(0, MAX_TOOLS_PER_FRAME).map(describeTool);
    const extra = frame.tools.length - shown.length;
    lines.push(`  tools: ${shown.join(', ')}${extra > 0 ? `, +${extra} more` : ''}`);
  }
  const said = singleLine(frame.textTail);
  if (said) lines.push(`  said: ${said}`);
  return lines.join('\n');
}

/**
 * Bounded text a fast reviewer reads (spec 5.6.2): the goal plus the latest frames. Output
 * never exceeds `maxChars` whatever the conversation length; when it must shrink the oldest
 * frames go first, because the reviewer asks what happened just now.
 */
export function buildReviewDigest(
  goal: string,
  frames: readonly TurnFrame[],
  options: DigestOptions,
): string {
  const maxChars = options.maxChars ?? AGENT_LIMITS.digestMaxChars;
  const head = `Goal: ${clip(singleLine(goal), AGENT_LIMITS.goalChars)}`;
  const recent = frames.slice(Math.max(0, frames.length - Math.max(1, options.contextTurns)));
  const blocks = recent.map(renderFrame);
  while (blocks.length > 1 && [head, ...blocks].join('\n').length > maxChars) blocks.shift();
  return clip([head, ...blocks].join('\n'), maxChars);
}
