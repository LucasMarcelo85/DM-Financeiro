import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldUseDefaultPosStockFlow } from './inventory.js';

test('PDV app users without stock access use the default flow', () => {
  assert.equal(shouldUseDefaultPosStockFlow({ stockFlowIds: [2] }, false), true);
});

test('PDV app users with stock access and no assigned flows use the default flow', () => {
  assert.equal(shouldUseDefaultPosStockFlow({ stockFlowIds: [] }, true), true);
});

test('PDV app users with assigned stock flows keep their flow restrictions', () => {
  assert.equal(shouldUseDefaultPosStockFlow({ stockFlowIds: [2] }, true), false);
});

test('primary users keep access to their selected stock flow', () => {
  assert.equal(shouldUseDefaultPosStockFlow(null, true), false);
});
