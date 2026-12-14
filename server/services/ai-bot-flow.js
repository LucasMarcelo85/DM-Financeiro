import { AppError } from '../utils/helpers.js';

const MAX_STEPS = 20;
const MAX_CHOICES_PER_STEP = 10;

export function normalizeBotFlowText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/n[º°]/gi, 'no')
    .toLocaleLowerCase('pt-BR')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanBotFlow(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_STEPS) {
    throw new AppError(400, `O fluxo do bot precisa ter de 1 a ${MAX_STEPS} etapas.`);
  }
  const ids = new Set();
  const steps = value.map((raw, index) => {
    const step = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const id = String(step.id || '').trim();
    const name = String(step.name || '').trim().slice(0, 60);
    const message = String(step.message || '').trim();
    if (!/^[\w-]{1,60}$/.test(id) || ids.has(id)) {
      throw new AppError(400, `Identificador inválido ou repetido na etapa ${index + 1} do bot.`);
    }
    ids.add(id);
    if (!name || !message || message.length > 1500) {
      throw new AppError(400, `Preencha o nome e a mensagem da etapa ${index + 1} (até 1.500 caracteres).`);
    }
    if (!Array.isArray(step.choices) || step.choices.length > MAX_CHOICES_PER_STEP) {
      throw new AppError(400, `Cada etapa pode ter até ${MAX_CHOICES_PER_STEP} opções.`);
    }
    const choices = step.choices.map((rawChoice) => {
      const choice = rawChoice && typeof rawChoice === 'object' && !Array.isArray(rawChoice) ? rawChoice : {};
      const keywords = String(choice.keywords || '').trim().slice(0, 300);
      const nextStepId = String(choice.nextStepId || '').trim();
      const response = String(choice.response || '').trim();
      if (!keywords || keywords.split(',').some((item) => !item.trim())) {
        throw new AppError(400, `Informe as palavras ou números que identificam cada opção da etapa "${name}".`);
      }
      if (nextStepId && response) {
        throw new AppError(400, `A opção "${keywords}" deve levar a uma etapa ou ter uma resposta final, não as duas.`);
      }
      if (!nextStepId && (!response || response.length > 1500)) {
        throw new AppError(400, `Informe uma resposta final de até 1.500 caracteres para a opção "${keywords}".`);
      }
      return { keywords, nextStepId, response };
    });
    return { id, name, message, choices };
  });
  for (const step of steps) {
    for (const choice of step.choices) {
      if (choice.nextStepId && !ids.has(choice.nextStepId)) {
        throw new AppError(400, `A opção "${choice.keywords}" aponta para uma etapa inexistente.`);
      }
    }
  }
  return steps;
}

export function matchBotFlowChoice(step, input) {
  const message = normalizeBotFlowText(input);
  if (!message) return null;
  return step?.choices?.find((choice) => choice.keywords.split(',')
    .some((keyword) => normalizeBotFlowText(keyword) === message)) || null;
}
