
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
const stop=process.env.ARAGON_TEST_STOP;
const originalOpen=fs.open;
fs.open=async function(path,...args) {
  const handle=await originalOpen(path,...args);
  const originalWrite=handle.writeFile.bind(handle);
  handle.writeFile=async function(bytes,...rest) {
    const name=String(path).replaceAll('\\','/');
    if (stop==='partial-credential' && name.endsWith('/.local/credentials.json')) {
      await originalWrite(bytes.subarray(0,12)); process.exit(88);
    }
    let phase;
    if (name.endsWith('/journal.json.tmp')) phase=JSON.parse(bytes.toString()).phase;
    if (stop==='journal-'+phase+'-before') process.exit(88);
    const result=await originalWrite(bytes,...rest);
    if (stop==='journal-'+phase+'-after') process.exit(88);
    if (stop==='complete-stage' && name.includes('/stage-') && name.endsWith('/SKILL.md')) {
      process.exit(88);
    }
    return result;
  };
  return handle;
};
const originalRename=fs.rename;
let transientFailures=0;
fs.rename=async function(from,to) {
  const source=String(from).replaceAll('\\','/');
  const dest=String(to).replaceAll('\\','/');
  if(stop==='transient-rename' && source.includes('/stage-')
    &&dest.endsWith('/aragon-router-api')&&transientFailures++<2) {
    const error=new Error('temporary file lock');error.code='EPERM';throw error;
  }
  const point=dest.includes('/backup-') ? 'backup'
    : source.includes('/stage-') && dest.endsWith('/aragon-router-api') ? 'promote'
    : source.includes('/.credentials-') ? 'confirmation' : '';
  if (stop===point+'-before') process.exit(88);
  const result=await originalRename(from,to);
  if (stop===point+'-after') process.exit(88);
  return result;
};
const originalUnlink=fs.unlink;
fs.unlink=async function(path) {
  const result=await originalUnlink(path);
  if (stop==='cleanup-after' && String(path).includes('backup-')
    && String(path).endsWith('SKILL.md')) process.exit(88);
  return result;
};
syncBuiltinESMExports();
