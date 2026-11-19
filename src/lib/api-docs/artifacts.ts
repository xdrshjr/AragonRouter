import { createHash } from 'node:crypto';
import type { Locale } from '@/i18n/types';
import type { DocArtifact, DocManifest } from '@/shared/api-docs/types';
import { DOCS_VERSION } from '@/shared/api-docs/catalog';
import { renderReferenceMarkdown } from '@/shared/api-docs/markdown';
import { renderSkillMarkdown } from '@/shared/api-docs/skill';
import { renderSkillRuntimeSource } from '@/shared/api-docs/runtime-source';

function buildArtifact(
  kind: 'skill' | 'reference', locale: Locale, body: string,
): DocArtifact {
  return {
    path: `/api/docs/${kind}?lang=${locale}`,
    file: kind === 'skill' ? 'SKILL.md' : 'references/api-reference.md',
    bytes: Buffer.byteLength(body, 'utf8'),
    sha256: createHash('sha256').update(body, 'utf8').digest('hex'),
  };
}

/** Hash the actual portable bodies; no database, environment or origin participates. */
export function buildDocManifest(locale: Locale): DocManifest {
  const runtime = renderSkillRuntimeSource();
  return {
    schemaVersion: 1, docsVersion: DOCS_VERSION, locale,
    artifacts: {
      skill: buildArtifact('skill', locale, renderSkillMarkdown(locale)),
      reference: buildArtifact('reference', locale, renderReferenceMarkdown(locale)),
    },
    runtime: { file: 'scripts/aragon.mjs', path: '/api/docs/runtime', schemaVersion: 1,
      bytes: Buffer.byteLength(runtime),
      sha256: createHash('sha256').update(runtime).digest('hex') },
  };
}
