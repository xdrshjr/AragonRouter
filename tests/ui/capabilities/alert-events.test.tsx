/**
 * W3-3 / RX-5: the two alert event kinds and the `system:alerts` actor reach the activity
 * timeline in words. Without the actor mapping the row would read "Unknown" - the F-3 defect
 * again - and without the kind mapping it would show the raw token.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EventList } from '@/components/console/capabilities/EventList';
import type { EventDto } from '@/components/console/capability-types';
import { en, renderZh, zh } from '../support/i18n';
import { NOW } from './support/fixtures';

function alertEvent(kind: 'alert_sent' | 'alert_failed', detail: string): EventDto {
  return {
    id: `e-${kind}`,
    capabilityId: 'ai_image',
    providerId: 'prov-1',
    credentialId: '',
    label: '',
    kind,
    fromHealth: null,
    toHealth: null,
    status: null,
    detail,
    actor: 'system:alerts',
    actorLabel: null,
    createdAt: NOW - 60_000,
  };
}

const EVENTS = [
  alertEvent('alert_sent', 'pool.depleted HTTP 200'),
  alertEvent('alert_failed', 'pool.depleted gave up: http_500'),
];

describe('alert events in the activity timeline', () => {
  it('reads "Alert sent" and "Alert failed" by the alerting subsystem, not "Unknown"', () => {
    const html = renderToStaticMarkup(<EventList events={EVENTS} now={NOW} />);
    expect(html).toContain(en('capability.event.alertSent'));
    expect(html).toContain(en('capability.event.alertFailed'));
    expect(html).toContain(en('capability.activity.actorAlerts'));
    expect(html).not.toContain(en('capability.activity.actorUnknown'));
    expect(html).not.toContain('alert_sent');
    expect(html).toContain('pool.depleted gave up: http_500');
  });

  it('says the same in Chinese', () => {
    const html = renderZh(<EventList events={EVENTS} now={NOW} />);
    expect(html).toContain(zh('capability.event.alertSent'));
    expect(html).toContain(zh('capability.event.alertFailed'));
    expect(html).toContain(zh('capability.activity.actorAlerts'));
    expect(html).not.toContain(zh('capability.activity.actorUnknown'));
  });
});
