import { nodeBuiltin } from '@/lib/alerts/node-builtins';
import { PaymentGatewayError } from '../errors';
import { formatCents, parseMoneyToCents } from '../pricing';
import { scrubSecrets } from '../redact';
import { generateSign } from './sign';
import type {
  CreatePaymentInput,
  CreatePaymentResult,
  PaymentProvider,
  ProviderOrderState,
  QueryOptions,
} from './types';

/**
 * ZPay (EPay protocol) provider (spec 5.8.2). Built from decrypted credentials per call, with
 * an injectable `fetch` so tests never touch the network. Nothing here reads the database.
 */

export const ZPAY_CREATE_TIMEOUT_MS = 15_000;
export const ZPAY_QUERY_TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 64 * 1024;
const NAME_MAX = 60;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ZPayConfig {
  apiUrl: string;
  pid: string;
  key: string;
}

/** The client IP ZPay requires: first valid XFF / x-real-ip address, else `127.0.0.1` (RV-4). */
export function resolveClientIp(request: Request): string {
  const { isIP } = nodeBuiltin<{ isIP(value: string): number }>('node:net');
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
  const real = request.headers.get('x-real-ip')?.trim() ?? '';
  for (const candidate of [forwarded, real]) {
    if (candidate !== '' && isIP(candidate) !== 0) return candidate;
  }
  return '127.0.0.1';
}

/** `AragonRouter {plan} × {periods}`, control characters removed, at most 60 characters. */
export function buildOrderName(planName: string, periods: number): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = `AragonRouter ${planName} × ${periods}`.replace(/[\u0000-\u001f\u007f]/g, ' ');
  return Array.from(cleaned).slice(0, NAME_MAX).join('');
}

async function readBoundedJson(response: Response): Promise<Record<string, unknown>> {
  if (!response.ok) throw new PaymentGatewayError('the payment gateway answered with an error');
  const reader = response.body?.getReader();
  if (!reader) throw new PaymentGatewayError('the payment gateway sent an empty answer');
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new PaymentGatewayError('the payment gateway answer is too large');
    }
    chunks.push(value);
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // fall through to the shared error below
  }
  throw new PaymentGatewayError('the payment gateway answer is not valid JSON');
}

function asUrl(value: unknown): string | undefined {
  return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : undefined;
}

/** `code` and `status` come as `1` or `"1"` depending on the EPay implementation. */
function isOne(value: unknown): boolean {
  return value === 1 || value === '1';
}

/** A ZPay provider bound to one set of credentials. */
export function createZPayProvider(
  config: ZPayConfig,
  fetchImpl: FetchLike = (input, init) => globalThis.fetch(input, init),
): PaymentProvider & { ping(): Promise<ZPayPing> } {
  const secrets = [config.key];

  async function call(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    try {
      return await fetchImpl(url, {
        ...init,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const timedOut = error instanceof Error && /abort|timeout/i.test(error.name + error.message);
      throw new PaymentGatewayError(
        timedOut ? 'the payment gateway timed out' : 'the payment gateway is unreachable',
      );
    }
  }

  async function createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const fields: Record<string, string> = {
      pid: config.pid,
      type: input.payType,
      out_trade_no: input.outTradeNo,
      notify_url: input.notifyUrl,
      name: input.name,
      money: formatCents(input.amountCents),
      clientip: input.clientIp,
      device: input.device,
    };
    const body = new URLSearchParams({
      ...fields,
      sign: generateSign(fields, config.key),
      sign_type: 'MD5',
    });
    const response = await call(
      `${config.apiUrl}/mapi.php`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      ZPAY_CREATE_TIMEOUT_MS,
    );
    const json = await readBoundedJson(response);
    if (!isOne(json.code)) {
      const message = typeof json.msg === 'string' ? json.msg : 'order creation refused';
      throw new PaymentGatewayError(`ZPay: ${scrubSecrets(message, secrets).slice(0, 120)}`);
    }
    const payUrl = asUrl(json.payurl);
    const qrCodeUrl = asUrl(json.qrcode);
    const imgUrl = asUrl(json.img);
    if (!payUrl && !qrCodeUrl && !imgUrl) {
      throw new PaymentGatewayError('ZPay answered without a payment link');
    }
    const tradeNo = typeof json.trade_no === 'string' ? json.trade_no : undefined;
    return { kind: 'qr', payUrl, qrCodeUrl, imgUrl, tradeNo };
  }

  async function queryRaw(outTradeNo: string, timeoutMs: number): Promise<Record<string, unknown>> {
    const query = new URLSearchParams({
      act: 'order',
      pid: config.pid,
      key: config.key,
      out_trade_no: outTradeNo,
    });
    const response = await call(`${config.apiUrl}/api.php?${query}`, { method: 'GET' }, timeoutMs);
    return readBoundedJson(response);
  }

  async function queryOrder(
    outTradeNo: string,
    options: QueryOptions = {},
  ): Promise<ProviderOrderState> {
    const json = await queryRaw(outTradeNo, options.timeoutMs ?? ZPAY_QUERY_TIMEOUT_MS);
    const money = parseMoneyToCents(
      typeof json.money === 'number' ? String(json.money) : json.money,
    );
    return {
      paid: isOne(json.status),
      tradeNo: typeof json.trade_no === 'string' ? json.trade_no : undefined,
      amountCents: money ?? undefined,
    };
  }

  async function ping(): Promise<ZPayPing> {
    try {
      const json = await queryRaw('AR-CONNECTIVITY-PROBE', ZPAY_QUERY_TIMEOUT_MS);
      const message = scrubSecrets(typeof json.msg === 'string' ? json.msg : '', secrets);
      const looksBad = /密钥|商户|key|pid|merchant/i.test(message);
      return { result: looksBad ? 'bad_credentials' : 'reachable', message: message.slice(0, 120) };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unreachable';
      return { result: 'unreachable', message: scrubSecrets(message, secrets).slice(0, 120) };
    }
  }

  return { id: 'zpay', createPayment, queryOrder, ping };
}

export interface ZPayPing {
  result: 'reachable' | 'bad_credentials' | 'unreachable';
  message: string;
}
