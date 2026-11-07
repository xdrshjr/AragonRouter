import { sha256Hex } from '@/lib/crypto';
import type { ParsedNode } from './node-shape';

/**
 * Endpoint fingerprint: what makes two subscription lines *the same node*.
 *
 * The name is deliberately **not** part of it. Real subscriptions rename their nodes as
 * traffic and expiry counters move (the sample airport repeats one hysteria2 endpoint
 * fifteen times with names like `剩余流量：364.71 GB`), so including the name would turn one
 * machine into fifteen nodes - and the rotation would then hammer that single machine.
 */

/** Parameters that do not change where a connection goes. */
const COSMETIC_PARAMS: readonly string[] = ['ps', 'name', 'remarks', 'remark', 'group'];

/** Stable sha256 over everything that does affect the connection. */
export function nodeFingerprint(node: ParsedNode): string {
  const params = Object.keys(node.params)
    .filter((key) => !COSMETIC_PARAMS.includes(key.toLowerCase()))
    .sort()
    .map((key) => `${key}=${node.params[key] ?? ''}`)
    .join('&');
  return sha256Hex(
    [
      node.protocol,
      node.server.toLowerCase(),
      node.port,
      node.credential ?? '',
      node.transport ?? '',
      node.security ?? '',
      node.sni ?? '',
      params,
    ].join('|'),
  );
}
