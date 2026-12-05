import assert from 'node:assert/strict';
import test from 'node:test';
import { sortCalendarDues } from './schedule.js';

test('calendar dues show pending, paid, then paused while preserving each group order', () => {
  const pending = { id: 'pending', status: 'ativa', payments: [] };
  const paid = { id: 'paid', status: 'ativa', payments: [{ dueDate: '2026-12-10' }] };
  const paused = { id: 'paused', status: 'pausada', payments: [] };

  assert.deepEqual(sortCalendarDues([paused, paid, pending], '2026-12-10'), [pending, paid, paused]);
});

test('payment on another due date does not move a recurring charge into paid', () => {
  const nextDue = { id: 'next', status: 'ativa', payments: [{ dueDate: '2026-11-10' }] };
  const currentDue = { id: 'current', status: 'ativa', payments: [{ dueDate: '2026-12-10' }] };

  assert.deepEqual(sortCalendarDues([currentDue, nextDue], '2026-12-10'), [nextDue, currentDue]);
});
