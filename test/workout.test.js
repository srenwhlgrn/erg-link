// Real captures (see README) are replayed through the same code the page uses, and every FIT file is read back
// with Garmin's own SDK.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Decoder, Stream } from '@garmin/fitsdk';
import { PROFILES, STRAP, reading } from '../machines.js';
import { Recorder, build } from '../workout.js';
import { encodeFit } from '../fit.js';

const T0 = 1_750_000_000_000;
const dv = (hex) => new DataView(Uint8Array.from(hex.split(' '), (h) => parseInt(h, 16)).buffer);
const fixture = (name) => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url)));
const E01D = PROFILES.find((p) => p.id === 'wahoo').characteristics[0];
const C2 = Object.fromEntries(PROFILES[0].characteristics.map((u) => [u.slice(4, 8), u]));

function record(packets, hrMode, until, skip = () => false) {
  const rows = new Map();
  let meta;
  const r = new Recorder((m, row) => { meta = { ...m }; if (row) rows.set(row.s, { ...row }); });
  r.fromMachine({ machine: 'treadmill' }, T0, 'wahoo');
  r.start(T0, hrMode);
  for (const [ms, source, hex] of packets) {
    if (skip(ms, source)) continue;
    if (source === 'strap') r.fromStrap(reading(STRAP.characteristics[0], dv(hex)).hr, T0 + ms);
    else r.fromMachine(reading(source === 'ftms' ? '2ad2' : E01D, dv(hex)), T0 + ms, source === 'ftms' ? 'ftms' : 'wahoo');
  }
  if (until) r.stop(T0 + until);
  return { meta, rows: [...rows.values()], recorder: r };
}

function readFit(bytes) {
  const decoder = new Decoder(Stream.fromByteArray([...bytes]));
  assert.ok(decoder.isFIT());
  assert.ok(decoder.checkIntegrity(), 'CRC and length');
  const { messages, errors } = decoder.read();
  assert.deepEqual(errors, []);
  return messages;
}

const run = fixture('airrunner-and-strap');
const end = run.at(-1)[0] + 1000;

test('AirRunner with a strap on the phone: merged, totals match the console', () => {
  const { meta, rows, recorder } = record(run, 'strap', end);
  const w = build(meta, rows);
  assert.equal(w.summary.distance, 768); // the console was reset at the start and ended at 768 m
  assert.equal(recorder.totals.sum.distance, 768); // the number on screen
  assert.equal(w.summary.kcal, 58);
  const both = w.samples.filter((x) => x.hr && x.speed !== undefined).length;
  assert.ok(both / w.summary.duration > 0.98, `${both} of ${w.summary.duration} s have both`);
  assert.equal(w.summary.hr.max, 159);

  const m = readFit(encodeFit(w, 7200));
  assert.equal(m.fileIdMesgs[0].type, 'activity');
  assert.equal(m.recordMesgs.length, w.samples.length);
  const last = m.recordMesgs.at(-1);
  assert.equal(last.distance, 768);
  assert.equal(last.heartRate, 159);
  assert.ok(Math.abs(last.speed - 14.3 / 3.6) < 0.2, `speed ${last.speed}`);
  assert.equal(last.timestamp.getTime(), (meta.end - 1) * 1000);
  const s = m.sessionMesgs[0];
  assert.deepEqual([s.sport, s.subSport, s.totalDistance, s.totalCalories, s.maxHeartRate], ['running', 'treadmill', 768, 58, 159]);
  assert.equal(s.totalTimerTime, meta.end - meta.start);
  assert.equal(s.startTime.getTime(), meta.start * 1000);
  assert.equal('avgPower' in s || 'power' in last || 'cadence' in last, false); // never sent, so not in the file
});

test('heart rate from the machine: strap data is not mixed in', () => {
  const { meta, rows } = record(run, 'machine', end);
  const w = build(meta, rows);
  assert.equal(w.summary.hr, undefined);
  assert.equal('heartRate' in readFit(encodeFit(w)).recordMesgs[50], false);
  assert.ok(build({ ...meta, hrMode: 'strap' }, rows).summary.hr); // kept, so the choice can be changed
});

test('a dropout stays a gap, and distance counted by the console meanwhile is kept', () => {
  const { meta, rows } = record(run, 'strap', end, (ms, source) => source === 'machine' && ms > 200000 && ms < 260000);
  const { samples, summary } = build(meta, rows);
  const gap = samples.filter((x) => x.s > meta.start + 203 && x.s < meta.start + 259);
  assert.ok(gap.length > 50 && gap.every((x) => x.hr && x.speed === undefined && x.distance === undefined));
  assert.equal(summary.distance, 768);
  readFit(encodeFit({ samples, summary }));
});

