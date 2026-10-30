import { beforeEach, describe, expect, it } from 'vitest';
import * as exportRoute from '@/app/api/admin/providers/[id]/credentials/events/export/route';
import { execute, queryOne } from '@/lib/db';
import {
  EVENTS_EXPORT_MAX,
  appendCredentialEvent,
  buildEventsCsv,
  eventsExportFileName,
  listEventsForExport,
} from '@/lib/provider-credentials';
import type { CredentialEvent } from '@/lib/types';
import { adminHeaders, jsonRequest, prepareTestEnv, readBody } from '../test-helpers';
import { makePool } from './fixtures';

const NOW = Date.UTC(2026, 9, 30, 8, 0, 0);

beforeEach(() => {
  prepareTestEnv();
});

function event(overrides: Partial<CredentialEvent> = {}): CredentialEvent {
  return {
    id: 'e1',
    credentialId: 'c1',
    label: 'Key 1',
    kind: 'health_changed',
    fromHealth: 'ok',
    toHealth: 'invalid',
    status: 401,
    detail: null,
    actor: 'system:traffic',
    createdAt: '2026-10-30T08:00:00.000Z',
    ...overrides,
  };
}

describe('buildEventsCsv', () => {
  it('writes the documented header and one row per event', () => {
    const csv = buildEventsCsv([event()]);
    const [header, row] = csv.replace('﻿', '').split('\r\n');
    expect(header).toBe('createdAt,kind,actor,label,fromHealth,toHealth,detail');
    expect(row).toBe('2026-10-30T08:00:00.000Z,health_changed,system:traffic,Key 1,ok,invalid,');
  });

  it.each(['=SUM(A1)', '+1', '-1', '@cmd', '\tcell', '\rcell'])(
    'defuses a spreadsheet formula in a label: %j',
    (label) => {
      const csv = buildEventsCsv([event({ label })]);
      expect(csv).toContain(`'${label}`.replace(/\r/g, '\r'));
    },
  );

  it('scrubs key-shaped text from detail again, even if it was stored unscrubbed', () => {
    const csv = buildEventsCsv([
      event({ detail: 'upstream said bad key sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV and Bearer abc.def.ghi' }),
    ]);
    expect(csv).not.toContain('sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV');
    expect(csv).not.toContain('abc.def.ghi');
    expect(csv).toContain('[redacted]');
  });

  it('quotes commas and quotes', () => {
    expect(buildEventsCsv([event({ label: 'a,"b"' })])).toContain('"a,""b"""');
  });

  it('names the file by date only', () => {
    expect(eventsExportFileName(NOW)).toBe('aragon-credential-events-2026-10-30.csv');
  });
});

describe('listEventsForExport', () => {
  it('caps the export at 2000 rows, newest first', () => {
    const pool = makePool({ keyCount: 1 });
    const insert = `INSERT INTO credential_events
      (id, provider_id, credential_id, label, kind, actor, created_at)
      VALUES (?, ?, 'c', 'k', 'updated', 'admin', ?)`;
    for (let index = 0; index < EVENTS_EXPORT_MAX + 25; index += 1) {
      execute(insert, [`bulk-${index}`, pool.provider.id, NOW + index]);
    }
    const rows = listEventsForExport({ providerId: pool.provider.id });
    expect(rows).toHaveLength(EVENTS_EXPORT_MAX);
    expect(new Date(rows[0]?.createdAt as string).getTime()).toBeGreaterThanOrEqual(
      new Date(rows[1]?.createdAt as string).getTime(),
    );
  });

  it('returns nothing for a credential id that belongs to another pool', () => {
    const first = makePool({ keyCount: 1, name: 'first' });
    const second = makePool({ keyCount: 1, name: 'second' });
    appendCredentialEvent({
      providerId: second.provider.id,
      credentialId: second.ids[0] as string,
      label: 'theirs',
      kind: 'updated',
      actor: 'admin',
    });
    const leaked = listEventsForExport({
      providerId: first.provider.id,
      credentialId: second.ids[0] as string,
    });
    expect(leaked).toEqual([]);
  });

  it('rejects an unknown kind', () => {
    const pool = makePool({ keyCount: 1 });
    expect(() => listEventsForExport({ providerId: pool.provider.id }, { kind: 'nope' })).toThrow();
  });
});

describe('GET /credentials/events/export', () => {
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

  it('requires an admin session', async () => {
    const pool = makePool({ keyCount: 1 });
    const response = await exportRoute.GET(
      jsonRequest(`http://localhost/x?providerId=${pool.provider.id}`, { method: 'GET' }),
      ctx(pool.provider.id),
    );
    expect([401, 403]).toContain(response.status);
  });

  it('answers 404 for an unknown provider', async () => {
    const response = await exportRoute.GET(
      jsonRequest('http://localhost/x', { method: 'GET', headers: adminHeaders() }),
      ctx('missing'),
    );
    expect(response.status).toBe(404);
  });

  it('downloads a CSV attachment without the provider name', async () => {
    const pool = makePool({ keyCount: 2, name: 'Secret Provider Name' });
    const response = await exportRoute.GET(
      jsonRequest('http://localhost/x', { method: 'GET', headers: adminHeaders() }),
      ctx(pool.provider.id),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/csv');
    const disposition = response.headers.get('content-disposition') ?? '';
    expect(disposition).toMatch(/^attachment; filename="aragon-credential-events-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(disposition).not.toContain('Secret');
    const body = await readBody(response);
    expect(body.split('\r\n')[0]).toContain('createdAt,kind,actor,label');
    expect(queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM credential_events')?.n).toBeGreaterThan(0);
  });

  it('answers 400 for an unknown kind', async () => {
    const pool = makePool({ keyCount: 1 });
    const response = await exportRoute.GET(
      jsonRequest('http://localhost/x?kind=nope', { method: 'GET', headers: adminHeaders() }),
      ctx(pool.provider.id),
    );
    expect(response.status).toBe(400);
  });
});
