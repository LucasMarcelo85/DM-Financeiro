export function buildNoAiMarketingBatches(phones, campaignName, limit) {
  const batches = [];
  for (let offset = 0; offset < phones.length; offset += limit) {
    const suffix = phones.length > limit ? ` (${batches.length + 1})` : '';
    batches.push({
      name: `${campaignName.slice(0, 80 - suffix.length)}${suffix}`,
      phones: phones.slice(offset, offset + limit),
    });
  }
  return batches;
}

export function isMissingWhatsAppRecipientError(error) {
  const message = String(error?.message || error || '');
  return /\b(?:number|phone(?: number)?|recipient|jid)\b.{0,80}\b(?:not found|not registered|does not exist|does not exists|not a whatsapp(?: user)?)\b/i.test(message)
    || /\bnot a whatsapp(?: user)?\b/i.test(message);
}
