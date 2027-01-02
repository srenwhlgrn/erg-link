// Decoders for published Bluetooth formats, plus the Assault packets we have captures of. Layouts checked against the GATT Specification
// Supplement (2026-12-18) and FTMS 1.0. Anything else returns null and is logged as raw hex.

export const toHex = (dv) => Array.from({ length: dv.byteLength }, (_, i) =>
  dv.getUint8(i).toString(16).padStart(2, '0')).join(' ');

class Reader {
  constructor(dv) { this.dv = dv; this.pos = 0; }
  take(n) {
    if (this.pos + n > this.dv.byteLength) throw new RangeError('packet too short');
    const p = this.pos; this.pos += n; return p;
  }
  get left() { return this.dv.byteLength - this.pos; }
  u8() { return this.dv.getUint8(this.take(1)); }
  u16() { return this.dv.getUint16(this.take(2), true); }
  s16() { return this.dv.getInt16(this.take(2), true); }
  u24() { return this.u16() + this.u8() * 65536; }
  u32() { return this.dv.getUint32(this.take(4), true); }
}

// FTMS fields: [flag bit, name, type, divisor, "data not available" value]
const ENERGY = (bit) => [
  [bit, 'total_energy_kcal', 'u16', 1, 0xffff],
  [bit, 'energy_per_hour_kcal', 'u16', 1, 0xffff],
  [bit, 'energy_per_minute_kcal', 'u8', 1, 0xff],
];

const TREADMILL = [
  [1, 'avg_speed_kmh', 'u16', 100],
  [2, 'distance_m', 'u24', 1],
  [3, 'inclination_pct', 's16', 10, 0x7fff],
  [3, 'ramp_angle_deg', 's16', 10, 0x7fff],
  [4, 'elevation_gain_m', 'u16', 10],
  [4, 'elevation_loss_m', 'u16', 10],
  [5, 'pace_s_per_500m', 'u16', 1],
  [6, 'avg_pace_s_per_500m', 'u16', 1],
  ...ENERGY(7),
  [8, 'heart_rate_bpm', 'u8', 1],
  [9, 'met', 'u8', 10],
  [10, 'elapsed_s', 'u16', 1],
  [11, 'remaining_s', 'u16', 1],
  [12, 'force_on_belt_n', 's16', 1, 0x7fff],
  [12, 'power_w', 's16', 1, 0x7fff],
];

const INDOOR_BIKE = [
  [1, 'avg_speed_kmh', 'u16', 100],
  [2, 'cadence_rpm', 'u16', 2],
  [3, 'avg_cadence_rpm', 'u16', 2],
  [4, 'distance_m', 'u24', 1],
  [5, 'resistance_raw', 'u8', 1],
  [6, 'power_w', 's16', 1],
  [7, 'avg_power_w', 's16', 1],
  ...ENERGY(8),
  [9, 'heart_rate_bpm', 'u8', 1],
  [10, 'met', 'u8', 10],
  [11, 'elapsed_s', 'u16', 1],
  [12, 'remaining_s', 'u16', 1],
];

const CROSS_TRAINER = [
  [1, 'avg_speed_kmh', 'u16', 100],
  [2, 'distance_m', 'u24', 1],
  [3, 'steps_per_min', 'u16', 1],
  [3, 'avg_steps_per_min', 'u16', 1],
  [4, 'strides', 'u16', 10],
  [5, 'elevation_gain_m', 'u16', 1],
  [5, 'elevation_loss_m', 'u16', 1],
  [6, 'inclination_pct', 's16', 10, 0x7fff],
  [6, 'ramp_angle_deg', 's16', 10, 0x7fff],
  [7, 'resistance_raw', 'u8', 1],
  [8, 'power_w', 's16', 1],
  [9, 'avg_power_w', 's16', 1],
  ...ENERGY(10),
  [11, 'heart_rate_bpm', 'u8', 1],
  [12, 'met', 'u8', 10],
  [13, 'elapsed_s', 'u16', 1],
  [14, 'remaining_s', 'u16', 1],
];

