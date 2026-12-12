import { spawn } from 'node:child_process';
import { dirname } from 'node:path';

/** Accepted values for the `quitOnExit` setting. */
export const QUIT_ON_EXIT_VALUES = Object.freeze(['always', 'never', 'ifStarted']);

/** Safe default: only stop an Everything instance this plugin started. */
export const DEFAULT_QUIT_ON_EXIT = 'ifStarted';

/** Lightweight es command used to prove that Everything is reachable over IPC. */
export const ES_PROBE_ARGS = Object.freeze(['-get-result-count']);

/** Coerce a stored setting to one of the supported quit policies. */
export function normalizeQuitOnExit(value) {
  return QUIT_ON_EXIT_VALUES.includes(value) ? value : DEFAULT_QUIT_ON_EXIT;
}

/**
 * Decide whether DSH disposal should ask Everything to quit.
 *
 * @param {unknown} policy configured quit policy
 * @param {boolean} startedByPlugin whether this run launched Everything
 * @returns {boolean} true when `-quit` should be sent
 */
export function shouldQuitEverything(policy, startedByPlugin) {
  const normalized = normalizeQuitOnExit(policy);
  if (normalized === 'always') return true;
  if (normalized === 'never') return false;
  return startedByPlugin === true;
}

/** Read the retained stdout of a completed probe process. */
function collectedStdout(handle) {
  return handle.collected?.stdout?.readFrom(0)?.text?.trim() ?? '';
}

/**
 * Probe whether Everything is usable by asking its own `es.exe` for the result
 * count. A process-list check is deliberately avoided: Everything Service may
 * leave a same-named process around without providing the GUI IPC endpoint that
 * `es.exe` needs.
 *
 * The probe succeeds only when `es.exe` exits successfully and prints a numeric
 * result count. Spawn failures, IPC errors, malformed output, cancellation, and
 * timeouts all report `running: false` so auto-start can try to launch the
 * background application.
 *
 * @param {object} input
 * @param {object} input.subprocess Host subprocess service
 * @param {string} input.esPath resolved `es.exe`
 * @param {string} input.cwd absolute working directory for the probe
 * @param {number} [input.timeoutMs] probe deadline
 * @param {AbortSignal} [input.signal] caller cancellation
 * @returns {Promise<{running: boolean}>}
 */
export async function probeEverything({
  subprocess,
  esPath,
  cwd,
  timeoutMs = 5000,
  signal,
}) {
  const controller = new AbortController();
  let timedOut = false;
  let timer;
  let handle;

  const onAbort = () => controller.abort(signal?.reason);
  if (signal?.aborted === true) return { running: false };
  signal?.addEventListener('abort', onAbort, { once: true });
  timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Everything IPC probe timed out after ${timeoutMs} ms.`));
  }, timeoutMs);

  try {
    try {
      handle = subprocess.spawn({
        argv: [esPath, ...ES_PROBE_ARGS],
        cwd,
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: 4096 },
          stderr: { maxBytes: 8192 },
        },
        graceMs: Math.min(1000, timeoutMs),
        signal: controller.signal,
      });
    } catch {
      return { running: false };
    }

    let outcome;
    try {
      outcome = await handle.done;
    } catch {
      return { running: false };
    }

    if (timedOut || signal?.aborted === true) return { running: false };
    if (outcome.exitCode !== 0 || outcome.signal !== null) return { running: false };
    return { running: /^\d+$/u.test(collectedStdout(handle)) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    if (timedOut) {
      try {
        handle?.terminate?.();
      } catch {
        // Probe teardown is best effort; the provider owns final cleanup.
      }
    }
  }
}

/** Convenience wrapper for callers that only need the boolean fact. */
export async function isEverythingRunning(options) {
  return (await probeEverything(options)).running;
}

/**
 * Launch Everything in the background with `-startup`.
 *
 * The child is intentionally detached and unref'ed so DSH's process service
 * does not own it: the quit policy must be able to leave Everything running
 * after DSH exits.
 *
 * @param {object} input
 * @param {string} input.executable resolved `Everything.exe`
 * @param {typeof spawn} [input.spawnProcess] injectable process launcher
 * @returns {Promise<{pid: number | undefined}>}
 */
export async function launchEverything({ executable, spawnProcess = spawn }) {
  return await new Promise((resolve, reject) => {
    let child;
    let settled = false;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    try {
      child = spawnProcess(executable, ['-startup'], {
        cwd: dirname(executable),
        detached: true,
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch (error) {
      fail(error);
      return;
    }

    child.once('error', fail);
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      try {
        child.unref();
      } catch {
        // Unref is best effort; detached already decouples the process.
      }
      resolve({ pid: child.pid });
    });
  });
}

/**
 * Ask Everything to exit with `-quit`. The short-lived command is awaited so
 * shutdown observes whether the request was accepted.
 *
 * @param {object} input
 * @param {string} input.executable resolved `Everything.exe`
 * @param {typeof spawn} [input.spawnProcess] injectable process launcher
 * @param {number} [input.timeoutMs] quit command deadline
 * @returns {Promise<void>}
 */
export async function quitEverything({ executable, spawnProcess = spawn, timeoutMs = 5000 }) {
  await new Promise((resolve, reject) => {
    let child;
    let settled = false;
    let timer;

    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error === undefined) resolve();
      else reject(error);
    };

    try {
      child = spawnProcess(executable, ['-quit'], {
        cwd: dirname(executable),
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)));
      return;
    }

    timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // Best effort; DSH is already shutting down.
      }
      finish(new Error(`Everything did not acknowledge -quit within ${timeoutMs} ms.`));
    }, timeoutMs);

    child.once('error', (error) => finish(error));
    child.once('exit', (code) => {
      if (code === 0) finish();
      else finish(new Error(`Everything -quit exited with code ${code ?? '(unknown)'}.`));
    });
  });
}
