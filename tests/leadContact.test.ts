import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canContact, indianMobile, telLink, whatsappLink, whatsappMessage } from '../lib/leadContact';

test('mobile numbers typed the usual ways all become 91 plus ten digits', () => {
  for (const n of ['9876543210', '+91 98765 43210', '098765-43210', '91-9876543210', '(+91) 9876543210']) assert.equal(indianMobile(n), '919876543210', n);
});

test('numbers that are not Indian mobiles give no link, so nobody dials a wrong number', () => {
  for (const n of ['', '12345', '5876543210', '98765432', '98765432101', '+1 415 555 0100', 'abc']) assert.equal(indianMobile(n), null, n);
  assert.equal(telLink('12345'), null);
  assert.equal(whatsappLink('12345', 'hi'), null);
});

test('links carry the number, and the message is encoded and kept to a sensible length', () => {
  assert.equal(telLink('9876543210'), 'tel:+919876543210');
  const wa = whatsappLink('9876543210', 'Hi Rahul & team, 5% off?')!;
  assert.ok(wa.startsWith('https://wa.me/919876543210?text='));
  assert.equal(decodeURIComponent(wa.split('?text=')[1]), 'Hi Rahul & team, 5% off?');
  assert.ok(decodeURIComponent(whatsappLink('9876543210', 'x'.repeat(2000))!.split('?text=')[1]).length <= 600);
});

test('a lead that recorded its consent may be contacted only that way; one with no record is not blocked', () => {
  assert.equal(canContact([], 'whatsapp'), true);
  assert.equal(canContact(['call', 'whatsapp', 'sms', 'email'], 'whatsapp'), true);
  assert.equal(canContact(['call'], 'whatsapp'), false, 'a call back agreed in chat is a call and nothing else');
  assert.equal(canContact(['call'], 'call'), true);
  assert.equal(canContact(['email'], 'call'), false);
});

const lead = { fullName: 'Rahul Kumar', targetExam: 'SSC CGL', source: 'AI_ASSISTANT', offerCode: null, offerPercent: null };

test('the first WhatsApp message says where the lead came from, and only mentions an offer they actually took', () => {
  const chat = whatsappMessage(lead, 'Meera');
  assert.match(chat, /^Hi Rahul, this is Meera from Gyanm Academy\./);
  assert.match(chat, /chatting with our assistant on the website for SSC CGL/);
  assert.match(chat, /When is a good time to call you\?$/);
  assert.doesNotMatch(chat, /discount|code/, 'no offer taken, no talk of one');

  const withOffer = whatsappMessage({ ...lead, offerCode: 'SAVE-ABC234', offerPercent: 5 }, null);
  const NOW = new Date('2027-01-10T10:00:00Z');
  const timed = whatsappMessage({ ...lead, offerCode: 'SAVE-ABC234', offerPercent: 5, offerExpiresAt: '2027-01-12T13:00:00Z' }, 'Meera', NOW);
  assert.match(timed, /SAVE-ABC234 \(valid until 12 Jan, 6:30 pm\); I will apply it/);
  const lapsed = whatsappMessage({ ...lead, offerCode: 'SAVE-ABC234', offerPercent: 5, offerExpiresAt: '2027-01-09T13:00:00Z' }, 'Meera', NOW);
  assert.doesNotMatch(lapsed, /SAVE-ABC234/, 'a code past its deadline is not offered again');
  assert.match(withOffer, /this is a counsellor from Gyanm Academy/);
  assert.match(withOffer, /5% special discount code is SAVE-ABC234; I will apply it when you enrol\./);

  const form = whatsappMessage({ ...lead, source: 'HERO_QUERY', targetExam: null }, 'Meera');
  assert.match(form, /Thank you for your enquiry\./);
  assert.doesNotMatch(form, /assistant/);
  assert.match(whatsappMessage({ ...lead, fullName: '1234' }, 'Meera'), /^Hi there,/, 'a name that is not usable is not used');
});
