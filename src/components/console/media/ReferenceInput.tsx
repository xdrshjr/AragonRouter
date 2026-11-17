'use client';

import { useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import {
  REFERENCE_UPLOAD_MAX_BYTES,
  checkUploadFile,
} from '@/components/console/media/studio-forms';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ReferenceInputProps {
  label: string;
  hint?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  /** Validation text from the form, shown under the field. */
  error?: string | null;
  disabled?: boolean;
}

const ASSET_PATH_PREFIX = '/api/v1/media/assets/';
const UPLOAD_LIMIT_MB = Math.round(REFERENCE_UPLOAD_MAX_BYTES / (1024 * 1024));

function readFileAsDataUri(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('unreadable file'));
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('unreadable file'));
    };
    reader.readAsDataURL(file);
  });
}

interface FileUpload {
  error: string | null;
  clearError: () => void;
  pick: (event: ChangeEvent<HTMLInputElement>) => Promise<void>;
}

/**
 * Turn a picked file into an inline image for the form, or say why it cannot be one. An upload
 * becomes a `data:` image (the API takes it as is), so it needs no storage of its own.
 */
function useFileUpload(onChange: (value: string) => void): FileUpload {
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);

  async function pick(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const problem = checkUploadFile(file);
    if (problem === 'unsupported') return setError(t('media.reference.unsupported'));
    if (problem === 'tooLarge') {
      return setError(t('media.reference.tooLarge', { max: UPLOAD_LIMIT_MB }));
    }
    try {
      onChange(await readFileAsDataUri(file));
      setError(null);
    } catch {
      // A failed read has no cause worth showing; the member only needs to pick another file.
      setError(t('media.reference.readFailed'));
    }
  }

  return { error, clearError: () => setError(null), pick };
}

/** The thumbnail of an own asset or an upload; a pasted link is never fetched for a preview. */
function ReferencePreview({ value }: { value: string }): ReactNode {
  const { t } = useI18n();
  const isAsset = value.startsWith(ASSET_PATH_PREFIX);
  if (!isAsset && !value.startsWith('data:')) return null;
  return (
    <div className="flex items-center gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={value}
        alt={t('media.reference.previewAlt')}
        className="h-12 w-12 rounded border border-border object-cover"
      />
      {isAsset ? (
        <span className="text-[11px] leading-4 text-muted">{t('media.reference.fromAssets')}</span>
      ) : null}
    </div>
  );
}

/** The upload button and the hidden file input behind it. */
function UploadButton({ disabled, upload }: { disabled: boolean; upload: FileUpload }): ReactNode {
  const { t } = useI18n();
  const fileInput = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <input
        ref={fileInput}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          void upload.pick(event);
        }}
      />
      <Button
        size="sm"
        variant="secondary"
        disabled={disabled}
        onClick={() => fileInput.current?.click()}
        leftIcon={<ImagePlus size={13} aria-hidden="true" />}
      >
        {t('media.reference.upload')}
      </Button>
    </>
  );
}

interface ReferenceRowProps {
  id: string;
  describedBy: string | undefined;
  value: string;
  isInvalid: boolean;
  disabled: boolean;
  upload: FileUpload;
  onChange: (value: string) => void;
}

/** The text box, the upload button and the clear button of one image slot. */
function ReferenceRow(props: ReferenceRowProps): ReactNode {
  const { t } = useI18n();
  const { value, disabled, upload, onChange } = props;
  const isInline = value.startsWith('data:');
  const clear = (): void => {
    upload.clearError();
    onChange('');
  };
  return (
    <div className="flex items-center gap-1.5">
      <Input
        id={props.id}
        value={isInline ? t('media.reference.uploaded') : value}
        readOnly={isInline}
        onChange={(event) => {
          upload.clearError();
          onChange(event.target.value);
        }}
        placeholder={t('media.reference.placeholder')}
        autoComplete="off"
        spellCheck={false}
        invalid={props.isInvalid}
        aria-describedby={props.describedBy}
        disabled={disabled}
        mono={!isInline}
      />
      <UploadButton disabled={disabled} upload={upload} />
      {value.length > 0 ? (
        <Button
          size="icon"
          variant="ghost"
          disabled={disabled}
          aria-label={t('media.reference.clear')}
          title={t('media.reference.clear')}
          onClick={clear}
        >
          <X size={14} aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}

/**
 * One image slot: a pasted link, one of the member's own assets, or an uploaded file.
 *
 * An asset from "My assets" is just its same-origin path, which the server resolves without a
 * download. A picture is only previewed when it is one of those two or an upload - a pasted link
 * is shown as text, so this form never makes the browser fetch an address the member typed.
 */
export function ReferenceInput({
  label,
  hint,
  value,
  onChange,
  error = null,
  disabled = false,
}: ReferenceInputProps): ReactNode {
  const upload = useFileUpload(onChange);
  return (
    <Field label={label} hint={hint} error={error ?? upload.error}>
      {({ id, describedBy }) => (
        <div className="space-y-2">
          <ReferenceRow
            id={id}
            describedBy={describedBy}
            value={value}
            isInvalid={error !== null}
            disabled={disabled}
            upload={upload}
            onChange={onChange}
          />
          <ReferencePreview value={value} />
        </div>
      )}
    </Field>
  );
}
