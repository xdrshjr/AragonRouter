import { handleZPayNotify } from '@/lib/billing/providers/notify';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function plainText(body: 'success' | 'fail'): Response {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/**
 * ZPay asynchronous notification. No session, GET only (the gateway calls with a query string),
 * and the answer is plain text: `success` once the order is fully handled, `fail` so the gateway
 * retries. All decisions (signature first, then pid / status / amount) live in `handleZPayNotify`.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const params: Record<string, string> = {};
    new URL(request.url).searchParams.forEach((value, name) => {
      params[name] = value;
    });
    return plainText((await handleZPayNotify(params)).body);
  } catch (error) {
    console.error('[billing] notify handler failed:', error instanceof Error ? error.name : error);
    return plainText('fail');
  }
}
