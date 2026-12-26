import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, daysBetween, localDay, mondayOf, officeMs, setOfficeTimeZone } from './officeTime';

test('officeMs reads a date-only value as midnight in the office time zone and keeps a timestamp as named', () => {
  assert.equal(officeMs('2026-10-16'), Date.parse('2026-10-15T17:00:00Z'));
  assert.equal(officeMs('2028-02-29'), Date.parse('2028-02-28T17:00:00Z'));
  assert.equal(officeMs('2026-10-16T00:00:00Z'), Date.parse('2026-10-16T00:00:00Z'));
});

test('officeMs gives NaN, never an error, for a date-only value that is not a calendar date', () => {
  // Date.parse refuses 2026-13-01 (and Intl then threw on the NaN) but rolls 2026-02-30 over to March 2.
  for (const value of ['2026-13-01', '2026-10-32', '2026-10-00', '2026-02-30', '2026-04-31']) {
    assert.ok(Number.isNaN(officeMs(value)), value);
  }
});

test('daysBetween counts office calendar days, not 24-hour spans', () => {
  // 2026-12-24T18:32Z is 01:32 on 25 Dec in Bangkok; 2026-12-26T05:00Z is noon on 26 Dec.
  assert.equal(daysBetween(Date.parse('2026-12-24T18:32:00Z'), Date.parse('2026-12-26T05:00:00Z')), 1);
  assert.equal(daysBetween(Date.parse('2026-12-25T17:30:00Z'), Date.parse('2026-12-26T05:00:00Z')), 0);
});
test('mondayOf and addDays', () => {
  assert.equal(mondayOf('2026-12-26'), '2026-12-21');   // Saturday
  assert.equal(mondayOf('2026-12-21'), '2026-12-21');   // Monday
  assert.equal(mondayOf('2026-12-27'), '2026-12-21');   // Sunday
  assert.equal(addDays('2026-12-21', -77), '2026-10-05');
});
test('setOfficeTimeZone: env first, then the given zone, then the default; an unknown zone is skipped', (t) => {
  t.after(() => { delete process.env.OFFICE_TZ; setOfficeTimeZone(null); });
  delete process.env.OFFICE_TZ;
  assert.equal(setOfficeTimeZone('Asia/Tokyo'), 'Asia/Tokyo');
  assert.equal(localDay(Date.parse('2026-12-25T15:30:00Z')), '2026-12-26');
  assert.equal(setOfficeTimeZone('Mars/Olympus'), 'Asia/Bangkok');
  process.env.OFFICE_TZ = 'UTC';
  assert.equal(setOfficeTimeZone('Asia/Tokyo'), 'UTC');
});
