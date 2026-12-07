import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterAppointmentSlotsByBusinessHours, formatAppointmentTime, generateAppointmentSlots, normalizeAppointmentConfig,
} from './ai-calendar.js';

test('normalizes availability settings and creates slots in Sao Paulo time', () => {
  const config = normalizeAppointmentConfig({
    days: [1, 1, 6], start: '09:00', end: '10:00', slotMinutes: 30, horizonDays: 30,
  });
  const slots = generateAppointmentSlots(config, '2026-11-30', 1, new Date('2026-11-29T15:00:00.000Z'));

  assert.deepEqual(config.days, [1, 6]);
  assert.equal(slots.length, 2);
  assert.equal(slots[0].startAt.toISOString(), '2026-11-30T12:00:00.000Z');
  assert.match(formatAppointmentTime(slots[0].startAt), /09:00/);
});

test('does not offer elapsed slots or dates outside configured weekdays', () => {
  const config = normalizeAppointmentConfig({ days: [1], start: '09:00', end: '10:00', slotMinutes: 30 });
  const slots = generateAppointmentSlots(config, '2026-11-30', 2, new Date('2026-11-30T12:00:00.000Z'));

  assert.equal(slots.length, 1);
  assert.equal(slots[0].startAt.toISOString(), '2026-11-30T12:30:00.000Z');
});

test('rejects invalid availability and booking durations', () => {
  assert.throws(() => normalizeAppointmentConfig({ days: [], start: '09:00', end: '17:00', slotMinutes: 30 }));
  assert.throws(() => normalizeAppointmentConfig({ days: [1], start: '17:00', end: '09:00', slotMinutes: 30 }));
  assert.throws(() => normalizeAppointmentConfig({ days: [1], start: '09:00', end: '09:10', slotMinutes: 30 }));
});

test('limits service appointments to business opening days and hours', () => {
  const config = normalizeAppointmentConfig({
    days: [1], start: '09:00', end: '12:00', slotMinutes: 30, horizonDays: 30,
  });
  const slots = generateAppointmentSlots(config, '2026-11-30', 1, new Date('2026-11-29T15:00:00.000Z'));
  const available = filterAppointmentSlotsByBusinessHours(slots, {
    enabled: true, days: [1], start: '10:00', end: '11:00',
  });

  assert.equal(available.length, 2);
  assert.equal(formatAppointmentTime(available[0].startAt).includes('10:00'), true);
  assert.deepEqual(filterAppointmentSlotsByBusinessHours(slots, {
    enabled: true, days: [2], start: '10:00', end: '11:00',
  }), []);
});
