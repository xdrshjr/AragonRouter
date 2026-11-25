'use client';

import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Tabs } from '@/components/ui/Tabs';
import {
  countChars,
  countUnits,
  formatUnits,
  frontmatterSummary,
  isValidSlug,
  parseMarkdownBlocks,
  slugify,
  splitTagInput,
} from '@/components/console/skills/skills-view';
import { useI18n } from '@/i18n/LocaleProvider';

/** The body ceiling the table CHECK also enforces (`SKILL_LIMITS.bodyMaxChars`). */
const BODY_MAX_CHARS = 20000;
const DESCRIPTION_MAX = 300;
const WHEN_MAX = 300;
const NAME_MAX = 80;
const TAGS_MAX = 8;

/** What the editor edits. `tags` stays a comma-separated string in the UI. */
export interface SkillFormValue {
  slug: string;
  name: string;
  description: string;
  whenToUse: string;
  body: string;
  tags: string;
}

export interface SkillEditorProps {
  value: SkillFormValue;
  onChange: (next: SkillFormValue) => void;
  onSubmit: () => void;
  mode: 'create' | 'edit';
  busy?: boolean;
  /** Frontmatter of an uploaded or imported draft, when the editor was opened from one. */
  frontmatter?: Readonly<Record<string, unknown>> | null;
  /** Server-side field name of a validation failure (`details.field`). */
  invalidField?: string | null;
}

function splitTags(value: string): string[] {
  return splitTagInput(value);
}

