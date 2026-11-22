import { Info, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/components/ui/cn';

export interface CapabilityNoticeProps {
  tone: 'warning' | 'info';
  /** Names the kind of notice for tests and for the audit of what a banner stands for. */
  code: string;
  children: ReactNode;
}

/**
 * A banner inside a card. It is a live region (`role="status"`) and always carries an icon, so
 * a warning never rests on its colour alone.
 */
export function CapabilityNotice({ tone, code, children }: CapabilityNoticeProps): ReactNode {
  const Icon = tone === 'warning' ? TriangleAlert : Info;
  return (
    <div
      role="status"
      data-capability-notice={code}
      className={cn(
        'flex items-start gap-2 rounded-md border px-3 py-2 text-xs leading-5',
        tone === 'warning'
          ? 'border-warning/40 bg-[color:var(--warning-soft)] text-warning'
          : 'border-info/40 bg-[color:var(--info-soft)] text-info',
      )}
    >
      <Icon size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}
