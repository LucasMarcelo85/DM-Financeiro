import assert from 'node:assert/strict';
import test from 'node:test';
import { createMarketingObservances, marketingDateKey } from './marketing-calendar.js';

test('calendar includes fixed national dates and combines overlapping observances', () => {
  const dates = createMarketingObservances(2026);

  assert.equal(dates.get('2026-09-07')[0].name, 'Independência do Brasil');
  assert.deepEqual(dates.get('2026-10-12').map(({ name }) => name), ['Nossa Senhora Aparecida', 'Dia das Crianças']);
});

test('calendar calculates movable dates for Easter and commercial occasions', () => {
  const dates = createMarketingObservances(2026);

  assert.equal(dates.get('2026-02-17')[0].name, 'Carnaval');
  assert.equal(dates.get('2026-04-03')[0].name, 'Sexta-feira Santa');
  assert.equal(dates.get('2026-04-05')[0].name, 'Páscoa');
  assert.equal(dates.get('2026-05-10')[0].name, 'Dia das Mães');
  assert.equal(dates.get('2026-11-27')[0].name, 'Black Friday');
  assert.equal(dates.get('2026-11-30')[0].name, 'Cyber Monday');
});

test('calendar date keys use local calendar dates with zero-padded month and day', () => {
  assert.equal(marketingDateKey(new Date(2026, 0, 5)), '2026-01-05');
});