/** The self-drawn Markdown preview: headings, lists, fenced code, paragraphs. */
function Preview({ markdown }: { markdown: string }): ReactNode {
  const { t } = useI18n();
  const blocks = parseMarkdownBlocks(markdown);
  if (blocks.length === 0) {
    return <p className="text-xs leading-5 text-muted">{t('skill.editor.previewEmpty')}</p>;
  }
  return (
    <div className="space-y-2">
      {blocks.map((block, index) => {
        if (block.kind === 'code') {
          return (
            <pre
              key={index}
              className="mono overflow-x-auto rounded-md bg-surface-2 px-3 py-2 text-[11px] leading-5 text-text"
            >
              {block.text}
            </pre>
          );
        }
        if (block.kind === 'heading') {
          return (
            <p
              key={index}
              className={
                block.level <= 2
                  ? 'text-sm font-semibold leading-6 text-text'
                  : 'text-xs font-semibold leading-5 text-text'
              }
            >
              {block.text}
            </p>
          );
        }
        if (block.kind === 'list') {
          return (
            <ul key={index} className="list-disc space-y-0.5 pl-5 text-xs leading-5 text-text">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{item}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={index} className="text-xs leading-5 text-text">
            {block.text}
          </p>
        );
      })}
    </div>
  );
}

/**
 * The Markdown editor: the four metadata fields, the body, a preview that needs no
 * dependency, the frontmatter of an imported draft, and the two counters the budget cares
 * about (characters against the body ceiling, units against the card budget).
 *
 * `Cmd/Ctrl+Enter` saves - the keyboard rule every dialog in the console follows.
 */
export function SkillEditor({
  value,
  onChange,
  onSubmit,
  mode,
  busy = false,
  frontmatter = null,
  invalidField = null,
}: SkillEditorProps): ReactNode {
  const { t } = useI18n();
  const [pane, setPane] = useState<'write' | 'preview'>('write');
  // A create form derives the slug from the name until the operator edits the slug itself.
  const [slugTouched, setSlugTouched] = useState(mode === 'edit' || value.slug.length > 0);

  const patch = (next: Partial<SkillFormValue>): void => {
    onChange({ ...value, ...next });
  };

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      onSubmit();
    }
  }

  const tags = splitTags(value.tags);
  const bodyChars = countChars(value.body);
  const bodyUnits = countUnits(value.body);
  const slugValid = isValidSlug(value.slug);
  const entries = frontmatter === null ? [] : frontmatterSummary(frontmatter);

  return (
    <div className="space-y-3" onKeyDown={handleKeyDown}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label={t('skill.editor.name')}
          required
          error={invalidField === 'name' ? t('skill.editor.nameError') : null}
        >
          <Input
            value={value.name}
            maxLength={NAME_MAX}
            disabled={busy}
            invalid={invalidField === 'name'}
            onChange={(event) => {
              const name = event.target.value;
              patch(slugTouched ? { name } : { name, slug: slugify(name) });
            }}
          />
        </Field>
        <Field
          label={t('skill.editor.slug')}
          required
          hint={t('skill.editor.slugHint')}
          error={slugValid ? null : t('skill.editor.slugError')}
        >
          <Input
            value={value.slug}
            mono
            disabled={busy}
            invalid={!slugValid}
            onChange={(event) => {
              setSlugTouched(true);
              patch({ slug: event.target.value.trim().toLowerCase() });
            }}
          />
        </Field>
      </div>
      <Field
        label={t('skill.editor.description')}
        hint={t('skill.editor.descriptionHint')}
        error={invalidField === 'description' ? t('skill.editor.descriptionError') : null}
      >
        <Input
          value={value.description}
          maxLength={DESCRIPTION_MAX}
          disabled={busy}
          invalid={invalidField === 'description'}
          onChange={(event) => {
            patch({ description: event.target.value });
          }}
        />
      </Field>
      <Field
        label={t('skill.editor.when')}
        hint={`${t('skill.editor.whenHint')} ${t('skill.editor.whenOptional')}`}
        error={invalidField === 'whenToUse' ? t('skill.editor.whenError') : null}
      >
        <Input
          value={value.whenToUse}
          maxLength={WHEN_MAX}
          disabled={busy}
          invalid={invalidField === 'whenToUse'}
          onChange={(event) => {
            patch({ whenToUse: event.target.value });
          }}
        />
      </Field>
      <Field label={t('skill.editor.tags')} hint={t('skill.editor.tagsHint')}>
        <Input
          value={value.tags}
          disabled={busy}
          onChange={(event) => {
            patch({ tags: event.target.value });
          }}
        />
      </Field>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-text">{t('skill.editor.body')}</p>
          <Tabs
            size="sm"
            label={t('skill.editor.paneLabel')}
            value={pane}
            onChange={setPane}
            items={[
              { value: 'write', label: t('skill.editor.write') },
              { value: 'preview', label: t('skill.editor.preview') },
            ]}
          />
        </div>
        {pane === 'write' ? (
          <Textarea
            rows={14}
            className="mono text-xs leading-5"
            value={value.body}
            maxLength={BODY_MAX_CHARS}
            disabled={busy}
            invalid={invalidField === 'body'}
            aria-label={t('skill.editor.bodyAria')}
            onChange={(event) => {
              patch({ body: event.target.value });
            }}
          />
        ) : (
          <div className="max-h-80 min-h-40 overflow-y-auto rounded-md border border-border bg-surface-2 px-3 py-2">
            <Preview markdown={value.body} />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 text-[11px] leading-4 text-muted">
          <span>{t('skill.editor.chars', { used: bodyChars, max: BODY_MAX_CHARS })}</span>
          <span aria-hidden="true">·</span>
          <span>{t('skill.editor.units', { units: formatUnits(bodyUnits) })}</span>
          <span aria-hidden="true">·</span>
          <span>{t('skill.editor.tagCount', { used: tags.length, max: TAGS_MAX })}</span>
        </div>
      </div>

      {entries.length > 0 ? (
        <div className="rounded-md border border-border bg-surface-2 px-3 py-2">
          <p className="label-caps">{t('skill.editor.frontmatter')}</p>
          <dl className="mt-1 grid gap-x-3 gap-y-0.5 sm:grid-cols-2">
            {entries.map((entry) => (
              <div key={entry.key} className="flex min-w-0 items-baseline gap-1.5">
                <dt className="mono shrink-0 text-[11px] text-muted">{entry.key}</dt>
                <dd className="truncate text-[11px] text-text">{entry.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      <p className="text-[11px] leading-4 text-muted">{t('skill.editor.saveHint')}</p>
    </div>
  );
}
