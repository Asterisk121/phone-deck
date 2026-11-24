import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { upcomingEvents, zonedToUtc } from '../src/ics.ts';

const wrap = (...events: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.map((e) => `BEGIN:VEVENT\r\n${e}\r\nEND:VEVENT`), 'END:VCALENDAR'].join('\r\n');

// Sunday 15 November 2026, 12:00 UTC
const NOW = Date.UTC(2026, 10, 15, 12, 0, 0);
const iso = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(Date.UTC(y, mo - 1, d, h, mi)).toISOString();

describe('ics', () => {
  it('lists upcoming timed events and skips past and far-future ones', () => {
    const text = wrap(
      'SUMMARY:Standup\r\nDTSTART:20261116T090000Z\r\nDTEND:20261116T093000Z',
      'SUMMARY:Yesterday\r\nDTSTART:20261114T090000Z\r\nDTEND:20261114T100000Z',
      'SUMMARY:Next month\r\nDTSTART:20261215T090000Z\r\nDTEND:20261215T100000Z',
      'SUMMARY:Right now\r\nDTSTART:20261115T110000Z\r\nDTEND:20261115T130000Z',
    );
    const ev = upcomingEvents(text, NOW, 7, 10);
    assert.deepEqual(ev.map((e) => e.title), ['Right now', 'Standup']); // a running event still counts
    assert.equal(ev[1]!.start, iso(2026, 11, 16, 9));
    assert.equal(ev[1]!.end, iso(2026, 11, 16, 9, 30));
    assert.equal(ev[1]!.allDay, false);
  });

  it('converts time zones correctly, including daylight saving', () => {
    assert.equal(zonedToUtc(2026, 10, 20, 9, 0, 0, 'Europe/Istanbul'), Date.UTC(2026, 10, 20, 6, 0, 0)); // UTC+3
    assert.equal(zonedToUtc(2026, 10, 20, 9, 0, 0, 'America/New_York'), Date.UTC(2026, 10, 20, 14, 0, 0)); // EST
    assert.equal(zonedToUtc(2026, 6, 1, 9, 0, 0, 'America/New_York'), Date.UTC(2026, 6, 1, 13, 0, 0)); // EDT
    const text = wrap('SUMMARY:Call\r\nDTSTART;TZID=Europe/Istanbul:20261116T090000\r\nDTEND;TZID=Europe/Istanbul:20261116T100000');
    assert.equal(upcomingEvents(text, NOW)[0]!.start, iso(2026, 11, 16, 6));
  });

  it('handles all-day events and event durations', () => {
    const text = wrap(
      'SUMMARY:Holiday\r\nDTSTART;VALUE=DATE:20261118\r\nDTEND;VALUE=DATE:20261119',
      'SUMMARY:Workshop\r\nDTSTART:20261117T080000Z\r\nDURATION:PT2H',
    );
    const ev = upcomingEvents(text, NOW);
    assert.equal(ev[0]!.title, 'Workshop');
    assert.equal(ev[0]!.end, iso(2026, 11, 17, 10));
    const holiday = ev[1]!;
    assert.equal(holiday.allDay, true);
    assert.equal(new Date(holiday.start).getDate(), 18); // local date, whatever this machine's zone
  });

  it('expands weekly recurrence with BYDAY, and honours EXDATE', () => {
    const rule = 'SUMMARY:Gym\r\nDTSTART:20261102T100000Z\r\nDTEND:20261102T110000Z\r\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE';
    const week = upcomingEvents(wrap(rule), NOW, 7, 10);
    assert.deepEqual(week.map((e) => e.start), [iso(2026, 11, 16, 10), iso(2026, 11, 18, 10)]);
    const skipped = upcomingEvents(wrap(rule + '\r\nEXDATE:20261116T100000Z'), NOW, 14, 10);
    assert.deepEqual(skipped.map((e) => e.start), [iso(2026, 11, 18, 10), iso(2026, 11, 23, 10), iso(2026, 11, 25, 10)]);
  });

  it('respects COUNT, UNTIL and INTERVAL', () => {
    const count = 'SUMMARY:Course\r\nDTSTART:20261114T100000Z\r\nDTEND:20261114T110000Z\r\nRRULE:FREQ=DAILY;COUNT=4';
    assert.deepEqual(upcomingEvents(wrap(count), NOW, 7, 10).map((e) => e.start), [iso(2026, 11, 16, 10), iso(2026, 11, 17, 10)]);
    const until = 'SUMMARY:Short\r\nDTSTART:20261110T100000Z\r\nDTEND:20261110T110000Z\r\nRRULE:FREQ=DAILY;UNTIL=20261116T235959Z';
    assert.deepEqual(upcomingEvents(wrap(until), NOW, 7, 10).map((e) => e.start), [iso(2026, 11, 16, 10)]);
    const every2 = 'SUMMARY:Alt\r\nDTSTART:20261113T100000Z\r\nDTEND:20261113T110000Z\r\nRRULE:FREQ=DAILY;INTERVAL=2';
    assert.deepEqual(upcomingEvents(wrap(every2), NOW, 5, 10).map((e) => e.start), [iso(2026, 11, 17, 10), iso(2026, 11, 19, 10)]);
  });

  it('expands monthly and yearly events', () => {
    const monthly = 'SUMMARY:Rent\r\nDTSTART:20261020T080000Z\r\nDTEND:20261020T090000Z\r\nRRULE:FREQ=MONTHLY';
    assert.deepEqual(upcomingEvents(wrap(monthly), NOW, 3, 5).map((e) => e.start), []); // the 20th is 5 days away
    assert.deepEqual(upcomingEvents(wrap(monthly), NOW, 7, 5).map((e) => e.start), [iso(2026, 11, 20, 8)]);
    const birthday = 'SUMMARY:Birthday\r\nDTSTART;VALUE=DATE:20200118\r\nRRULE:FREQ=YEARLY';
    assert.equal(upcomingEvents(wrap(birthday), Date.UTC(2026, 0, 10), 14, 5).length, 1);
  });

  it('skips cancelled events and edited single instances, and sorts by start', () => {
    const text = wrap(
      'SUMMARY:Late\r\nDTSTART:20261117T150000Z\r\nDTEND:20261117T160000Z',
      'SUMMARY:Cancelled\r\nDTSTART:20261116T100000Z\r\nDTEND:20261116T110000Z\r\nSTATUS:CANCELLED',
      'SUMMARY:Edited\r\nDTSTART:20261116T100000Z\r\nDTEND:20261116T110000Z\r\nRECURRENCE-ID:20261116T100000Z',
      'SUMMARY:Early\r\nDTSTART:20261116T070000Z\r\nDTEND:20261116T080000Z',
    );
    assert.deepEqual(upcomingEvents(text, NOW).map((e) => e.title), ['Early', 'Late']);
  });

  it('keeps only title and times: locations, notes, attendees and links never leave the parser', () => {
    const text = wrap([
      'SUMMARY:Board meeting', 'DTSTART:20261116T090000Z', 'DTEND:20261116T100000Z',
      'LOCATION:Secret HQ, room 4', 'DESCRIPTION:Dial in at https://meet.example/s3cr3t pin 1234',
      'ATTENDEE;CN=Alice:mailto:alice@example.com', 'URL:https://example.com/private',
    ].join('\r\n'));
    const ev = upcomingEvents(text, NOW);
    assert.deepEqual(Object.keys(ev[0]!).sort(), ['allDay', 'end', 'start', 'title']);
    const json = JSON.stringify(ev);
    for (const secret of ['Secret HQ', 's3cr3t', '1234', 'alice', 'example.com']) assert.ok(!json.includes(secret), secret);
  });

  it('unfolds long lines, unescapes text, strips control characters and caps the title', () => {
    const text = wrap('SUMMARY:Lunch\\, with Sam\\nand\r\n  friends\r\nDTSTART:20261116T120000Z\r\nDTEND:20261116T130000Z');
    assert.equal(upcomingEvents(text, NOW)[0]!.title, 'Lunch, with Sam and friends');
    const long = wrap(`SUMMARY:${'x'.repeat(500)}\u0007\r\nDTSTART:20261116T120000Z\r\nDTEND:20261116T130000Z`);
    assert.equal(upcomingEvents(long, NOW)[0]!.title.length, 80);
  });

  it('survives garbage and limits how many events it returns', () => {
    assert.deepEqual(upcomingEvents('not a calendar at all', NOW), []);
    assert.deepEqual(upcomingEvents(wrap('SUMMARY:No date'), NOW), []);
    const many = wrap(...Array.from({ length: 30 }, (_, i) => `SUMMARY:E${i}\r\nDTSTART:20261116T${String(i % 24).padStart(2, '0')}0000Z\r\nDTEND:20261116T${String(i % 24).padStart(2, '0')}3000Z`));
    assert.equal(upcomingEvents(many, NOW, 7, 5).length, 5);
    const nasty = wrap('SUMMARY:Loop\r\nDTSTART:19000101T000000Z\r\nRRULE:FREQ=DAILY;INTERVAL=1');
    assert.doesNotThrow(() => upcomingEvents(nasty, NOW)); // bounded work for an ancient start date
  });
});