const ROWER = [
  [1, 'avg_stroke_rate_spm', 'u8', 2],
  [2, 'distance_m', 'u24', 1],
  [3, 'pace_s_per_500m', 'u16', 1],
  [4, 'avg_pace_s_per_500m', 'u16', 1],
  [5, 'power_w', 's16', 1],
  [6, 'avg_power_w', 's16', 1],
  [7, 'resistance_raw', 'u8', 1],
  ...ENERGY(8),
  [9, 'heart_rate_bpm', 'u8', 1],
  [10, 'met', 'u8', 10],
  [11, 'elapsed_s', 'u16', 1],
  [12, 'remaining_s', 'u16', 1],
];

const speedFirst = (r, out) => { out.speed_kmh = r.u16() / 100; };
const strokesFirst = (r, out) => { out.stroke_rate_spm = r.u8() / 2; out.strokes = r.u16(); };

const ftms = (fields, flagType = 'u16', first = speedFirst) => (r) => {
  const flags = r[flagType]();
  const out = {};
  // Bit 0 is "More Data": the first field is present when it is 0.
  if (!(flags & 1)) first(r, out);
  for (const [bit, name, type, divisor, missing] of fields) {
    if (!(flags >> bit & 1)) continue;
    const raw = r[type]();
    out[name] = raw === missing ? null : raw / divisor;
  }
  return out;
};

const STATUS = { 1: 'reset', 2: 'stopped or paused by user', 3: 'stopped by safety key', 4: 'started or resumed by user', 255: 'control lost' };
const TRAINING = ['other', 'idle', 'warming up', 'low intensity interval', 'high intensity interval',
  'recovery interval', 'isometric', 'heart rate control', 'fitness test', 'speed too low', 'speed too high',
  'cool down', 'watt control', 'manual (quick start)', 'pre-workout', 'post-workout'];

const text = (r) => ({
  text: new TextDecoder().decode(new Uint8Array(r.dv.buffer, r.dv.byteOffset, r.dv.byteLength)).replace(/\0+$/, ''),
});

// Concept2 PM5 rowing service (PM Bluetooth Interface Definition 1.30, attribute table).
const C2 = (id) => `ce06${id}-43e5-11e4-916c-0800200c9a66`;
const CONCEPT2 = {
  [C2('0031')]: (r) => {
    const out = { elapsed_s: r.u24() / 100, distance_m: r.u24() / 10, workout_type: r.u8(), interval_type: r.u8(),
      workout_state: r.u8(), rowing_active: r.u8() === 1 };
    r.take(8); // stroke state, total work distance, workout duration and its type
    out.drag_factor = r.u8();
    return out;
  },
  [C2('0032')]: (r) => {
    const out = { elapsed_s: r.u24() / 100, speed_kmh: r.u16() * 3.6 / 1000, stroke_rate_spm: r.u8() };
    const hr = r.u8();
    out.heart_rate_bpm = hr === 255 ? null : hr;
    out.pace_s_per_500m = r.u16() / 100;
    out.avg_pace_s_per_500m = r.u16() / 100;
    r.take(5); // rest distance and rest time
    if (r.left) out.erg_type = r.u8();
    return out;
  },
  [C2('0033')]: (r) => ({ elapsed_s: r.u24() / 100, interval: r.u8(), avg_power_w: r.u16(), total_energy_kcal: r.u16() }),
  [C2('0036')]: (r) => ({ elapsed_s: r.u24() / 100, stroke_power_w: r.u16(), energy_per_hour_kcal: r.u16(), strokes: r.u16() }),
};

