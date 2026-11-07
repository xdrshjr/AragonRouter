'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Switch } from '@/components/ui/Switch';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { updateAirportNode } from '@/components/console/api';
import type { AirportNodePublic } from '@/components/console/types';
import {
  NODE_EDIT_NOTE, describeEndpoint, describeNodeChecks, describeNodeHealth, protocolHint,
  protocolLabel,
} from '@/components/console/airports/airport-copy';
import {
  buildUpdateNodeInput, hasNodeEditChanges, nodeToEditValues, type NodeEditValues,
} from '@/components/console/airports/node-form';

export interface NodeDetailDialogProps {
  open: boolean;
  /** The node the dialog describes; `null` while it is being read. */
  node: AirportNodePublic | null;
  onClose: () => void;
  onSaved: (node: AirportNodePublic) => void;
}

/** The read-only half: identity, transport parameters and the credential mask. */
function NodeReadOnly({ node }: { node: AirportNodePublic }): ReactNode {
  const health = describeNodeHealth(node.health);
  const params = node.params === null ? [] : Object.entries(node.params);
  const rows: { label: string; value: string }[] = [
    { label: 'Airport', value: node.airportName },
    { label: 'Protocol', value: protocolLabel(node.protocol) },
    { label: 'Endpoint', value: describeEndpoint(node) },
    { label: 'Transport', value: node.transport ?? '—' },
    { label: 'Security', value: node.security ?? '—' },
    { label: 'SNI', value: node.sni ?? '—' },
    { label: 'Credential', value: node.credentialHint ?? '—' },
    { label: 'Engine', value: node.engine },
    { label: 'Source', value: node.source },
    { label: 'Core name', value: node.coreName ?? '—' },
  ];
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={health.tone} dot title={health.title}>
          {health.label}
          <span className="sr-only">{` — ${health.srText}`}</span>
        </Badge>
        <Badge tone="neutral" mono title={protocolHint(node.protocol)}>
          {protocolLabel(node.protocol)}
        </Badge>
        <span className="mono text-[11px] text-muted" title={describeEndpoint(node)}>
          {describeEndpoint(node)}
        </span>
      </div>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-xs">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="label-caps">{row.label}</dt>
            <dd className="break-words text-text">{row.value}</dd>
          </div>
        ))}
        {params.length > 0 ? (
          <div className="contents">
            <dt className="label-caps">Parameters</dt>
            <dd className="break-words text-text">
              {params.map(([key, value]) => (
                <span key={key} className="mono mr-2 inline-block text-[11px]">
                  {`${key}=${value}`}
                </span>
              ))}
            </dd>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

/** The probe history: when it ran, what it said, why it is cooling down. */
function NodeChecks({ node }: { node: AirportNodePublic }): ReactNode {
  return (
    <section className="space-y-1">
      <p className="label-caps">Checks</p>
      <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1 text-xs">
        {describeNodeChecks(node).map((row) => (
          <div key={row.label} className="contents">
            <dt className="label-caps">{row.label}</dt>
            <dd className="break-words text-text">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * The detail dialog of one node: what it is, and the only three things an operator may
 * change about it.
 *
 * Everything else is owned by the subscription - editing a server or a port by hand would be
 * overwritten by the next sync, which is why the note under the form says so instead of
 * offering the fields.
 */
export function NodeDetailDialog({
  open,
  node,
  onClose,
  onSaved,
}: NodeDetailDialogProps): ReactNode {
  const action = useAsyncAction();
  const [values, setValues] = useState<NodeEditValues>({ name: '', enabled: true, note: '' });
  const nodeRef = useRef(node);
  nodeRef.current = node;
  const resetRef = useRef(action.reset);
  resetRef.current = action.reset;

  useEffect(() => {
    if (!open) return;
    const current = nodeRef.current;
    setValues(current === null ? { name: '', enabled: true, note: '' } : nodeToEditValues(current));
    resetRef.current();
  }, [open, node]);

  const change = useCallback((patch: Partial<NodeEditValues>) => {
    setValues((previous) => ({ ...previous, ...patch }));
  }, []);

  const close = useCallback(() => {
    action.reset();
    onClose();
  }, [action, onClose]);

  const submit = useCallback(async () => {
    const current = node;
    if (current === null || values.name.trim().length === 0) return;
    if (!hasNodeEditChanges(values, current)) {
      onClose();
      return;
    }
    const saved = await action.run(() =>
      updateAirportNode(current.id, buildUpdateNodeInput(values, current)),
    );
    if (saved === null) return;
    onSaved(saved);
  }, [action, node, onClose, onSaved, values]);

  return (
    <Modal
      open={open}
      onClose={close}
      title={node === null ? 'Node' : node.name}
      description={NODE_EDIT_NOTE}
      size="lg"
      busy={action.pending}
      error={action.error?.message ?? null}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={close} disabled={action.pending}>
            Close
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={action.pending}
            loadingLabel="Saving"
            disabled={node === null}
            onClick={() => {
              void submit();
            }}
          >
            Save node
          </Button>
        </>
      }
    >
      {node === null ? (
        <p className="text-sm text-muted">Reading the node…</p>
      ) : (
        <div className="space-y-4">
          <NodeReadOnly node={node} />
          <NodeChecks node={node} />
          <section className="space-y-2">
            <p className="label-caps">Editable</p>
            <div>
              <label className="label-caps" htmlFor="node-edit-name">
                Name
              </label>
              <Input
                id="node-edit-name"
                value={values.name}
                disabled={action.pending}
                invalid={values.name.trim().length === 0}
                onChange={(event) => {
                  change({ name: event.target.value });
                }}
              />
              {values.name.trim().length === 0 ? (
                <p role="alert" className="mt-1 text-[11px] leading-4 text-danger">
                  Enter a name for this node.
                </p>
              ) : null}
            </div>
            <Switch
              checked={values.enabled}
              disabled={action.pending}
              label="Node enabled"
              description={values.enabled ? 'Enabled' : 'Disabled'}
              onCheckedChange={(enabled) => {
                change({ enabled });
              }}
            />
            <div>
              <label className="label-caps" htmlFor="node-edit-note">
                Note
              </label>
              <Textarea
                id="node-edit-note"
                rows={2}
                value={values.note}
                disabled={action.pending}
                placeholder="Why this node is switched off, what to check next…"
                onChange={(event) => {
                  change({ note: event.target.value });
                }}
              />
            </div>
          </section>
        </div>
      )}
    </Modal>
  );
}
