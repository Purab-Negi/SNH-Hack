import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { LIMITS, isAllowedOrigin, isValidPath, parseClientMsg, rateLimiter } from '../server/validate.ts';

const op = (over: Record<string, unknown> = {}) => ({
  id: '0mid1x2ab.00000.laptop-ab12',
  hlc: '0mid1x2ab.00000.laptop-ab12',
  device: 'laptop',
  user: 'ava',
  path: 'w/rev/title',
  value: 'Revenue',
  seenSeq: 3,
  ...over,
});

test('a well-formed hello and ops batch are accepted', () => {
  assert.ok(
    parseClientMsg(
      JSON.stringify({ t: 'hello', ws: 'demo', device: 'laptop', user: 'ava', name: 'Laptop', kind: 'laptop', lastSeq: 0 }),
    ),
  );
  assert.ok(parseClientMsg(JSON.stringify({ t: 'ops', ops: [op()] })));
});

test('malformed frames are dropped instead of reaching the sequencer', () => {
  assert.equal(parseClientMsg('not json'), null);
  assert.equal(parseClientMsg('null'), null);
  assert.equal(parseClientMsg(JSON.stringify({ t: 'ops', ops: 'nope' })), null);
  for (const bad of [{ path: 42 }, { seenSeq: -1 }, { device: '../etc' }, { hlc: 'whatever' }]) {
    const m = parseClientMsg(JSON.stringify({ t: 'ops', ops: [op(bad)] }));
    assert.ok(m && m.t === 'ops' && m.ops.length === 0 && m.invalid.length === 1, JSON.stringify(bad));
  }
  assert.equal(
    parseClientMsg(JSON.stringify({ t: 'hello', ws: 'demo', device: 'x', user: 'ava', name: 'X', kind: 'laptop', lastSeq: 1.5 })),
    null,
  );
  assert.equal(parseClientMsg(JSON.stringify({ t: 'something-else' })), null);
});

test('oversized values and batches are refused', () => {
  const big = 'x'.repeat(LIMITS.maxValueBytes + 10);
  const m = parseClientMsg(JSON.stringify({ t: 'ops', ops: [op({ value: big })] }));
  assert.ok(m && m.t === 'ops' && m.ops.length === 0 && m.invalid.length === 1);
  const many = Array.from({ length: LIMITS.maxOpsPerMessage + 1 }, () => op());
  assert.equal(parseClientMsg(JSON.stringify({ t: 'ops', ops: many })), null);
});

test('paths must use a known namespace and safe segments', () => {
  assert.ok(isValidPath('w/rev/title'));
  assert.ok(isValidPath('user/ava/rescued/0mid1x2ab.00000.laptop-ab12'));
  assert.ok(!isValidPath('evil/x'));
  assert.ok(!isValidPath('w/../acl'.replace('..', '<script>')));
  assert.ok(!isValidPath('w//title'));
  assert.ok(!isValidPath('w'));
});

test('cross-site WebSocket hijacking guard', () => {
  const req = (origin?: string) =>
    ({ headers: { host: 'app.example.com', ...(origin ? { origin } : {}) } }) as unknown as IncomingMessage;
  assert.ok(isAllowedOrigin(req()), 'non-browser clients have no Origin');
  assert.ok(isAllowedOrigin(req('https://app.example.com')));
  assert.ok(!isAllowedOrigin(req('https://evil.example.net')));
  assert.ok(!isAllowedOrigin(req('not a url')));
});

test('one bad op never blocks the rest of a batch, and is echoed back safely for rejection', () => {
  const m = parseClientMsg(JSON.stringify({ t: 'ops', ops: [op(), op({ id: 'x2', path: '<script>' }), op({ id: 'x3' })] }));
  assert.ok(m && m.t === 'ops');
  assert.equal(m.ops.length, 2);
  assert.equal(m.invalid.length, 1);
  assert.equal(m.invalid[0].id, 'x2');
  assert.equal(m.invalid[0].value, null, 'the invalid payload is not echoed');
});

test('rate limiter allows a burst, then refuses within the window', () => {
  const allow = rateLimiter(3, 60_000);
  assert.deepEqual([allow(), allow(), allow(), allow()], [true, true, true, false]);
});
