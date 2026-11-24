import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as adminLogsRoute from '@/app/api/admin/logs/route';
import * as statsRoute from '@/app/api/admin/stats/route';
import { closeDb, queryAll, queryOne } from '@/lib/db';
import { insertRequestLog, listRequestLogs } from '@/lib/logs';
import { logMediaRequest } from '@/lib/media/logging';
import type { RequestLogPublic, StatsPayload } from '@/lib/types';
import {
  apiRequest,
  beginAdminApiTest,
  memberUserId,
  readData,
  readError,
  type AdminApiWorld,
} from './admin-fixtures';
import { readJson } from '../../test-helpers';

/**
 * AC-14 (administration half): the five media columns of `request_logs` are written and read
 * back, a media row is told apart from a relay row, the model table leaves media rows out and
 * the capability table matches the log it summarises.
 */

let world: AdminApiWorld;

beforeEach(() => {
  world = beginAdminApiTest();
});

afterEach(() => {
  world.dispose();
  closeDb();
});

function relayRow(model = 'claude-3'): string {
  return insertRequestLog({
    protocol: 'anthropic',
    path: '/v1/messages',
    model,
    upstream: 'anthropic-main',
    status: 200,
    latencyMs: 40,
    inputTokens: 11,
    outputTokens: 22,
    apiKeyId: null,
  });
}

interface MediaRowOptions {
  userId?: string | null;
  capability?: string;
  status?: number;
  latencyMs?: number;
  jobId?: string | null;
  assetId?: string | null;
  error?: string | null;
  errorDetail?: string | null;
}

function mediaRow(options: MediaRowOptions = {}): string {
  const id = logMediaRequest({
    path: '/api/v1/media/images/generations',
    capability: options.capability ?? 'ai_image',
    caller: { userId: options.userId ?? null, apiKeyId: null },
    status: options.status ?? 200,
    latencyMs: options.latencyMs ?? 120,
    model: 'doubao-seedream-test',
    upstream: 'Seedream',
    providerId: 'provider-1',
    jobId: options.jobId ?? null,
    assetId: options.assetId ?? null,
    error: options.error ?? null,
    errorDetail: options.errorDetail ?? null,
  });
  if (!id) throw new Error('fixture: the media log row was not written');
  return id;
}

async function listLogs(query = ''): Promise<Response> {
  return adminLogsRoute.GET(apiRequest('GET', `/api/admin/logs${query}`));
}

async function logsOf(query: string): Promise<RequestLogPublic[]> {
  return (await readJson<{ data: RequestLogPublic[] }>(await listLogs(query))).data;
}

async function readStats(): Promise<StatsPayload> {
  const response = await statsRoute.GET(apiRequest('GET', '/api/admin/stats?range=24h'));
  return readData<StatsPayload>(response);
}

describe('the five media columns of request_logs', () => {
  it('are_written_by_the_media_writer_and_stay_null_on_a_relay_row', () => {
    const media = mediaRow({ userId: 'user-1', jobId: 'job-1', assetId: 'asset-1' });
    const relay = relayRow();

    const columns = (id: string) =>
      queryOne<Record<string, string | number | null>>(
        `SELECT protocol, input_tokens, output_tokens, capability, capability_provider_id,
                job_id, asset_id, user_id, stream
           FROM request_logs WHERE id = ?`,
        [id],
      );
    expect(columns(media)).toEqual({
      protocol: 'media',
      input_tokens: null,
      output_tokens: null,
      capability: 'ai_image',
      capability_provider_id: 'provider-1',
      job_id: 'job-1',
      asset_id: 'asset-1',
      user_id: 'user-1',
      stream: 0,
    });
    expect(columns(relay)).toMatchObject({
      protocol: 'anthropic',
      input_tokens: 11,
      capability: null,
      capability_provider_id: null,
      job_id: null,
      asset_id: null,
      user_id: null,
    });
  });

  it('reports_the_failure_sentence_to_an_administrator_and_never_to_a_member', async () => {
    const detail = 'no HTTP answer: fetch failed: connect ETIMEDOUT 180.184.47.154:443';
    mediaRow({ userId: 'user-1', status: 502, error: 'unreachable', errorDetail: detail });

    // The administrator gets the sentence the diagnosis was missing, on the same row as the
    // enumerable code.
    const admin = await logsOf('?capability=ai_image');
    expect(admin[0]).toMatchObject({ status: 502, error: 'unreachable', errorDetail: detail });

    // The member view of the same row (no credential fields, as `GET /api/me/logs` asks for):
    // the code stays, the internal addresses and the operator's upstream do not ride along.
    const member = listRequestLogs({ limit: 50, capability: 'ai_image' });
    expect(member.data[0]).toMatchObject({ error: 'unreachable' });
    expect(member.data[0]).not.toHaveProperty('errorDetail');
  });

  it('read_back_by_the_admin_log_endpoint_with_media_told_from_relay_rows', async () => {
    mediaRow({ userId: 'user-1', jobId: 'job-1', assetId: 'asset-1' });
    relayRow();

    const response = await listLogs();

    expect(response.status).toBe(200);
    const rows = (await readJson<{ data: RequestLogPublic[] }>(response)).data;
    const media = rows.find((row) => row.protocol === 'media');
    const relay = rows.find((row) => row.protocol === 'anthropic');
    expect(media).toMatchObject({
      path: '/api/v1/media/images/generations',
      model: 'doubao-seedream-test',
      upstream: 'Seedream',
      capability: 'ai_image',
      userId: 'user-1',
      jobId: 'job-1',
      assetId: 'asset-1',
      inputTokens: null,
      outputTokens: null,
      stream: false,
    });
    expect(relay).toMatchObject({ inputTokens: 11, outputTokens: 22 });
    expect(relay).not.toHaveProperty('capability');
  });
});

