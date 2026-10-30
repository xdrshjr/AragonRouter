'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { useAuth } from '@/components/auth/auth-context';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { createModelRoute, updateModelRoute } from '@/components/console/api';
import {
  ROUTE_DESCRIPTION_MAX_LENGTH,
  ROUTE_DISPLAY_NAME_MAX_LENGTH,
  ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH,
  ROUTE_SYSTEM_PROMPT_MAX_LENGTH,
  type ModelRoutePublic,
  type ProviderPublic,
} from '@/components/console/types';
import {
  MAX_ATTEMPTS_OPTIONS,
  PUBLIC_MODEL_ID_LOCKED_NOTE,
  STRATEGY_OPTIONS,
  SYSTEM_PROMPT_CLEAR_NOTE,
  SYSTEM_PROMPT_INJECTION_NOTE,
  describeRouteFailure,
  promptCounter,
  strategyHint,
  strategyLabel,
} from '@/components/console/routes/route-copy';
import {
  buildCreateRouteInput,
  buildUpdateRouteInput,
  createEmptyRouteForm,
  defaultProviderId,
  emptyRouteFormErrors,
  hasRouteFormErrors,
  patchRouteForm,
  routeToFormValues,
  toRoutingStrategy,
  validateRouteForm,
  type RouteFormErrors,
  type RouteFormMode,
  type RouteFormValues,
} from '@/components/console/routes/route-form';
import { TargetPoolEditor } from '@/components/console/routes/TargetPoolEditor';

/** What a *new* route's public model name is for, spelled out under the field. */
const CREATE_PUBLIC_MODEL_ID_NOTE =
  'Clients send this name to /api/v1/messages or /api/v1/chat/completions. It is unique and ' +
  'cannot be changed later.';

/** Placeholder of the prompt field: it says what an empty value means. */
const PROMPT_PLACEHOLDER =
  'Injected into every request this route serves. Leave empty to forward the body untouched.';

export interface RouteEditorDialogProps {
  open: boolean;
  mode: RouteFormMode;
  /** The route being edited; `null` when creating. */
  route: ModelRoutePublic | null;
  providers: readonly ProviderPublic[];
  /** Failure text of the provider list, so a missing pool source is explained. */
  providersError: string | null;
  onClose: () => void;
  onSaved: (route: ModelRoutePublic, created: boolean) => void;
}

/**
 * Create / edit one route.
 *
 * Layout follows the order an operator thinks in: the identity of the model (public name,
 * labels), then how it routes (strategy, attempts, on/off), then the prompt injected into
 * every request, then the pool itself.
 *
 * Two invariants are enforced here rather than hoped for:
 *  - the public model name is read-only once the route exists, with the reason next to it
 *    (changing it would break every client already using it);
 *  - the prompt field counts characters the way the kernel measures them, so the counter
 *    and the server agree on where the ceiling is.
 *
 * The dialog validates locally first, then lets the server decide; a refusal is rendered
 * inside the dialog (`describeRouteFailure`), never behind it.
 */
