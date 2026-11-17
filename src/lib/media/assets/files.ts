/**
 * Small filesystem helpers shared by the store, the purge and the reader.
 *
 * Kept apart so each of them tolerates a vanished file the same way: a file that is
 * already gone is the outcome a delete wanted, and for a reader it is a 404, never a 500.
 */

import fsp from 'node:fs/promises';

/** True for the "no such file" error the OS reports for a missing path. */
export function isMissingFileError(error: unknown): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT';
}

/**
 * Delete a file; a missing file is fine.
 *
 * @returns whether this call actually removed something.
 * @throws any other filesystem error (permissions, a directory in the way).
 */
export async function removeFile(filePath: string): Promise<boolean> {
  try {
    await fsp.unlink(filePath);
    return true;
  } catch (error) {
    // ENOENT: someone (a retry, a concurrent cleanup) already removed it, which is the goal.
    if (isMissingFileError(error)) return false;
    throw error;
  }
}

/**
 * Delete a file whose rows already say it is gone, and never throw for it.
 *
 * The caller has committed the deletion; failing the request now would tell the user their
 * delete did not happen when it did. A file left behind is harmless (content-addressed, no
 * reader reaches it) and the purge, which removes it once the row is physically deleted,
 * retries it, so the failure is logged and not raised.
 *
 * @returns whether this call actually removed something.
 */
export async function removeFileOrWarn(filePath: string): Promise<boolean> {
  try {
    return await removeFile(filePath);
  } catch (error) {
    console.warn(`[media] could not remove ${filePath}; the next purge retries it:`, error);
    return false;
  }
}

/** Whether `filePath` exists and is a regular file. */
export async function isRegularFile(filePath: string): Promise<boolean> {
  try {
    return (await fsp.stat(filePath)).isFile();
  } catch (error) {
    if (isMissingFileError(error)) return false;
    throw error;
  }
}
