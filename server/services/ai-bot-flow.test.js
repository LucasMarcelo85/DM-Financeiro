import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanBotFlow, matchBotFlowChoice, normalizeBotFlowText } from './ai-bot-flow.js';

const flow = [
  {
    id: 'inicio', name: 'Menu inicial', message: 'Escolha 1 para produtos.',
    choices: [{ keywords: '1, produtos', nextStepId: 'catalogo', response: '' }],
  },
  { id: 'catalogo', name: 'Catálogo', message: 'Veja nosso catálogo.', choices: [] },
];

test('normalizes accents and punctuation for typed bot menu options', () => {
  assert.equal(normalizeBotFlowText('  Opção Nº 1! '), 'opcao no 1');
  assert.equal(matchBotFlowChoice(flow[0], 'PRODUTOS!'), flow[0].choices[0]);
});

test('cleans valid bot flow steps and rejects destinations that do not exist', () => {
  assert.deepEqual(cleanBotFlow(flow), flow);
  assert.throws(() => cleanBotFlow([{
    ...flow[0], choices: [{ keywords: '1', nextStepId: 'ausente', response: '' }],
  }]), /etapa inexistente/);
});

test('requires a final response when a menu choice has no next step', () => {
  assert.throws(() => cleanBotFlow([{
    id: 'inicio', name: 'Início', message: 'Escolha.', choices: [{ keywords: '1', response: '' }],
  }]), /resposta final/);
});
