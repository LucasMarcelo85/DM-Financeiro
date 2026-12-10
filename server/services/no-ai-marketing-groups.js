function participantPhoneCandidate(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;

  let number = raw;
  if (raw.includes('@')) {
    const match = raw.match(/^(\+?[\d\s().-]+)(?::\d+)?@s\.whatsapp\.net$/i);
    if (!match) return null;
    number = match[1];
  } else if (!/^\+?[\d\s().-]+$/.test(raw)) {
    return null;
  }

  const digits = number.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

export function extractGroupParticipantPhone(participant) {
  for (const value of [
    participant?.phoneNumber,
    participant?.phone,
    participant?.remoteJid,
    participant?.wa_id,
    participant?.id,
    participant?.jid,
    participant?.participant,
  ]) {
    const phone = participantPhoneCandidate(value);
    if (phone) return phone;
  }
  return null;
}

export function extractWhatsAppContactName(contact) {
  for (const value of [
    contact?.pushName,
    contact?.name,
    contact?.notify,
    contact?.verifiedName,
    contact?.displayName,
    contact?.profile?.name,
    contact?.profileName,
  ]) {
    const name = String(value || '').trim();
    if (name) return name.slice(0, 120);
  }
  return '';
}
