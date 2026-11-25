/**
 * 诊断用最小数据环境：把 dev 库复制一份，只留下「近 7 天有流量」这一种事实，
 * 并铸造一个 admin 会话，供浏览器直连 /console 观察 USAGE 图表。
 *
 * 用法：
 *   node docs/diagnoses/usage-chart-squashed-axis-text/evidence/repro/seed-db.mjs
 * 输出：
 *   <repro>/db/aragon-repro.db  （复制品，绝不写 data/aragon.db）
 *   <repro>/session.txt         （aragon_session cookie 的明文值）
 *
 * 该脚本只做两件事：复制真实库、插入足够多的 request_logs 行 + admin 会话行。
 * 不修改仓库里任何源文件。
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../../../..');
const OUT_DIR = join(HERE, 'db');
const OUT_DB = join(OUT_DIR, 'aragon-repro.db');
const SOURCE_DB = join(REPO, 'data', 'aragon.db');

const DAY_MS = 24 * 60 * 60 * 1000;

/** 近 7 天（含今天）每天的请求数：形状贴近用户截图里那条曲线。 */
const DAILY_REQUESTS = [3, 0, 2, 148, 320, 61, 34];

mkdirSync(OUT_DIR, { recursive: true });
for (const suffix of ['', '-wal', '-shm']) rmSync(`${OUT_DB}${suffix}`, { force: true });
copyFileSync(SOURCE_DB, OUT_DB);

const db = new DatabaseSync(OUT_DB);
const now = Date.now();
const todayStart = Math.floor(now / DAY_MS) * DAY_MS;
const oldestStart = todayStart - (DAILY_REQUESTS.length - 1) * DAY_MS;

// 清空真实库里的历史流量，让「近 7 天曲线」只由本脚本决定，复现结果可重复。
db.exec('DELETE FROM request_logs');

const insertLog = db.prepare(
  `INSERT INTO request_logs
     (created_at, status, model, path, protocol, latency_ms, input_tokens, output_tokens)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
);

let total = 0;
DAILY_REQUESTS.forEach((count, dayIndex) => {
  const dayStart = oldestStart + dayIndex * DAY_MS;
  for (let index = 0; index < count; index += 1) {
    const at = dayStart + Math.floor((index + 0.5) * (DAY_MS / Math.max(count, 1)));
    insertLog.run(at, index % 97 === 0 ? 500 : 200, 'claude-sonnet-4', '/api/v1/messages', 'anthropic', 420, 1200, 480);
    total += 1;
  }
});

const admin = db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
if (!admin) throw new Error('admin 账号不存在，无法铸造会话');

const sessionId = randomBytes(16).toString('hex');
const secret = randomBytes(32).toString('hex');
const tokenHash = createHash('sha256').update(secret).digest('hex');
db.prepare(
  `INSERT INTO user_sessions
     (id, user_id, token_hash, created_at, last_seen_at, expires_at, revoked_at, user_agent, ip)
   VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
).run(sessionId, admin.id, tokenHash, now, now, now + 7 * DAY_MS, 'diagnosis-repro', '127.0.0.1');

const token = `${sessionId}.${secret}`;
writeFileSync(join(HERE, 'session.txt'), `${token}\n`, 'utf8');
console.log(JSON.stringify({ db: OUT_DB, requestLogs: total, adminId: admin.id, cookieName: 'aragon_session' }, null, 2));
db.close();
if (existsSync(`${OUT_DB}-wal`)) console.log('note: 复制品仍有 -wal 文件');
