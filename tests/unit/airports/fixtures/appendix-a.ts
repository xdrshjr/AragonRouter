/**
 * Fixture built from the real subscription sample in spec appendix A (§附录 A).
 *
 * The shapes are the ones the appendix records: `vless` links carrying a reality
 * `pbk/sid/fp/flow` set, one `hysteria2` endpoint repeated with plan-banner names
 * (traffic / expiry / reset reminders), and the remaining protocols the parser claims
 * to support. Every credential, uuid, public key and token is a fixed fake value; the
 * point of the fixture is the *shape*, never a secret.
 *
 * Base64 payloads are computed at load time with `Buffer` so a snapshot never depends
 * on a hand-written encoding error.
 */

export const FAKE_UUID = '11111111-2222-4333-8444-555555555555';
export const FAKE_UUID_2 = '99999999-8888-4777-8666-555555555555';
export const FAKE_REALITY_PUBLIC_KEY = 'pbk-FAKE-0123456789abcdef0123456789abcdef';
export const FAKE_REALITY_SHORT_ID = 'fedcba9876543210';

/** `vless://<uuid>@3.0.181.100:50284?...` — appendix A's flagship line. */
export function vlessLine(index: number, host = '3.0.181.100'): string {
  const port = 50_284 + index;
  return (
    `vless://${FAKE_UUID}@${host}:${port}` +
    '?mode=multi&security=reality&encryption=none&type=tcp&flow=xtls-rprx-vision' +
    `&pbk=${FAKE_REALITY_PUBLIC_KEY}&sid=${FAKE_REALITY_SHORT_ID}` +
    '&sni=www.tue.nl&servername=www.tue.nl&spx=%2F&fp=chrome' +
    `#%F0%9F%87%AD%F0%9F%87%B0HK-${String(index).padStart(2, '0')}`
  );
}

/** `hysteria2://<password>@a6...:41391?sni=..&insecure=1#<banner>` */
export function hysteria2Line(name: string): string {
  return `hysteria2://${FAKE_UUID_2}@a6.example-airport.invalid:41391?sni=www.bing.com&insecure=1#${name}`;
}

export function trojanLine(): string {
  return (
    'trojan://trojan-fake-pass@trojan.example-airport.invalid:443' +
    '?security=tls&sni=trojan.example-airport.invalid&type=ws&path=%2Fws#TROJAN-01'
  );
}

export function shadowsocksLine(): string {
  const userinfo = Buffer.from('aes-256-gcm:ss-fake-pass', 'utf8').toString('base64');
  return `ss://${userinfo}@ss.example-airport.invalid:8388#SS-01`;
}

export function vmessLine(): string {
  const payload = {
    v: '2',
    ps: 'VM-IGNORED-BY-THE-PARSER',
    add: 'vmess.example-airport.invalid',
    port: '443',
    id: FAKE_UUID,
    aid: '0',
    scy: 'auto',
    net: 'ws',
    type: 'none',
    host: 'vmess.example-airport.invalid',
    path: '/vm',
    tls: 'tls',
    sni: 'vmess.example-airport.invalid',
    alpn: 'h2,http/1.1',
    fp: 'chrome',
  };
  return `vmess://${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}`;
}

export function tuicLine(): string {
  return (
    `tuic://${FAKE_UUID}:tuic-fake-pass@tuic.example-airport.invalid:443` +
    '?congestion_control=bbr&alpn=h3&sni=tuic.example-airport.invalid#TUIC-01'
  );
}

export function socks5Line(name = 'SOCKS-01'): string {
  return `socks5://socks-user:socks-pass@socks.example-airport.invalid:1080#${name}`;
}

export function httpLine(): string {
  return 'http://http-user:http-pass@http.example-airport.invalid:8080#HTTP-01';
}

/**
 * The whole sample body: 33 vless lines become 4 distinct endpoints here, the
 * hysteria2 endpoint repeats with the three informational names the appendix lists,
 * and every other supported protocol appears once.
 */
export const APPENDIX_A_BODY: string = [
  ...[0, 1, 2, 3].map((index) => vlessLine(index)),
  hysteria2Line('剩余流量：364.71 GB'),
  hysteria2Line('距离下次重置剩余：12 天'),
  hysteria2Line('套餐到期：2026-05-01'),
  hysteria2Line('HK-hysteria2-01'),
  trojanLine(),
  shadowsocksLine(),
  vmessLine(),
  tuicLine(),
  socks5Line(),
  httpLine(),
].join('\n');

/** The same sample as providers ship it: one base64 blob. */
export const APPENDIX_A_BASE64: string = Buffer.from(APPENDIX_A_BODY, 'utf8').toString('base64');

/** A plan banner plus one node', the shape of the Clash `proxies:` section. */
export const CLASH_YAML_BODY: string = [
  'mixed-port: 7890',
  'proxies:',
  '  - { name: "HK-Reality", type: vless, server: hk.example-airport.invalid, port: 443, ' +
    `uuid: ${FAKE_UUID}, network: tcp, tls: true, servername: hk.example-airport.invalid, ` +
    'flow: xtls-rprx-vision, client-fingerprint: chrome, ' +
    `reality-opts: { public-key: ${FAKE_REALITY_PUBLIC_KEY}, short-id: ${FAKE_REALITY_SHORT_ID} } }`,
  '  - { name: "SS-01", type: ss, server: ss.example-airport.invalid, port: 8388, ' +
    'cipher: aes-256-gcm, password: ss-fake-pass }',
  '  - { name: "WG-01", type: wireguard, server: wg.example-airport.invalid, port: 51820 }',
  'proxy-groups:',
  '  - { name: auto, type: select, proxies: [HK-Reality, SS-01] }',
].join('\n');
