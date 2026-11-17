/**
 * Freesound query vocabulary: the sound-type tag groups and the filter builder
 * (copied from `audio_search_service.py`, spec §4.6).
 */

/** "Sound type" -> a Solr tag group; the keys are the values the API accepts. */
export const AUDIO_TYPE_FILTERS: Readonly<Record<string, string>> = {
  music: 'tag:music OR tag:musical OR tag:song OR tag:melody',
  'sound-effect': 'tag:sound-effect OR tag:fx OR tag:effect OR tag:sfx',
  speech: 'tag:speech OR tag:voice OR tag:vocal OR tag:talk',
  ambient: 'tag:ambient OR tag:atmosphere OR tag:drone OR tag:pad',
  nature: 'tag:nature OR tag:natural OR tag:outdoor OR tag:environment',
};

export const AUDIO_TYPE_KEYS: readonly string[] = Object.keys(AUDIO_TYPE_FILTERS);

export interface FreesoundFilterInput {
  audioType?: string;
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
}

function buildDurationClause(min: number | undefined, max: number | undefined): string | null {
  if (min === undefined && max === undefined) return null;
  return `duration:[${min ?? '*'} TO ${max ?? '*'}]`;
}

/**
 * The `filter` query parameter: the duration range and the type tag group joined with
 * ` AND `, or `undefined` when nothing narrows the search.
 */
export function buildFreesoundFilter(input: FreesoundFilterInput): string | undefined {
  const clauses: string[] = [];
  const duration = buildDurationClause(input.minDurationSeconds, input.maxDurationSeconds);
  if (duration) clauses.push(duration);
  const type = input.audioType;
  if (type !== undefined && Object.hasOwn(AUDIO_TYPE_FILTERS, type)) {
    clauses.push(`(${AUDIO_TYPE_FILTERS[type]})`);
  }
  return clauses.length > 0 ? clauses.join(' AND ') : undefined;
}
