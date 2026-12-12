import test from 'node:test';
import assert from 'node:assert/strict';
import { everythingCandidates } from '../lib/core.js';
import { resolveEverything } from '../lib/resolve-everything.js';

function fakeResolver(accepted) {
  const calls = [];
  return {
    calls,
    async resolveExecutable(candidate) {
      calls.push(candidate);
      if (accepted(candidate)) return candidate;
      throw new Error('not found');
    },
  };
}

test('a configured everythingPath is authoritative', async () => {
  const configured = 'D:/Everything/custom/Everything.exe';
  const subprocess = fakeResolver(() => true);
  const result = await resolveEverything({
    configured,
    esHint: 'D:/Everything/custom/es.exe',
    subprocess,
    signal: new AbortController().signal,
  });
  assert.deepEqual(result, { path: configured });
  assert.deepEqual(subprocess.calls, [configured]);
});

test('an invalid configured everythingPath does not fall back', async () => {
  const subprocess = fakeResolver(() => false);
  const result = await resolveEverything({
    configured: 'D:/missing/Everything.exe',
    subprocess,
    signal: new AbortController().signal,
  });
  assert.match(result.error, /configured at "D:\/missing\/Everything\.exe"/u);
  assert.equal(subprocess.calls.length, 1);
});

test('an esPath hint is tried before standard install folders', async () => {
  const hint = 'E:/Portable/Everything/es.exe';
  const expected = 'E:\\Portable\\Everything\\Everything.exe';
  const subprocess = fakeResolver((candidate) => candidate === expected);
  const result = await resolveEverything({
    configured: '',
    esHint: hint,
    subprocess,
    signal: new AbortController().signal,
  });
  assert.deepEqual(result, { path: expected });
  assert.equal(subprocess.calls[0], expected);
});

test('empty everythingPath tries standard locations and PATH', async () => {
  const subprocess = fakeResolver((candidate) => candidate === 'Everything.exe');
  const result = await resolveEverything({
    configured: '',
    subprocess,
    signal: new AbortController().signal,
  });
  assert.deepEqual(result, { path: 'Everything.exe' });
  assert.deepEqual(subprocess.calls, [...everythingCandidates(), 'Everything.exe']);
});

test('reports a useful error when Everything.exe cannot be found', async () => {
  const subprocess = fakeResolver(() => false);
  const result = await resolveEverything({
    configured: '',
    subprocess,
    signal: new AbortController().signal,
  });
  assert.match(result.error, /Everything\.exe was not found/u);
});
