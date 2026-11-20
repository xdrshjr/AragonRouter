'use client';

import { useState, type ReactNode } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { Field } from '@/components/ui/Input';
import { ConfirmDialog } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { useToast } from '@/components/ui/Toast';
import { eraseAgentData, exportAgentData } from '@/components/console/api';
import { describeAgentFailure } from '@/components/console/agent/agent-copy';
import type { EraseScope } from '@/components/console/agent/agent-types';
import { saveBlob } from '@/components/console/providers/use-csv-export';
import { useFailureToast } from '@/components/console/agent/use-agent-query';
import { useI18n } from '@/i18n/LocaleProvider';

export interface DataSectionProps {
  /** Something was erased: reload counters. */
  onErased: () => void;
}

const SCOPES: ReadonlyArray<{ value: EraseScope; label: Parameters<ReturnType<typeof useI18n>['t']>[0] }> = [
  { value: 'all', label: 'agent.settings.dataScopeAll' },
  { value: 'genes', label: 'agent.settings.dataScopeGenes' },
  { value: 'memories', label: 'agent.settings.dataScopeMemories' },
  { value: 'runs', label: 'agent.settings.dataScopeRuns' },
];

/** Take everything with you, or erase it: both are always available, whatever an admin did. */
export function DataSection({ onErased }: DataSectionProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  const [exporting, setExporting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [scope, setScope] = useState<EraseScope>('all');
  const [understood, setUnderstood] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [eraseError, setEraseError] = useState<string | null>(null);

  async function download(): Promise<void> {
    setExporting(true);
    try {
      const file = await exportAgentData();
      saveBlob(file.blob, file.filename ?? 'agent-data.json');
      toast.push({ title: t('agent.settings.dataExported'), tone: 'success' });
    } catch (error) {
      reportFailure(error);
    } finally {
      setExporting(false);
    }
  }

  async function erase(): Promise<void> {
    setErasing(true);
    setEraseError(null);
    try {
      await eraseAgentData(scope);
      toast.push({ title: t('agent.settings.dataErased'), tone: 'success' });
      setConfirming(false);
      setUnderstood(false);
      onErased();
    } catch (error) {
      setEraseError(describeAgentFailure(t, error));
    } finally {
      setErasing(false);
    }
  }

  return (
    <Card className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-text">{t('agent.settings.dataTitle')}</h3>
        <p className="mt-1 text-xs leading-5 text-muted">{t('agent.settings.dataBody')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          leftIcon={<Download size={14} aria-hidden="true" />}
          loading={exporting}
          loadingLabel={t('common.state.working')}
          onClick={() => void download()}
        >
          {t('agent.settings.dataExport')}
        </Button>
        <Button
          size="sm"
          variant="danger"
          leftIcon={<Trash2 size={14} aria-hidden="true" />}
          onClick={() => setConfirming(true)}
        >
          {t('agent.settings.dataErase')}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={t('agent.settings.dataEraseTitle')}
        description={
          <div className="space-y-3">
            <p>{t('agent.settings.dataEraseBody')}</p>
            <Field label={t('agent.settings.dataScopeLabel')}>
              <Select
                value={scope}
                onChange={(event) => setScope(event.target.value as EraseScope)}
                options={SCOPES.map((entry) => ({ value: entry.value, label: t(entry.label) }))}
              />
            </Field>
            <Checkbox
              label={t('agent.settings.dataConfirmCheck')}
              checked={understood}
              onCheckedChange={setUnderstood}
            />
          </div>
        }
        confirmLabel={t('agent.settings.dataEraseConfirm')}
        destructive
        busy={erasing}
        error={eraseError}
        isConfirmDisabled={!understood}
        onConfirm={() => void erase()}
        onCancel={() => {
          setConfirming(false);
          setUnderstood(false);
          setEraseError(null);
        }}
      />
    </Card>
  );
}
