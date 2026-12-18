// The 07:30 alarm clock for the outreach emails.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isDue, helsinkiNow, _reset } = require('../server/outreach-trigger');

test('outreach alarm: weekdays 07:30-09:00 Finnish time, once a day', () => {
  _reset();
  assert.equal(isDue({ day: '2026-11-25', weekday: 'Wed', time: '07:29' }), false);
  assert.equal(isDue({ day: '2026-11-25', weekday: 'Wed', time: '07:30' }), true);
  assert.equal(isDue({ day: '2026-11-25', weekday: 'Wed', time: '09:00' }), false, 'too late: the backup timer handles it');
  assert.equal(isDue({ day: '2026-11-28', weekday: 'Sat', time: '07:30' }), false);
  // Winter (UTC+2) and summer (UTC+3) time.
  assert.deepEqual(helsinkiNow(new Date('2026-11-25T05:30:00Z')), { day: '2026-11-25', weekday: 'Wed', time: '07:30' });
  assert.deepEqual(helsinkiNow(new Date('2027-06-02T04:30:00Z')), { day: '2027-06-02', weekday: 'Wed', time: '07:30' });
});

test('inbox check alarm: every day at 17:00-19:00 Finnish time, also on weekends, once a day', () => {
  const { isInboxDue, _reset } = require('../server/outreach-trigger');
  _reset();
  assert.equal(isInboxDue({ day: '2026-11-28', weekday: 'Sat', time: '16:59' }), false);
  assert.equal(isInboxDue({ day: '2026-11-28', weekday: 'Sat', time: '17:00' }), true, 'Saturday too');
  assert.equal(isInboxDue({ day: '2026-11-29', weekday: 'Sun', time: '18:30' }), true, 'Sunday too');
  assert.equal(isInboxDue({ day: '2026-11-29', weekday: 'Sun', time: '19:00' }), false);
});
