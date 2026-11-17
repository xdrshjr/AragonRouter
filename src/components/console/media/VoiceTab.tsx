'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { AudioLines, Mic } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Field, Textarea } from '@/components/ui/Input';
import { Spinner } from '@/components/ui/Spinner';
import type { CapabilityQuotaDto } from '@/components/console/capability-types';
import type { AssetActions } from '@/components/console/media/AssetActionBar';
import { AssetCard } from '@/components/console/media/AssetCard';
import { QuotaNote } from '@/components/console/media/QuotaMeter';
import { SnippetPanel } from '@/components/console/media/snippets/SnippetPanel';
import { speechSnippetRequest } from '@/components/console/media/snippets/snippet-builders';
import { FailureAlert, StudioLayout } from '@/components/console/media/StudioLayout';
import {
  buildSpeechRequest,
  initialSpeechForm,
  speechQuotaUnits,
  validateSpeechForm,
  type SpeechForm,
  type SpeechIssues,
} from '@/components/console/media/studio-forms';
import { readSpeechLimits, type SpeechLimits } from '@/components/console/media/studio-limits';
import { quotaBlock, type GenerationTabProps } from '@/components/console/media/studio-state';
import { UnavailableNotice } from '@/components/console/media/UnavailableNotice';
import { useAssetActions } from '@/components/console/media/use-asset-actions';
import { useSpeechClips, type Clip } from '@/components/console/media/use-speech-clips';
import { VoiceSelect } from '@/components/console/media/VoiceSelect';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';

/** The display label of a voice id; an id the limits do not list is shown as it is. */
function voiceLabel(limits: SpeechLimits, id: string): string {
  return limits.voices.find((voice) => voice.id === id)?.label ?? id;
}

interface FieldsProps {
  form: SpeechForm;
  limits: SpeechLimits;
  issues: SpeechIssues;
  disabled: boolean;
  onChange: (next: SpeechForm) => void;
}

function TextField({ form, limits, issues, disabled, onChange }: FieldsProps): ReactNode {
  const { t } = useI18n();
  const isOver = form.text.length > limits.maxChars;
  let problem: string | null = null;
  if (issues.text === 'textTooLong') {
    problem = t('media.issue.textTooLong', { max: limits.maxChars });
  } else if (issues.text !== undefined) {
    problem = t('media.issue.textRequired');
  }
  return (
    <Field
      label={t('media.voice.textLabel')}
      error={problem}
      hint={
        <span className={isOver ? 'tabular text-danger' : 'tabular'}>
          {form.text.length}/{limits.maxChars}
        </span>
      }
    >
      {({ id, describedBy }) => (
        <Textarea
          id={id}
          rows={6}
          value={form.text}
          onChange={(event) => onChange({ ...form, text: event.target.value })}
          placeholder={t('media.voice.textPlaceholder')}
          invalid={problem !== null}
          aria-describedby={describedBy}
          disabled={disabled}
          className="resize-y"
        />
      )}
    </Field>
  );
}

function SpeedField({ form, limits, disabled, onChange }: FieldsProps): ReactNode {
  const { t } = useI18n();
  return (
    <Field label={t('media.voice.speedLabel')} hint={t('media.voice.speedHint')}>
      {({ id, describedBy }) => (
        <div className="flex items-center gap-3">
          <input
            id={id}
            type="range"
            min={limits.speedMin}
            max={limits.speedMax}
            step={0.1}
            value={form.speed}
            aria-describedby={describedBy}
            disabled={disabled}
            onChange={(event) => onChange({ ...form, speed: Number(event.target.value) })}
            className="w-full accent-[var(--brand)]"
          />
          <span className="tabular w-12 shrink-0 text-right text-xs text-muted">
            {t('media.voice.speedValue', { speed: form.speed.toFixed(1) })}
          </span>
        </div>
      )}
    </Field>
  );
}

interface VoiceFormPanelProps extends FieldsProps {
  isUnavailable: boolean;
  isBlocked: boolean;
  quota: CapabilityQuotaDto | null;
  onSubmit: () => void;
}

