import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  isEverythingRunning,
  launchEverything,
  normalizeQuitOnExit,
  probeEverything,
  quitEverything,
  shouldQuitEverything,
} from '../lib/everything-lifecycle.js';

function fakeChild() {
  const child = new EventEmitter();
  child.pid = 4242;
  child.stdout = new EventEmitter();
  child.killed = false;
  child.unrefCalled = false;
  child.kill = () => {
    child.killed = true;
  };
  child.unref = () => {
    child.unrefCalled = true;
  };
  return child;
}

test('quit policies are normalized and evaluated correctly', () => {
  assert.equal(normalizeQuitOnExit('always'), 'always');
  assert.equal(normalizeQuitOnExit('unexpected'), 'ifStarted');
  assert.equal(shouldQuitEverything('always', false), true);
  assert.equal(shouldQuitEverything('never', true), false);
  assert.equal(shouldQuitEverything('ifStarted', true), true);
  assert.equal(shouldQuitEverything('ifStarted', false), false);
});

function probeSubprocess({ exitCode = 0, signal = null, stdout = '' } = {}) {
  const calls = [];
  return {
    calls,
    spawn(spec) {
      calls.push(spec);
      return {
        done: Promise.resolve({ exitCode, signal }),
        collected: { stdout: { readFrom: () => ({ text: stdout }) } },
        terminate() {},
      };
    },
  };
}

test('probeEverything uses es IPC and treats a numeric count as running', async () => {
  const subprocess = probeSubprocess({ stdout: '1478301\r\n' });
  const result = await probeEverything({
    subprocess,
    esPath: 'C:\\Everything\\es.exe',
    cwd: 'C:\\work',
  });
  assert.deepEqual(result, { running: true });
  assert.deepEqual(subprocess.calls[0].argv, ['C:\\Everything\\es.exe', '-get-result-count']);
  assert.equal(subprocess.calls[0].cwd, 'C:\\work');
  assert.equal(subprocess.calls[0].stdio.stdin, 'ignore');
});

test('isEverythingRunning treats an es IPC failure as not running', async () => {
  const running = await isEverythingRunning({
    subprocess: probeSubprocess({ exitCode: 1, stdout: 'Error 2: Everything IPC failed' }),
    esPath: 'C:\\Everything\\es.exe',
    cwd: 'C:\\work',
  });
  assert.equal(running, false);
});

test('probeEverything requires a numeric result count', async () => {
  const result = await probeEverything({
    subprocess: probeSubprocess({ stdout: 'unexpected output' }),
    esPath: 'C:\\Everything\\es.exe',
    cwd: 'C:\\work',
  });
  assert.deepEqual(result, { running: false });
});
test('launchEverything uses -startup and detaches the child', async () => {
  const calls = [];
  const child = fakeChild();
  const result = await launchEverything({
    executable: 'D:\\Everything\\Everything.exe',
    spawnProcess(command, args, options) {
      calls.push({ command, args, options });
      queueMicrotask(() => child.emit('spawn'));
      return child;
    },
  });
  assert.deepEqual(result, { pid: 4242 });
  assert.equal(calls[0].command, 'D:\\Everything\\Everything.exe');
  assert.deepEqual(calls[0].args, ['-startup']);
  assert.equal(calls[0].options.detached, true);
  assert.equal(child.unrefCalled, true);
});

test('quitEverything waits for a successful -quit command', async () => {
  const calls = [];
  const child = fakeChild();
  await quitEverything({
    executable: 'D:\\Everything\\Everything.exe',
    spawnProcess(command, args, options) {
      calls.push({ command, args, options });
      queueMicrotask(() => child.emit('exit', 0));
      return child;
    },
  });
  assert.equal(calls[0].command, 'D:\\Everything\\Everything.exe');
  assert.deepEqual(calls[0].args, ['-quit']);
  assert.equal(calls[0].options.detached, undefined);
});
