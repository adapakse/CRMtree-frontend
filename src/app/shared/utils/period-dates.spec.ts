import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getPresetDates, toLocalMonth } from './period-dates.ts';

test('periods start on the local calendar day, also just after midnight', context => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 22, 0, 30) });
  assert.deepEqual(getPresetDates('cq'), { from: '2026-10-01', to: '2026-12-22', periodEnd: '2026-12-31' });
  assert.deepEqual(getPresetDates('cm'), { from: '2026-12-01', to: '2026-12-22', periodEnd: '2026-12-31' });
  assert.deepEqual(getPresetDates('3m'), { from: '2026-09-22', to: '2026-12-22', periodEnd: '2026-12-22' });
  assert.deepEqual(getPresetDates('6m'), { from: '2026-06-22', to: '2026-12-22', periodEnd: '2026-12-22' });
});

test('the first day of a month belongs to that month', () => {
  assert.equal(toLocalMonth(new Date(2026, 10, 1)), '2026-11');
});