/** The form column: text, voice, speed, the cost and quota lines, and the submit button. */
function VoiceFormPanel(props: VoiceFormPanelProps): ReactNode {
  const { t } = useI18n();
  const { form, limits, quota } = props;
  const units = speechQuotaUnits(form.text);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit();
      }}
      noValidate
      className="space-y-4"
    >
      <fieldset disabled={props.isUnavailable} className="min-w-0 space-y-4 border-0 p-0">
        <TextField {...props} />
        <VoiceSelect
          voices={limits.voices}
          value={form.voice}
          onChange={(voice) => props.onChange({ ...form, voice })}
          disabled={props.disabled}
        />
        <SpeedField {...props} />
        {units > 0 ? (
          <p className="text-[11px] leading-4 text-muted">{t('media.voice.costNote', { units })}</p>
        ) : null}
        {quota ? <QuotaNote quota={quota} cost={units} /> : null}
        <Button
          type="submit"
          variant="primary"
          block
          loading={props.disabled}
          loadingLabel={t('media.voice.submitting')}
          disabled={props.isUnavailable || props.isBlocked}
          leftIcon={<Mic size={14} aria-hidden="true" />}
        >
          {t('media.voice.submit')}
        </Button>
      </fieldset>
    </form>
  );
}

/** The form column: the form, and under it the example of the request it would send. */
function VoiceFormColumn(props: VoiceFormPanelProps): ReactNode {
  return (
    <>
      <VoiceFormPanel {...props} />
      {props.isUnavailable ? null : (
        <SnippetPanel request={speechSnippetRequest(props.form, props.limits)} />
      )}
    </>
  );
}

interface VoiceCanvasProps {
  clips: readonly Clip[];
  limits: SpeechLimits;
  failure: string | null;
  isPending: boolean;
  now: number;
  actions: AssetActions;
}

/** The right-hand canvas: pending, a failure, the empty state, or the finished clips. */
function VoiceCanvas({
  clips,
  limits,
  failure,
  isPending,
  now,
  actions,
}: VoiceCanvasProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      {failure !== null ? <FailureAlert message={failure} /> : null}
      {isPending ? (
        <p role="status" className="flex items-center gap-2 text-xs text-muted">
          <Spinner size={14} label={null} />
          {t('media.voice.pending')}
        </p>
      ) : null}
      {clips.length === 0 && failure === null && !isPending ? (
        <EmptyState
          icon={<AudioLines size={18} aria-hidden="true" />}
          title={t('media.voice.emptyTitle')}
          description={t('media.voice.emptyBody')}
        />
      ) : null}
      {clips.map((clip, index) => (
        <div key={clip.key} className="space-y-1.5">
          {index === 1 ? <p className="label-caps pt-1">{t('media.voice.earlier')}</p> : null}
          <p className="line-clamp-2 text-xs leading-5 text-text">{clip.text}</p>
          {clip.result.voice !== null ? (
            <p className="text-[11px] leading-4 text-muted">
              {t('media.voice.resultVoice', { voice: voiceLabel(limits, clip.result.voice) })}
            </p>
          ) : null}
          <AssetCard asset={clip.result.asset} now={now} actions={actions} />
        </div>
      ))}
    </div>
  );
}

/**
 * The voice tab: text, a searchable voice list and the speed on the left, the finished clips on
 * the right. It asks for `response: 'url'`, so each clip is stored in My assets and plays from
 * the same-origin URL with an inline player and a download.
 */
export function VoiceTab({ capability, onSpent }: GenerationTabProps): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const isUnavailable = capability === undefined || !capability.available;
  const limits = useMemo(() => readSpeechLimits(capability?.limits ?? {}), [capability?.limits]);
  const [form, setForm] = useState<SpeechForm>(() => initialSpeechForm(limits));
  const [issues, setIssues] = useState<SpeechIssues>({});
  const speech = useSpeechClips(onSpent);
  const { actions, deleteDialog } = useAssetActions({ onDeleted: speech.dropAsset });

  // The voice list can arrive after the first render; adopt its default until the member picks.
  const voice = form.voice || (limits.defaultVoice ?? '');
  const units = speechQuotaUnits(form.text);

  function submit(): void {
    const found = validateSpeechForm(form, limits);
    setIssues(found);
    if (Object.keys(found).length > 0) return;
    void speech.send(buildSpeechRequest({ ...form, voice }, limits), form.text);
  }

  return (
    <>
      <StudioLayout
        formLabel={t('media.voice.formLabel')}
        form={
          <VoiceFormColumn
            form={{ ...form, voice }}
            limits={limits}
            issues={issues}
            disabled={speech.isPending}
            isUnavailable={isUnavailable}
            isBlocked={capability ? quotaBlock(capability.quota, units) !== null : false}
            quota={capability?.quota ?? null}
            onChange={(next) => {
              setForm(next);
              setIssues({});
            }}
            onSubmit={submit}
          />
        }
        canvas={
          isUnavailable ? (
            <UnavailableNotice reason={capability?.unavailableReason ?? null} />
          ) : (
            <VoiceCanvas
              clips={speech.clips}
              limits={limits}
              failure={speech.failure}
              isPending={speech.isPending}
              now={now}
              actions={actions}
            />
          )
        }
      />
      {deleteDialog}
    </>
  );
}
