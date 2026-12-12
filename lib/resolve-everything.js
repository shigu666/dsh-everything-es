import { dirname, join } from 'node:path';
import { everythingCandidates, nativePath } from './core.js';

/**
 * Resolve `Everything.exe` through the Host subprocess service's execution
 * world. The GUI executable is discovered through the same installation
 * folders as `es.exe`, then through PATH.
 *
 * A configured path is authoritative: if it is invalid we report that instead
 * of silently falling back to another installation. The configured `esPath`
 * is used only as an optional hint, so a custom CLI installation also points
 * the lifecycle manager at the matching GUI executable.
 *
 * @param {object} input
 * @param {unknown} input.configured configured `everythingPath`
 * @param {unknown} [input.esHint] configured `esPath`, used to infer its folder
 * @param {object} input.subprocess Host subprocess service
 * @param {AbortSignal | undefined} input.signal caller cancellation
 * @returns {Promise<{path: string} | {error: string}>}
 */
export async function resolveEverything({ configured, esHint, subprocess, signal }) {
  if (typeof configured === 'string' && configured.trim() !== '') {
    const path = nativePath(configured);
    try {
      return { path: await subprocess.resolveExecutable(path, undefined, signal) };
    } catch (error) {
      signal?.throwIfAborted();
      const detail = error instanceof Error ? ` ${error.message}` : '';
      return {
        error: `Everything was configured at "${configured}", but that file is not a usable executable.${detail}`,
      };
    }
  }

  if (typeof esHint === 'string' && esHint.trim() !== '') {
    const hinted = join(dirname(nativePath(esHint)), 'Everything.exe');
    try {
      return { path: await subprocess.resolveExecutable(hinted, undefined, signal) };
    } catch {
      signal?.throwIfAborted();
    }
  }

  for (const candidate of everythingCandidates()) {
    try {
      return { path: await subprocess.resolveExecutable(candidate, undefined, signal) };
    } catch {
      signal?.throwIfAborted();
    }
  }

  for (const name of ['Everything.exe', 'Everything']) {
    try {
      return { path: await subprocess.resolveExecutable(name, undefined, signal) };
    } catch {
      signal?.throwIfAborted();
    }
  }

  return {
    error:
      'Everything.exe was not found. Install Everything, set the everythingPath setting to Everything.exe (for example D:/Program Files/Everything/Everything.exe), or add its folder to PATH.',
  };
}
