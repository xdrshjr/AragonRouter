'use client';

import type { ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { Field, Textarea } from '@/components/ui/Input';
import { cn } from '@/components/ui/cn';

export interface StudioLayoutProps {
  /** Accessible name of the form column. */
  formLabel: string;
  form: ReactNode;
  canvas: ReactNode;
}

/**
 * Every generation tab: the form on the left, the result canvas on the right (stacked on a
 * phone). `min-w-0` on both columns is what keeps a long prompt or a wide video from pushing
 * the page past a 320 px screen.
 */
export function StudioLayout({ formLabel, form, canvas }: StudioLayoutProps): ReactNode {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <section
        aria-label={formLabel}
        className="min-w-0 space-y-4 rounded-card border border-border bg-surface p-4"
      >
        {form}
      </section>
      <section
        className={cn(
          'min-w-0 space-y-3 rounded-card border border-border bg-surface p-4',
          'lg:min-h-[24rem]',
        )}
      >
        {canvas}
      </section>
    </div>
  );
}

export interface FailureAlertProps {
  message: string;
  className?: string;
}

/** An inline failure: the cause and the next step, announced when it appears. */
export function FailureAlert({ message, className }: FailureAlertProps): ReactNode {
  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-2 rounded-md border border-danger/40 bg-[color:var(--danger-soft)]',
        'px-3 py-2 text-xs leading-5 text-text',
        className,
      )}
    >
      <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-danger" />
      <span className="min-w-0 break-words">{message}</span>
    </div>
  );
}

export interface PromptFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  max: number;
  placeholder: string;
  error?: string | null;
  disabled?: boolean;
}

/** A prompt box with its `n/max` counter. */
export function PromptField({
  label,
  value,
  onChange,
  max,
  placeholder,
  error = null,
  disabled = false,
}: PromptFieldProps): ReactNode {
  const isOver = value.length > max;
  return (
    <Field
      label={label}
      error={error}
      hint={
        <span className={cn('tabular', isOver && 'text-danger')} aria-live="off">
          {value.length}/{max}
        </span>
      }
    >
      {({ id, describedBy }) => (
        <Textarea
          id={id}
          rows={5}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          invalid={error !== null}
          aria-describedby={describedBy}
          disabled={disabled}
          className="resize-y"
        />
      )}
    </Field>
  );
}
