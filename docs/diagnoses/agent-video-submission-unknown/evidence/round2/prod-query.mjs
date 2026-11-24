import { DatabaseSync } from 'node:sqlite';

/**
 * Read-only evidence collector for round 2 of
 * docs/diagnoses/agent-video-submission-unknown.
 *
 * Answers three questions the first round could not answer from the deployed box:
 *   1. which job-level error codes has production actually produced, and when;
 *   2. which capability rows carry an error in request_logs (media calls only), and when;
 *   3. how many ai_video submissions are there in total, so a rate can be stated.
 *
 * The handle is opened readOnly: this script must never write to production.
 */
const DATABASE = '/opt/aragon-router/data/aragon.db';

const db = new DatabaseSync(DATABASE, { readOnly: true });

const jobErrors = db
  .prepare(
    'select error_code, count(*) as c, ' +
      "datetime(min(created_at)/1000, 'unixepoch') as first_at, " +
      "datetime(max(created_at)/1000, 'unixepoch') as last_at " +
      'from media_jobs where error_code is not null group by error_code',
  )
  .all();
console.log('JOB_ERRORS ' + JSON.stringify(jobErrors));

const logErrors = db
  .prepare(
    'select capability, error, count(*) as c, ' +
      "datetime(max(created_at)/1000, 'unixepoch') as last_at " +
      'from request_logs where capability is not null and error is not null ' +
      'group by capability, error',
  )
  .all();
console.log('LOG_ERRORS ' + JSON.stringify(logErrors));

const videoByStatus = db
  .prepare(
    "select status, count(*) as c, datetime(max(created_at)/1000, 'unixepoch') as last_at " +
      "from media_jobs where capability_id = 'ai_video' group by status order by c desc",
  )
  .all();
console.log('VIDEO_BY_STATUS ' + JSON.stringify(videoByStatus));

const recent = db
  .prepare(
    "select id, status, error_code, datetime(created_at/1000, 'unixepoch') as at " +
      "from media_jobs where capability_id = 'ai_video' order by created_at desc limit 10",
  )
  .all();
console.log('RECENT_VIDEO ' + JSON.stringify(recent));