test('crash in the middle: continuing gives the same totals', () => {
  const half = run.filter(([ms]) => ms < 200000), rest = run.filter(([ms]) => ms > 230000);
  const first = record(half, 'strap');
  assert.equal(first.meta.end, null);
  assert.ok(build(first.meta, first.rows).summary.duration <= 201); // interrupted, still exportable
  const rows = new Map(first.rows.map((r) => [r.s, r]));
  let meta;
  const r = new Recorder((m, row) => { meta = { ...m }; if (row) rows.set(row.s, { ...row }); });
  r.resume(first.meta, first.rows);
  for (const [ms, source, hex] of rest) if (source === 'machine') r.fromMachine(reading(E01D, dv(hex)), T0 + ms, 'wahoo');
  r.stop(T0 + end);
  assert.equal(build(meta, [...rows.values()]).summary.distance, 768);
  assert.equal(r.totals.sum.distance, 768);
});

test('AssaultBike: the Wahoo packets say the same as the standard ones', () => {
  const packets = fixture('assaultbike-pro-x');
  const at = (source) => packets.filter((p) => p[1] === source).map((p) => reading(source === 'ftms' ? '2ad2' : E01D, dv(p[2])));
  const ftms = at('ftms'), wahoo = at('wahoo');
  assert.equal(ftms.length, 61);
  assert.deepEqual(wahoo, ftms);
});

test('AssaultBike FIT: counts from Start, power and cadence included', () => {
  const packets = fixture('assaultbike-pro-x').filter((p) => p[1] === 'ftms');
  const { meta, rows, recorder } = record(packets, 'machine', 60000);
  assert.equal(recorder.totals.sum.distance, 31);
  const s = readFit(encodeFit(build(meta, rows))).sessionMesgs[0];
  assert.deepEqual([s.sport, s.subSport, s.totalDistance], ['cycling', 'indoorCycling', 31]); // 28 m before Start, 59 m at the end
  assert.ok(s.maxPower > 0 && s.maxCadence > 0);
});

test('data from the very second Stop is tapped is kept', () => {
  const { meta, rows, recorder } = record(run, 'strap', run.at(-1)[0]);
  assert.equal(build(meta, rows).summary.distance, 768);
  assert.equal(recorder.totals.sum.distance, 768);
});

test('unknown Assault packet variants are not guessed', () => {
  assert.equal(reading(E01D, dv('73 58 13 35 00 00 00 00 00 13 00 00 01 00 00 00')), null);
  assert.equal(reading(E01D, dv('7b 58 12 8e 24 00')), null);
});

// Built from the Concept2 specification. No real capture yet.
test('PM5: general status, status 1 and 2, stroke power', () => {
  assert.deepEqual(reading(C2['0031'], dv('10 27 00 88 13 00 01 ff 01 01 02 00 00 00 00 00 00 00 78')), { distance: 500 });
  const status = '10 27 00 a0 0f 1c 8e d4 30 d4 30 00 00 00 00 00';
  assert.deepEqual(reading(C2['0032'], dv(status + ' 05')), { machine: 'rower', speed: 4, cadence: 28, hr: 142 });
  assert.equal(reading(C2['0032'], dv(status + ' 80')).machine, 'ski');
  assert.equal(reading(C2['0032'], dv(status + ' c0')).machine, 'bike');
  assert.equal(reading(C2['0032'], dv(status.replace('8e', 'ff') + ' 05')).hr, undefined);
  assert.deepEqual(reading(C2['0033'], dv('10 27 00 00 b4 00 2a 00 00 00 00 00 00 00 00 00 00 00 00 00')), { kcal: 42 });
  assert.deepEqual(reading(C2['0036'], dv('10 27 00 b9 00 20 03 30 00 00 00 00 00 00 00')), { power: 185 });
});

test('PM5: intervals restart the counters, slow strokes keep their power', () => {
  const rows = new Map();
  let meta;
  const r = new Recorder((m, row) => { meta = { ...m }; if (row) rows.set(row.s, { ...row }); });
  r.fromMachine({ machine: 'rower', distance: 1990 }, T0, 'concept2'); // the previous piece
  r.start(T0 + 500, 'machine');
  [0, 4, 8, 12, 0, 4, 8].forEach((distance, i) => r.fromMachine({ distance, speed: 4, ...(i % 4 ? {} : { power: 180 }) }, T0 + (i + 1) * 1000, 'concept2'));
  r.stop(T0 + 8000);
  const w = build(meta, [...rows.values()]);
  assert.equal(w.summary.distance, 20);
  assert.ok(w.samples.filter((x) => x.s > meta.start).every((x) => x.power === 180));
  const s = readFit(encodeFit(w)).sessionMesgs[0];
  assert.deepEqual([s.sport, s.subSport], ['rowing', 'indoorRowing']);
});

test('standard rower data: half strokes, speed from pace', () => {
  assert.deepEqual(reading('2ad1', dv('2c 00 37 10 00 f4 01 00 7d 00 b4 00')), { machine: 'rower', distance: 500, speed: 4, cadence: 27.5, power: 180 });
});
