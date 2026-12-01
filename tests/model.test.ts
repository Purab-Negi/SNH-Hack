import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatter, readWidget, seriesFor } from '../src/model/dash.ts';

test('number formatting per unit', () => {
  assert.equal(formatter('usd')(61182.38), '$61.2k');
  assert.equal(formatter('usd')(1713.52), '$1,713.52');
  assert.equal(formatter('rate')(92.3123), '92.31');
  assert.equal(formatter('rate')(1.08234), '1.0823');
  assert.equal(formatter('celsius')(33.21), '33.2°C');
  assert.equal(formatter('count')(43_324_830), '43.32M');
  assert.equal(formatter('count')(14_638), '14.6k');
});

const state = (m: Record<string, unknown>) => (p: string) => m[p];

test('a widget bound to a live source shows its real series', () => {
  const get = state({
    'w/a/exists': true,
    'w/a/kind': 'line',
    'w/a/source': 'btc',
    'doc/sources/btc': { id: 'btc', kind: 'crypto', label: 'Bitcoin price', params: {}, interval: '1h', at: 1 },
    'data/btc': {
      points: [
        { t: '2026-11-30', v: 60000 },
        { t: '2026-12-01', v: 61182 },
      ],
      unit: 'usd',
      label: 'Bitcoin',
      origin: 'CoinGecko',
      fetchedAt: 5,
    },
  });
  const s = seriesFor(get, readWidget(get, 'a'));
  assert.equal(s.real, true);
  assert.deepEqual(s.values, [60000, 61182]);
  assert.equal(s.origin, 'CoinGecko');
});

test('a source that has not delivered yet is "loading"; a missing one falls back to labelled sample data', () => {
  const loading = state({
    'w/a/source': 'x',
    'doc/sources/x': { id: 'x', kind: 'npm', label: 'X', params: {}, interval: '1d', at: 1 },
  });
  assert.equal(seriesFor(loading, readWidget(loading, 'a')).loading, true);
  const sample = state({ 'w/a/metric': 'orders' });
  const s = seriesFor(sample, readWidget(sample, 'a'));
  assert.equal(s.real, false);
  assert.equal(s.values.length, 12);
});
