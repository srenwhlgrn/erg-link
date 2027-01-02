// A workout is a list of raw rows, one per second in which something arrived. Everything else (totals,
// reset handling, heart rate source) is calculated from the rows, so a crash loses nothing but the gap.
//
// meta: { id, start, end, profile, machine, hrMode, zero }   start/end in whole Unix seconds, end null while
//       recording, zero = the console's distance and calories when the recording began
// row:  { s, distance, speed, cadence, power, kcal, hr, strapHr }   exactly as received, all but s optional

// How long a reading counts as current. Packets come about once a second, so 2 s hides jitter but not a real gap.
// The PM5 sends power once per stroke, which can be several seconds apart.
const HOLD = 2, HOLD_STROKE = 6;
export const holdFor = (field, profile) => (profile === 'concept2' && field === 'power' ? HOLD_STROKE : HOLD);

const COUNTERS = ['distance', 'kcal'];
const LIVE = ['speed', 'cadence', 'power', 'hr', 'strapHr'];

// Distance and calories since Start. The console counts on its own, and may be reset during the recording.
export class Totals {
  constructor(zero) { this.last = { ...zero }; this.sum = {}; }
  add(row) {
    for (const f of COUNTERS) {
      const v = row[f];
      if (v === undefined) continue;
      const from = this.last[f];
      this.sum[f] = (this.sum[f] ?? 0) + (from === undefined ? 0 : v >= from ? v - from : v);
      this.last[f] = v;
    }
  }
}

export class Recorder {
  constructor(save = () => {}) { this.save = save; this.meta = null; this.row = null; this.latest = {}; }

  // A new machine: do not carry over what the previous one sent.
  forget() { this.machine = this.profile = undefined; this.latest = {}; }

  get recording() { return !!this.meta && this.meta.end === null; }

  start(ms, hrMode) {
    const s = Math.floor(ms / 1000);
    this.meta = { id: s, start: s, end: null, profile: this.profile, machine: this.machine, hrMode, zero: {} };
    for (const f of COUNTERS) if (this.current(f, ms) !== undefined) this.meta.zero[f] = this.current(f, ms);
    this.totals = new Totals(this.meta.zero);
    this.row = { s };
    this.save(this.meta, this.row);
  }

  // Continue a workout that was interrupted by a crash or reload.
  resume(meta, rows) {
    this.meta = { ...meta, end: null };
    this.totals = new Totals(meta.zero);
    for (const row of rows) this.totals.add(row);
    this.row = rows.at(-1) ?? { s: meta.start };
    this.save(this.meta);
  }

  stop(ms) {
    this.meta.end = Math.max(Math.floor(ms / 1000), this.row.s) + 1; // the second in progress counts too
    this.save(this.meta);
    return this.meta;
  }

  setHrMode(hrMode) {
    if (!this.recording) return;
    this.meta.hrMode = hrMode;
    this.save(this.meta);
  }

  fromMachine({ machine, ...fields }, ms, profile) {
    this.profile = profile;
    if (machine) this.machine = machine;
    if (this.recording && this.machine && (this.meta.machine !== this.machine || this.meta.profile !== profile)) {
      this.meta.machine = this.machine;
      this.meta.profile = profile;
      this.save(this.meta);
    }
    this.add(fields, ms);
  }

  fromStrap(bpm, ms) { if (bpm) this.add({ strapHr: bpm }, ms); }

  add(fields, ms) {
    for (const [f, v] of Object.entries(fields)) this.latest[f] = { v, ms };
    if (!this.recording) return;
    const s = Math.floor(ms / 1000);
    if (s < this.row.s) return; // the phone's clock was set back
    for (const f of COUNTERS) this.meta.zero[f] ??= fields[f]; // nothing known at Start: count from the first value
    this.totals.add(fields);
    this.row = s === this.row.s ? { ...this.row, ...fields } : { s, ...fields };
    this.save(this.meta, this.row);
  }

  // The newest value of a field, or undefined when it is too old to show.
  current(field, ms) {
    const l = this.latest[field];
    return l && ms - l.ms <= (holdFor(field, this.profile) + 1) * 1000 ? l.v : undefined;
  }
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

// Raw rows -> one sample per second plus a summary. Seconds without fresh data get no sample.
export function build(meta, rows) {
  const end = meta.end ?? (rows.at(-1)?.s ?? meta.start) + 1; // unfinished: ends at the last data
  const bySecond = new Map(rows.map((r) => [r.s, r]));
  const totals = new Totals(meta.zero), seen = {}, samples = [];
  const hrField = meta.hrMode === 'strap' ? 'strapHr' : 'hr';
  for (let s = meta.start; s < end; s++) {
    const row = bySecond.get(s);
    if (row) {
      totals.add(row);
      for (const f of LIVE) if (row[f] !== undefined) seen[f] = { s, v: row[f] };
      if (row.distance !== undefined) seen.distance = { s, v: totals.sum.distance };
    }
    const now = (f) => (seen[f] && s - seen[f].s <= holdFor(f, meta.profile) ? seen[f].v : undefined);
    const sample = { s, distance: now('distance'), speed: now('speed'), cadence: now('cadence'), power: now('power'), hr: now(hrField) };
    for (const k of Object.keys(sample)) if (sample[k] === undefined) delete sample[k];
    if (Object.keys(sample).length > 1) samples.push(sample);
  }

  const values = (f) => samples.map((x) => x[f]).filter((v) => v !== undefined);
  const summary = { start: meta.start, duration: end - meta.start, machine: meta.machine, distance: totals.sum.distance, kcal: totals.sum.kcal };
  for (const f of ['speed', 'cadence', 'power', 'hr']) {
    const all = values(f);
    if (!all.length) continue;
    const used = f === 'cadence' ? all.filter((v) => v > 0) : all; // cadence averages leave out standing still
    summary[f] = { max: all.reduce((a, b) => Math.max(a, b)), avg: used.length ? mean(used) : 0 };
  }
  if (summary.distance !== undefined && summary.speed) summary.speed.avg = summary.distance / summary.duration;
  return { samples, summary };
}
