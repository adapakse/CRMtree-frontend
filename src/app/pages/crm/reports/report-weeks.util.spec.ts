import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillWeeks } from './report-weeks.util.ts';

const day = (date: Date) => `${date.getMonth() + 1}/${date.getDate()}`;
const rows = (weeks: ReturnType<typeof fillWeeks>) => weeks.map(week => `${day(week.from)}-${day(week.to)}:${week.count}`);
const TODAY = new Date(2026, 9, 21, 12);

test('adds weeks without leads and cuts the edges to the period', () => {
  const weeks = [{ week_start: '2026-09-28', count: 2 }, { week_start: '2026-10-12', count: 1 }];
  assert.deepEqual(rows(fillWeeks(weeks, '2026-10-01', '2026-10-20', TODAY)), ['10/1-10/4:2', '10/5-10/11:0', '10/12-10/18:1', '10/19-10/20:0']);
});

test('stops at the current week when the period ends later', () => {
  assert.deepEqual(rows(fillWeeks([{ week_start: '2026-10-12', count: 1 }], '2026-10-12', '2026-12-31', TODAY)), ['10/12-10/18:1', '10/19-10/25:0']);
});

test('starts at the first lead without a start date and keeps an empty period empty', () => {
  assert.deepEqual(rows(fillWeeks([{ week_start: '2026-10-19', count: 3 }], '', '', TODAY)), ['10/19-10/25:3']);
  assert.deepEqual(fillWeeks([], '2026-10-01', '2026-10-20', TODAY), []);
});
