'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { useI18n } from '@/i18n/LocaleProvider';
import type { InstallSummary } from '@/shared/skill-install/types';
import { INSTALL_STATUS_KEYS } from './InstallStatusCard';

interface HistoryProps {
  records: InstallSummary[]; onRevoke: (record: InstallSummary) => void; busy: boolean;
}

/** History never contains a ticket or plaintext key, including for administrators. */
export function InstallHistory({ records,onRevoke,busy }: HistoryProps) {
  const { t } = useI18n();
  return <section className="mt-8 min-w-0 rounded-xl border border-border bg-surface p-5 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-sm font-semibold">{t('install.history')}</h2>
      <Link href="/console/my-keys" className="text-xs text-brand hover:underline">
        {t('install.myKeys')}</Link>
    </div>
    <p className="mt-2 text-xs leading-6 text-muted">{t('install.historyHint')}</p>
    {!records.length && <p className="py-8 text-center text-sm text-muted">
      {t('install.historyEmpty')}</p>}
    <ul className="mt-4 divide-y divide-border">
      {records.map((record) => <li key={record.id}
        className="flex flex-wrap items-center justify-between gap-3 py-4">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="break-words text-sm font-medium">{record.name}</p>
          <p className="break-all text-xs text-muted">{record.target} · {record.baseUrl}</p>
          <p className="text-xs text-muted">{t(INSTALL_STATUS_KEYS[record.status])}
            {record.key ? ` · ${record.key.prefix}…` : ''}</p>
        </div>
        {['issued','claimed','completed'].includes(record.status) && <Button size="sm"
          disabled={busy} variant={record.status === 'completed' ? 'danger':'secondary'}
          onClick={() => onRevoke(record)}>
          {t(record.status === 'completed' ? 'install.revoke':'install.cancel')}</Button>}
      </li>)}
    </ul>
  </section>;
}
