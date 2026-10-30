'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { EXPIRY_HINT, countKeys } from '@/components/console/credential-copy';
import { validateExpiryText } from '@/components/console/credential-meta';

export interface ExpiryDialogProps {
  open: boolean;
  /** Keys the new date applies to. */
  count: number;
  onClose: () => void;
  /** `YYYY-MM-DD`, or `null` to remove the expiry. */
  onSubmit: (expiresOn: string | null) => void;
}

/** Set (or clear) the expiry of the selected keys in one step. */
export function ExpiryDialog({ open, count, onClose, onSubmit }: ExpiryDialogProps): ReactNode {
  const [value, setValue] = useState('');
  useEffect(() => {
    if (!open) setValue('');
  }, [open]);
  const error = validateExpiryText(value, Date.now());
  const ready = value.trim().length > 0 && error === null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={`Set expiry for ${countKeys(count)}`}
      description="An expired key is skipped, not deleted."
      footer={
        <>
          <Button size="sm" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onSubmit(null);
            }}
          >
            Remove expiry
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!ready}
            onClick={() => {
              onSubmit(value.trim());
            }}
          >
            Set expiry
          </Button>
        </>
      }
    >
      <Field label="Expires on" hint={EXPIRY_HINT} error={value.length > 0 ? error : null}>
        {({ id, describedBy }) => (
          <Input
            id={id}
            type="date"
            value={value}
            aria-describedby={describedBy}
            invalid={value.length > 0 && error !== null}
            onChange={(event) => {
              setValue(event.target.value);
            }}
          />
        )}
      </Field>
    </Modal>
  );
}