// Wahoo characteristic E01D as sent by Assault consoles. No public specification: these two layouts come
// from real captures and only match their exact header and length. See "Evidence" in the README.
const ASSAULT = (r) => {
  const size = r.dv.byteLength;
  if (size !== 16 && size !== 25) return null;
  const header = [r.u8(), r.u8(), r.u8()].join();
  if (size === 16 && header === '115,88,18') { // 73 58 12: AirRunner
    const out = { machine: 'treadmill', elapsed_s: r.u16(), speed_kmh: r.u16() / 100 };
    r.take(2); // unknown, rises with speed
    return { ...out, distance_m: r.u24(), total_energy_kcal: r.u16() };
  }
  if (size === 25 && header === '123,88,18' && r.u8() === 0x8e) { // 7b 58 12 8e: AssaultBike
    return { machine: 'bike', elapsed_s: r.u16(), speed_kmh: r.u16() / 100, cadence_rpm: r.u16() / 10,
      distance_m: r.u24(), total_energy_kcal: r.u16(), power_w: r.u16(), avg_power_w: r.u16() };
  }
  return null;
};

const DECODERS = {
  ...CONCEPT2,
  'a026e01d-0a7d-4ab3-97fa-f1500f9feb8b': ASSAULT,
  '2ad1': ftms(ROWER, 'u16', strokesFirst),
  '2acd': ftms(TREADMILL),
  '2ad2': ftms(INDOOR_BIKE),
  '2ace': ftms(CROSS_TRAINER, 'u24'),
  '2ad3': (r) => { r.u8(); const v = r.u8(); return { training_status: TRAINING[v] ?? v }; },
  '2ada': (r) => { const v = r.u8(); return { machine_status: STATUS[v] ?? v }; },
  '2acc': (r) => ({ features: '0x' + r.u32().toString(16), target_settings: '0x' + r.u32().toString(16) }),
  '2a63': (r) => {
    const f = r.u16();
    const out = { power_w: r.s16() };
    if (f & 1) out.pedal_balance_pct = r.u8() / 2;
    if (f & 4) out.accumulated_torque_nm = r.u16() / 32;
    if (f & 16) { out.wheel_revs = r.u32(); out.wheel_event_s = r.u16() / 2048; }
    if (f & 32) { out.crank_revs = r.u16(); out.crank_event_s = r.u16() / 1024; }
    if (f & 64) r.take(4);
    if (f & 128) r.take(4);
    if (f & 256) r.take(3);
    if (f & 512) r.take(2);
    if (f & 1024) r.take(2);
    if (f & 2048) out.accumulated_energy_kj = r.u16();
    return out;
  },
  '2a5b': (r) => {
    const f = r.u8(), out = {};
    if (f & 1) { out.wheel_revs = r.u32(); out.wheel_event_s = r.u16() / 1024; }
    if (f & 2) { out.crank_revs = r.u16(); out.crank_event_s = r.u16() / 1024; }
    return out;
  },
  '2a53': (r) => {
    const f = r.u8();
    const out = { speed_kmh: r.u16() / 256 * 3.6, cadence_per_min: r.u8(), running: !!(f & 4) };
    if (f & 1) out.stride_cm = r.u16();
    if (f & 2) out.distance_m = r.u32() / 10;
    return out;
  },
  '2a37': (r) => {
    const f = r.u8();
    const out = { heart_rate_bpm: f & 1 ? r.u16() : r.u8() };
    if (f & 4) out.contact = !!(f & 2);
    if (f & 8) out.energy_kj = r.u16();
    if (f & 16) { out.rr_s = []; while (r.pos + 2 <= r.dv.byteLength) out.rr_s.push(r.u16() / 1024); }
    return out;
  },
  '2a19': (r) => ({ battery_pct: r.u8() }),
  '2a24': text, '2a26': text, '2a27': text, '2a28': text, '2a29': text,
};

// charId: 4-digit SIG id, or a full UUID for other formats. Returns null for unknown formats, { error } for malformed packets.
export function decode(charId, dv) {
  const fn = DECODERS[charId];
  if (!fn) return null;
  try { return fn(new Reader(dv)); } catch (e) { return { error: e.message }; }
}
