import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvPoints, detectDelimiter, guessColumns, parseCsv, toDay, toNumber } from '../src/model/csv.ts';

test('parseCsv handles quotes, escaped quotes, CRLF and blank lines', () => {
  const rows = parseCsv('date,note,amount\r\n2026-11-01,"Hello, world",10\r\n\r\n2026-11-02,"She said ""hi""",20\n');
  assert.deepEqual(rows, [
    ['date', 'note', 'amount'],
    ['2026-11-01', 'Hello, world', '10'],
    ['2026-11-02', 'She said "hi"', '20'],
  ]);
});

test('detectDelimiter picks semicolons and tabs too', () => {
  assert.equal(detectDelimiter('a;b;c\n1;2;3'), ';');
  assert.equal(detectDelimiter('a\tb\tc'), '\t');
  assert.equal(detectDelimiter('a,b'), ',');
});

test('toNumber strips currency and separators, and blanks are NaN (not 0)', () => {
  assert.equal(toNumber('$1,234.50'), 1234.5);
  assert.equal(toNumber('-3.2%'), -3.2);
  assert.ok(Number.isNaN(toNumber('')));
  assert.ok(Number.isNaN(toNumber('n/a')));
});

test('toDay keeps ISO dates literal and never shifts a day across timezones', () => {
  assert.equal(toDay('2026-11-01'), '2026-11-01');
  assert.equal(toDay('2026-11-01T23:30:00+05:30'), '2026-11-01');
  // a non-ISO date is read as a local calendar date, whatever the machine's timezone
  assert.equal(toDay('11/01/2026'), '2026-11-01');
  assert.equal(toDay('not a date'), null);
});

test('csvPoints combines rows per day (sum, avg, last), skips blanks, sorts by date', () => {
  const csv = {
    header: ['day', 'amount'],
    rows: [
      ['2026-11-02', '5'],
      ['2026-11-01', '10'],
      ['2026-11-01', '30'],
      ['2026-11-03', ''],
    ],
  };
  assert.deepEqual(csvPoints(csv, 'day', 'amount', 'sum'), [
    { t: '2026-11-01', v: 40 },
    { t: '2026-11-02', v: 5 },
  ]);
  assert.equal(csvPoints(csv, 'day', 'amount', 'avg')[0].v, 20);
  assert.equal(csvPoints(csv, 'day', 'amount', 'last')[0].v, 30);
  assert.deepEqual(csvPoints(csv, 'missing', 'amount'), []);
});

test('guessColumns finds the date and value columns', () => {
  const csv = {
    header: ['region', 'order_date', 'amount'],
    rows: [
      ['IN', '2026-11-01', '1,200'],
      ['EU', '2026-11-02', '900'],
    ],
  };
  assert.deepEqual(guessColumns(csv), { dateCol: 'order_date', valueCol: 'amount' });
});
