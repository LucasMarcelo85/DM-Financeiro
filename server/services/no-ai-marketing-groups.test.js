import test from 'node:test';
import assert from 'node:assert/strict';
import { extractGroupParticipantPhone, extractWhatsAppContactName } from './no-ai-marketing-groups.js';

test('prefers the WhatsApp phone number over a linked-device identifier', () => {
  assert.equal(extractGroupParticipantPhone({
    id: '874563210987654@lid',
    phoneNumber: '5511998765432@s.whatsapp.net',
  }), '5511998765432');
});

test('does not treat linked-device or group JIDs as phone numbers', () => {
  assert.equal(extractGroupParticipantPhone({ id: '874563210987654@lid' }), null);
  assert.equal(extractGroupParticipantPhone({ id: '120363012345678901@g.us' }), null);
});

test('accepts standard WhatsApp JIDs and device-qualified JIDs', () => {
  assert.equal(extractGroupParticipantPhone({ id: '5511998765432@s.whatsapp.net' }), '5511998765432');
  assert.equal(extractGroupParticipantPhone({ jid: '5511998765432:4@s.whatsapp.net' }), '5511998765432');
});

test('accepts phone numbers with common formatting', () => {
  assert.equal(extractGroupParticipantPhone({ phoneNumber: '+55 (11) 99876-5432' }), '5511998765432');
});

test('extracts phone and display name from WhatsApp contact records', () => {
  assert.equal(extractGroupParticipantPhone({ remoteJid: '5511998765432@s.whatsapp.net' }), '5511998765432');
  assert.equal(extractWhatsAppContactName({ pushName: '  Ana Silva  ' }), 'Ana Silva');
  assert.equal(extractWhatsAppContactName({ profile: { name: 'Ana Silva' } }), 'Ana Silva');
  assert.equal(extractWhatsAppContactName({ id: '5511998765432@s.whatsapp.net' }), '');
});