export function RouteEditorDialog({
  open,
  mode,
  route,
  providers,
  providersError,
  onClose,
  onSaved,
}: RouteEditorDialogProps): ReactNode {
  const auth = useAuth();
  const action = useAsyncAction();
  const [values, setValues] = useState<RouteFormValues>(() => createEmptyRouteForm());
  const [errors, setErrors] = useState<RouteFormErrors>(() => emptyRouteFormErrors());

  /*
   * The provider list is read through a ref so the seeding effect does not depend on its
   * identity: the panel hands over a fresh array whenever the list is refetched, and a
   * dependency on it would re-seed the form (and throw away what the operator typed) in the
   * middle of an edit.
   */
  const providersRef = useRef(providers);
  providersRef.current = providers;

  /* Same reasoning for the action's `reset`: a stable callback, read through a ref. */
  const actionResetRef = useRef(action.reset);
  actionResetRef.current = action.reset;

  // Re-seed the form whenever the dialog opens, or opens on a different route.
  useEffect(() => {
    if (!open) return;
    const available = providersRef.current;
    setValues(
      route
        ? routeToFormValues(route)
        : createEmptyRouteForm(defaultProviderId(available, 'anthropic')),
    );
    setErrors(emptyRouteFormErrors());
    actionResetRef.current();
  }, [open, route]);

  const close = useCallback(() => {
    setErrors(emptyRouteFormErrors());
    action.reset();
    onClose();
  }, [action, onClose]);

  const update = useCallback(
    (next: RouteFormValues) => {
      setValues(next);
      setErrors(emptyRouteFormErrors());
      action.reset();
    },
    [action],
  );

  const submit = useCallback(async () => {
    if (!auth.isAdmin) {
      auth.openLogin('login');
      return;
    }
    const found = validateRouteForm(values, mode);
    if (hasRouteFormErrors(found)) {
      setErrors(found);
      return;
    }
    setErrors(emptyRouteFormErrors());
    const created = mode === 'create';
    const saved = await action.run(() =>
      created
        ? createModelRoute(buildCreateRouteInput(values))
        : updateModelRoute(route?.id ?? values.publicModelId, buildUpdateRouteInput(values)),
    );
    if (!saved) return;
    onSaved(saved, created);
  }, [action, auth, mode, onSaved, route, values]);

  const prompt = promptCounter(values.systemPrompt);
  const isEdit = mode === 'edit';
  const title = isEdit ? `Edit ${values.publicModelId}` : 'Add a model route';

  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      description="One client-visible model name, served by a pool of upstream targets."
      size="lg"
      busy={action.pending}
      error={action.error ? describeRouteFailure(action.error) : null}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={close} disabled={action.pending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              void submit();
            }}
            loading={action.pending}
            loadingLabel="Saving"
          >
            {isEdit ? 'Save route' : 'Create route'}
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <section className="space-y-2">
          <p className="label-caps">Model identity</p>
          <div>
            <label className="label-caps" htmlFor="route-public-model-id">
              Public model name {isEdit ? null : <span className="text-danger">*</span>}
            </label>
            <Input
              id="route-public-model-id"
              mono
              value={values.publicModelId}
              readOnly={isEdit}
              disabled={action.pending}
              maxLength={ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH}
              placeholder="aragon-gpt-fast"
              invalid={errors.publicModelId !== null}
              onChange={(event) => {
                update(patchRouteForm(values, { publicModelId: event.target.value }));
              }}
            />
            {errors.publicModelId ? (
              <p role="alert" className="mt-1 text-[11px] leading-4 text-danger">
                {errors.publicModelId}
              </p>
            ) : null}
            <p className="mt-1 flex items-start gap-1 text-[11px] leading-4 text-muted">
              {isEdit ? <Lock size={11} aria-hidden="true" className="mt-0.5 shrink-0" /> : null}
              {isEdit
                ? PUBLIC_MODEL_ID_LOCKED_NOTE
                : CREATE_PUBLIC_MODEL_ID_NOTE}
            </p>
          </div>

          <div>
            <label className="label-caps" htmlFor="route-display-name">
              Display name <span className="text-danger">*</span>
            </label>
            <Input
              id="route-display-name"
              value={values.displayName}
              disabled={action.pending}
              maxLength={ROUTE_DISPLAY_NAME_MAX_LENGTH}
              placeholder="Fast chat"
              invalid={errors.displayName !== null}
              onChange={(event) => {
                update(patchRouteForm(values, { displayName: event.target.value }));
              }}
            />
            {errors.displayName ? (
              <p role="alert" className="mt-1 text-[11px] leading-4 text-danger">
                {errors.displayName}
              </p>
            ) : (
              <p className="mt-1 text-[11px] leading-4 text-muted">
                Shown in the console and in the model list of every client allowed to use it.
              </p>
            )}
          </div>

          <div>
            <label className="label-caps" htmlFor="route-description">
              Description
            </label>
            <Textarea
              id="route-description"
              rows={2}
              value={values.description}
              disabled={action.pending}
              maxLength={ROUTE_DESCRIPTION_MAX_LENGTH}
              invalid={errors.description !== null}
              placeholder="What this model is for. Shown to clients in their model list."
              onChange={(event) => {
                update(patchRouteForm(values, { description: event.target.value }));
              }}
            />
            {errors.description ? (
              <p role="alert" className="mt-1 text-[11px] leading-4 text-danger">
                {errors.description}
              </p>
            ) : null}
          </div>
        </section>

        <section className="space-y-2">
          <p className="label-caps">Routing</p>
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-[12rem] flex-1">
              <label className="label-caps" htmlFor="route-strategy">
                Strategy
              </label>
              <Select
                id="route-strategy"
                block
                value={values.strategy}
                disabled={action.pending}
                options={STRATEGY_OPTIONS.map((option) => ({
                  value: option.value,
                  label: option.label,
                }))}
                onChange={(event) => {
                  update(
                    patchRouteForm(values, {
                      strategy: toRoutingStrategy(event.target.value),
                    }),
                  );
                }}
              />
              <p className="mt-1 text-[11px] leading-4 text-muted">
                {strategyHint(values.strategy)}
              </p>
            </div>
            <div className="w-32">
              <label className="label-caps" htmlFor="route-max-attempts">
                Max attempts
              </label>
              <Select
                id="route-max-attempts"
                block
                value={values.maxAttempts}
                disabled={action.pending}
                options={MAX_ATTEMPTS_OPTIONS.map((count) => ({
                  value: String(count),
                  label: String(count),
                }))}
                onChange={(event) => {
                  update(patchRouteForm(values, { maxAttempts: event.target.value }));
                }}
              />
              {errors.maxAttempts ? (
                <p role="alert" className="mt-1 text-[11px] leading-4 text-danger">
                  {errors.maxAttempts}
                </p>
              ) : (
                <p className="mt-1 text-[11px] leading-4 text-muted">1..5 tries per request.</p>
              )}
            </div>
            <div className="pt-4">
              <Switch
                checked={values.enabled}
                disabled={action.pending}
                label="Route enabled"
                description={values.enabled ? 'Enabled' : 'Disabled'}
                onCheckedChange={(enabled) => {
                  update(patchRouteForm(values, { enabled }));
                }}
              />
            </div>
          </div>
          <p className="text-[11px] leading-4 text-muted">
            A disabled route is invisible to the relay: the request is forwarded exactly as if the
            route did not exist, so its pool is never touched. It stays editable and previewable.
          </p>
          <p className="text-[11px] leading-4 text-muted">
            Current selection:{' '}
            <span className="mono text-text">{strategyLabel(values.strategy)}</span>
          </p>
        </section>

        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="label-caps" htmlFor="route-system-prompt">
              System prompt
            </label>
            <Badge tone={prompt.overLimit ? 'danger' : 'neutral'} mono size="sm">
              {prompt.used} / {prompt.max}
            </Badge>
          </div>
          <Textarea
            id="route-system-prompt"
            rows={4}
            value={values.systemPrompt}
            disabled={action.pending}
            maxLength={ROUTE_SYSTEM_PROMPT_MAX_LENGTH}
            invalid={errors.systemPrompt !== null}
            placeholder={PROMPT_PLACEHOLDER}
            onChange={(event) => {
              update(patchRouteForm(values, { systemPrompt: event.target.value }));
            }}
          />
          {errors.systemPrompt ? (
            <p role="alert" className="text-[11px] leading-4 text-danger">
              {errors.systemPrompt}
            </p>
          ) : null}
          <p className="text-[11px] leading-4 text-muted">{SYSTEM_PROMPT_CLEAR_NOTE}</p>
          <p className="text-[11px] leading-4 text-muted">{SYSTEM_PROMPT_INJECTION_NOTE}</p>
        </section>

        <section className="space-y-2">
          {providersError !== null ? (
            <p role="alert" className="text-[11px] leading-4 text-danger">
              {providersError}
            </p>
          ) : null}
          <TargetPoolEditor
            form={values}
            providers={providers}
            errors={errors}
            disabled={action.pending}
            onChange={update}
          />
        </section>
      </form>
    </Modal>
  );
}
