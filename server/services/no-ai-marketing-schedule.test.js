import test from 'node:test';
import assert from 'node:assert/strict';
import { dateAtLocalTime } from './ai-calendar.js';
import { nextNoAiMarketingRunAt } from './no-ai-marketing-schedule.js';

test('campaign schedule advances to the next selected weekday window', () => {
  const campaign = { scheduleDays: '1,3', scheduleStart: '09:00', scheduleEnd: '17:00' };
  assert.equal(nextNoAiMarketingRunAt(campaign, dateAtLocalTime('2026-01-05', '08:30')).toISOString(), dateAtLocalTime('2026-01-05', '09:00').toISOString());
  assert.equal(nextNoAiMarketingRunAt(campaign, dateAtLocalTime('2026-01-05', '18:00')).toISOString(), dateAtLocalTime('2026-01-07', '09:00').toISOString());
});

test('campaign schedule keeps sends inside an overnight window', () => {
  const campaign = { scheduleDays: '1', scheduleStart: '22:00', scheduleEnd: '02:00' };
  assert.equal(nextNoAiMarketingRunAt(campaign, dateAtLocalTime('2026-01-06', '01:00')).toISOString(), dateAtLocalTime('2026-01-06', '01:00').toISOString());
  assert.equal(nextNoAiMarketingRunAt(campaign, dateAtLocalTime('2026-01-06', '03:00')).toISOString(), dateAtLocalTime('2026-01-12', '22:00').toISOString());
});

test('campaign schedule rejects invalid persisted values', () => {
  assert.throws(() => nextNoAiMarketingRunAt({ scheduleDays: '1', scheduleStart: '09:00', scheduleEnd: '09:00' }, new Date()), /horário da campanha inválido/i);
});
