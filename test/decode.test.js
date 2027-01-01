// Hand-built packets that follow the published layouts. Real captures come in phase 2.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decode, toHex } from '../decode.js';
import { DEFAULT_SERVICES, nameOf, parseExtra, shortUuid } from '../uuids.js';

const dv = (hex) => new DataView(Uint8Array.from(hex.split(' '), (h) => parseInt(h, 16)).buffer);

test('treadmill: speed, distance, energy, elapsed', () => {
  assert.deepEqual(decode('2acd', dv('84 04 b0 04 10 27 01 2a 00 ff ff ff 3c 00')), {
    speed_kmh: 12, distance_m: 75536, total_energy_kcal: 42,
    energy_per_hour_kcal: null, energy_per_minute_kcal: null, elapsed_s: 60,
  });
});
test('treadmill: More Data bit set means no speed field', () => {
  assert.deepEqual(decode('2acd', dv('01 04 3c 00')), { elapsed_s: 60 });
});
test('treadmill: negative incline, missing ramp angle', () => {
  assert.deepEqual(decode('2acd', dv('08 00 00 00 f6 ff ff 7f')), { speed_kmh: 0, inclination_pct: -1, ramp_angle_deg: null });
});
test('indoor bike: cadence in half rpm, power', () => {
  assert.deepEqual(decode('2ad2', dv('44 00 c4 09 79 00 2c 01')), { speed_kmh: 25, cadence_rpm: 60.5, power_w: 300 });
});
test('cross trainer has 24-bit flags', () => {
  assert.deepEqual(decode('2ace', dv('00 01 00 e8 03 64 00')), { speed_kmh: 10, power_w: 100 });
});
test('cycling power: skips optional fields up to energy', () => {
  assert.deepEqual(decode('2a63', dv('20 09 fa 00 0a 00 00 04 01 02 03 07 00')),
    { power_w: 250, crank_revs: 10, crank_event_s: 1, accumulated_energy_kj: 7 });
});
test('CSC and RSC', () => {
  assert.deepEqual(decode('2a5b', dv('02 05 00 00 08')), { crank_revs: 5, crank_event_s: 2 });
  assert.deepEqual(decode('2a53', dv('06 00 01 50 64 00 00 00')), { speed_kmh: 3.6, cadence_per_min: 80, running: true, distance_m: 10 });
});
test('heart rate: 8-bit with RR, and 16-bit', () => {
  assert.deepEqual(decode('2a37', dv('10 3c 00 04')), { heart_rate_bpm: 60, rr_s: [1] });
  assert.deepEqual(decode('2a37', dv('01 2c 01')), { heart_rate_bpm: 300 });
});
test('short packet reports an error, unknown format is not guessed', () => {
  assert.deepEqual(decode('2acd', dv('04 00 01')), { error: 'packet too short' });
  assert.equal(decode('a026e01d-0a7d-4ab3-97fa-f1500f9feb8b', dv('01 02')), null);
});
test('views with an offset are read correctly', () => {
  const view = new DataView(Uint8Array.of(9, 9, 0x41, 0x42, 9).buffer, 2, 2);
  assert.equal(toHex(view), '41 42');
  assert.deepEqual(decode('2a29', view), { text: 'AB' });
});
test('UUID handling', () => {
  const r = parseExtra('FFF0, 0x181C\nA026EE07-0A7D-4AB3-97FA-F1500F9FEB8B nope');
  assert.deepEqual(r.valid.map(shortUuid), ['fff0', '181c', 'a026ee07-0a7d-4ab3-97fa-f1500f9feb8b']);
  assert.deepEqual(r.invalid, ['nope']);
  assert.ok(DEFAULT_SERVICES.includes(r.valid[2]));
  assert.equal(nameOf(r.valid[2]), 'Wahoo EE07');
  assert.equal(nameOf('ce060031-43e5-11e4-916c-0800200c9a66'), 'Concept2 0031');
});
