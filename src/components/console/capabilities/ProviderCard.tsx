'use client';

import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, Network, Pencil, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Switch } from '@/components/ui/Switch';
import type { ProviderDto } from '@/components/console/capability-types';
import { PoolBar } from '@/components/console/capabilities/PoolBar';
import { ProviderBadges } from '@/components/console/capabilities/ProviderBadges';
import { TestMenu } from '@/components/console/capabilities/TestMenu';
import { useI18n } from '@/i18n/LocaleProvider';

/** What an upstream card can do; the list wires each one to a write or an overlay. */
export interface ProviderCardActions {
  onOpen: (provider: ProviderDto) => void;
  onToggle: (provider: ProviderDto, isEnabled: boolean) => void;
  onMove: (provider: ProviderDto, direction: -1 | 1) => void;
  onProbe: (provider: ProviderDto) => void;
  onLiveTest: (provider: ProviderDto) => void;
  onEgress: (provider: ProviderDto) => void;
  onDelete: (provider: ProviderDto) => void;
}

export interface ProviderCardProps {
  provider: ProviderDto;
  presetLabel: string;
  now: number;
  canMoveUp: boolean;
  canMoveDown: boolean;
  isPending: boolean;
  actions: ProviderCardActions;
}

const NAME_BUTTON_CLASS =
  'max-w-full truncate rounded text-left text-sm font-semibold text-text hover:underline ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-brand';

/** The name (a real button into the drawer), the preset, the failover arrows and the switch. */
function CardHeader(props: ProviderCardProps): ReactNode {
  const { provider, presetLabel, canMoveUp, canMoveDown, isPending, actions } = props;
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <button
          type="button"
          aria-haspopup="dialog"
          className={NAME_BUTTON_CLASS}
          onClick={() => {
            actions.onOpen(provider);
          }}
        >
          {provider.name}
        </button>
        <Badge tone="brand">{presetLabel}</Badge>
      </div>
      <div className="flex items-center gap-1.5">
        <Button
          size="icon"
          variant="ghost"
          className="h-8 w-8"
          disabled={!canMoveUp || isPending}
          aria-label={t('capability.provider.moveUp', { name: provider.name })}
          onClick={() => {
            actions.onMove(provider, -1);
          }}
        >
          <ArrowUp size={14} aria-hidden="true" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="h-8 w-8"
          disabled={!canMoveDown || isPending}
          aria-label={t('capability.provider.moveDown', { name: provider.name })}
          onClick={() => {
            actions.onMove(provider, 1);
          }}
        >
          <ArrowDown size={14} aria-hidden="true" />
        </Button>
        <Switch
          size="sm"
          checked={provider.enabled}
          pending={isPending}
          label={t('capability.provider.switchLabel', { name: provider.name })}
          onCheckedChange={(isEnabled) => {
            actions.onToggle(provider, isEnabled);
          }}
        />
      </div>
    </div>
  );
}

/** Test menu, edit, egress and delete. */
type ActionsProps = Pick<ProviderCardProps, 'provider' | 'actions'>;

function CardActions({ provider, actions }: ActionsProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
      <TestMenu
        label={provider.name}
        onProbe={() => {
          actions.onProbe(provider);
        }}
        onLive={() => {
          actions.onLiveTest(provider);
        }}
      />
      <Button
        size="sm"
        variant="ghost"
        leftIcon={<Pencil size={12} aria-hidden="true" />}
        aria-label={t('capability.provider.editNamed', { name: provider.name })}
        onClick={() => {
          actions.onOpen(provider);
        }}
      >
        {t('capability.provider.edit')}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        leftIcon={<Network size={12} aria-hidden="true" />}
        aria-label={t('capability.provider.egressNamed', { name: provider.name })}
        onClick={() => {
          actions.onEgress(provider);
        }}
      >
        {t('capability.provider.egress')}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="ml-auto"
        leftIcon={<Trash2 size={12} aria-hidden="true" />}
        aria-label={t('capability.provider.deleteNamed', { name: provider.name })}
        onClick={() => {
          actions.onDelete(provider);
        }}
      >
        {t('capability.provider.delete')}
      </Button>
    </div>
  );
}

/**
 * One upstream: its name and preset, switch, failover order, pool bar, the three proofs and
 * the actions (test, edit, egress, delete). The name is a real button, the keyboard route
 * into the drawer; the failover arrows are only enabled where a move is possible.
 */
export function ProviderCard(props: ProviderCardProps): ReactNode {
  return (
    <Card className="space-y-3">
      <CardHeader {...props} />
      <PoolBar pool={props.provider.pool} />
      <ProviderBadges provider={props.provider} now={props.now} />
      <CardActions provider={props.provider} actions={props.actions} />
    </Card>
  );
}