describe('GET /api/admin/logs filters of the media plane', () => {
  it('filters_by_capability_and_by_account', async () => {
    mediaRow({ userId: 'user-1', capability: 'ai_image' });
    mediaRow({ userId: 'user-2', capability: 'tts' });
    relayRow();

    const images = await logsOf('?capability=ai_image');
    const speech = await logsOf('?capability=tts');
    const mine = await logsOf('?userId=user-2');
    const nothing = await logsOf('?capability=audio_search');

    expect(images.map((row) => row.capability)).toEqual(['ai_image']);
    expect(speech.map((row) => row.userId)).toEqual(['user-2']);
    expect(mine.map((row) => row.capability)).toEqual(['tts']);
    expect(nothing).toEqual([]);
  });

  it('ignores_an_empty_filter_and_rejects_an_unknown_capability_with_400', async () => {
    mediaRow();
    relayRow();

    const everything = await logsOf('?capability=&userId=');
    const unknown = await listLogs('?capability=ai_music');

    expect(everything).toHaveLength(2);
    expect(unknown.status).toBe(400);
    expect((await readError(unknown)).message).toContain('capability');
  });

  it('keeps_the_cursor_paging_working_across_media_rows', async () => {
    for (let index = 0; index < 3; index += 1) mediaRow({ latencyMs: 100 + index });

    const first = await readJson<{ data: RequestLogPublic[]; nextCursor: string | null }>(
      await listLogs('?capability=ai_image&limit=2'),
    );
    const second = await readJson<{ data: RequestLogPublic[]; nextCursor: string | null }>(
      await listLogs(`?capability=ai_image&limit=2&cursor=${first.nextCursor}`),
    );

    expect(first.data).toHaveLength(2);
    expect(second.data).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
  });
});

describe('GET /api/admin/stats and the media plane', () => {
  it('leaves_media_rows_out_of_the_model_table_and_keeps_the_relay_models', async () => {
    mediaRow();
    mediaRow();
    relayRow('claude-3');

    const stats = await readStats();

    expect(stats.byModel.map((row) => row.model)).toEqual(['claude-3']);
    expect(JSON.stringify(stats.byModel)).not.toContain('doubao-seedream');
  });

  it('reports_byCapability_with_the_same_counts_as_the_log_it_summarises', async () => {
    mediaRow({ capability: 'ai_image', latencyMs: 100 });
    mediaRow({ capability: 'ai_image', latencyMs: 200 });
    mediaRow({ capability: 'ai_image', latencyMs: 900, status: 502 });
    mediaRow({ capability: 'tts', latencyMs: 50 });
    relayRow();

    const stats = await readStats();

    const logged = queryAll<{ capability: string; requests: number; errors: number }>(
      `SELECT capability, COUNT(*) AS requests,
              SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) AS errors
         FROM request_logs WHERE capability IS NOT NULL GROUP BY capability`,
    );
    const byName = Object.fromEntries(
      (stats.byCapability ?? []).map((row) => [row.capability, row]),
    );
    expect(Object.keys(byName).sort()).toEqual(logged.map((row) => row.capability).sort());
    for (const row of logged) {
      expect(byName[row.capability]).toMatchObject({
        requests: Number(row.requests),
        errors: Number(row.errors),
      });
    }
    expect(byName.ai_image).toMatchObject({ requests: 3, errors: 1, p50LatencyMs: 200 });
    expect(byName.tts).toMatchObject({ requests: 1, errors: 0, p50LatencyMs: 50 });
  });

  it('omits_byCapability_while_no_media_call_has_been_logged', async () => {
    relayRow();

    const stats = await readStats();

    expect(stats).not.toHaveProperty('byCapability');
  });

  it('counts_a_cookie_call_of_a_member_in_the_capability_table_without_an_api_key', async () => {
    mediaRow({ userId: memberUserId() });

    const stats = await readStats();

    expect(stats.byCapability).toEqual([
      { capability: 'ai_image', requests: 1, errors: 0, units: null, p50LatencyMs: 120 },
    ]);
  });
});
