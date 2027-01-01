import { PROFILES, STRAP, reading } from './machines.js';
import { Recorder, build } from './workout.js';
import { encodeFit } from './fit.js';
import { Link } from './link.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);

function warn(message) {
  $('warning').textContent = message || '';
  $('warning').hidden = !message;
}

const recorder = new Recorder((meta, row) => store.save(meta, row)
  .catch((e) => warn(`The workout could not be saved on this phone: ${e.message}`)));
const hrMode = () => document.querySelector('[name=hrMode]:checked').value;
let machineState = 'off', hrMissingSince = null;

// ---- Connections --------------------------------------------------------

const describe = { off: 'Not connected', connecting: 'Connecting to', reconnecting: 'Reconnecting to', on: 'Connected to', failed: '' };
const label = (state, detail) => `${describe[state]} ${detail ?? (state === 'off' ? '' : 'device')}`.trim();

const machine = new Link({
  profiles: PROFILES,
  onData: (id, value, profile) => {
    const r = reading(id, value);
    if (r) recorder.fromMachine(r, Date.now(), profile);
  },
  onState: (state, detail) => {
    machineState = state;
    if (state === 'connecting' && !recorder.recording) recorder.forget();
    hrMissingSince = state === 'on' ? Date.now() : null;
    $('status').textContent = label(state, detail);
    $('connect').textContent = state === 'off' || state === 'failed' ? 'Connect' : 'Disconnect';
    controls();
  },
});
const strap = new Link({
  profiles: [STRAP],
  onData: (id, value) => recorder.fromStrap(reading(id, value)?.hr, Date.now()),
  onState: (state, detail) => {
    $('strapStatus').textContent = label(state, detail);
    $('strap').textContent = state === 'off' || state === 'failed' ? 'Connect strap' : 'Disconnect strap';
  },
});

async function toggle(link, options) {
  warn('');
  if (link.device) return link.disconnect();
  try { await link.choose(options); } catch (e) {
    if (e.name !== 'NotFoundError') warn(`Could not connect: ${e.message}`); // NotFoundError: picker closed
  }
}
$('connect').onclick = () => {
  if (recorder.recording && machine.device && !confirm('Disconnect while recording?')) return;
  toggle(machine, { acceptAllDevices: true, optionalServices: PROFILES.map((p) => p.service) });
};
$('strap').onclick = () => toggle(strap, { filters: [{ services: [STRAP.service] }] });

function showHrMode() {
  $('strapRow').hidden = hrMode() !== 'strap';
  recorder.setHrMode(hrMode());
}
for (const input of document.querySelectorAll('[name=hrMode]')) input.onchange = () => {
  try { localStorage.setItem('hrMode', hrMode()); } catch { /* optional */ }
  showHrMode();
};

// ---- Recording ----------------------------------------------------------

function controls() {
  const on = recorder.recording;
  $('start').textContent = on ? 'Stop' : 'Start';
  $('start').classList.toggle('stop', on);
  $('start').disabled = !on && machineState !== 'on';
}

$('start').onclick = () => {
  if (recorder.recording) {
    if (!confirm('Stop and save the workout?')) return;
    recorder.stop(Date.now());
    showSaved();
  } else {
    recorder.start(Date.now(), hrMode());
    keepAwake();
  }
  controls();
};

async function keepAwake() {
  if (!recorder.recording || document.visibilityState !== 'visible') return;
  try { await navigator.wakeLock.request('screen'); } catch {
    warn('This browser cannot keep the screen on. Set Auto-Lock to Never while you train.');
  }
}
document.addEventListener('visibilitychange', keepAwake);

// ---- Numbers ------------------------------------------------------------

const clock = (seconds) => {
  const s = Math.round(seconds), two = (n) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
};
// Runners read min/km, rowers min/500 m, cyclists km/h.
const SPEED = {
  treadmill: ['min/km', (v) => (v > 0.3 ? clock(1000 / v) : '–')],
  rower: ['/500 m', (v) => (v > 0.3 ? clock(500 / v) : '–')],
  other: ['km/h', (v) => (v * 3.6).toFixed(1)],
};
SPEED.ski = SPEED.rower;

function draw() {
  const ms = Date.now();
  const show = (id, v, format = (x) => Math.round(x)) => { $(id).textContent = v === undefined ? '–' : format(v); };
  const now = (f) => recorder.current(f, ms);
  const [unit, format] = SPEED[recorder.machine] ?? SPEED.other;
  $('speedUnit').textContent = unit;
  $('cadenceUnit').textContent = ['rower', 'ski'].includes(recorder.machine) ? 'strokes/min' : 'rpm';
  show('speed', now('speed'), format);
  show('power', now('power'));
  show('cadence', now('cadence'));
  show('hr', now(hrMode() === 'strap' ? 'strapHr' : 'hr'));
  const sum = recorder.totals?.sum ?? {};
  show('distance', sum.distance, (v) => (v / 1000).toFixed(2));
  show('kcal', sum.kcal);
  if (recorder.recording) $('time').textContent = clock(ms / 1000 - recorder.meta.start);

  if (now('hr') !== undefined) hrMissingSince = ms;
  $('hrHint').hidden = !(hrMode() === 'machine' && hrMissingSince && ms - hrMissingSince > 15000);
}
setInterval(draw, 250);

// ---- Saved workouts -----------------------------------------------------

const NAMES = { treadmill: 'Run', bike: 'Bike', rower: 'Row', ski: 'Ski', crosstrainer: 'Cross trainer' };

async function share(meta) {
  const workout = build(meta, await store.rows(meta.id));
  const start = new Date(meta.start * 1000);
  const bytes = encodeFit(workout, -start.getTimezoneOffset() * 60);
  const file = new File([bytes], `workout-${start.toISOString().slice(0, 16).replace(/[:T]/g, '-')}.fit`, { type: 'application/octet-stream' });
  if (navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

async function showSaved() {
  const items = [];
  for (const meta of await store.list()) {
    if (recorder.recording && meta.id === recorder.meta.id) continue;
    const { summary } = build(meta, await store.rows(meta.id));
    const div = document.createElement('div');
    div.className = 'item';
    const text = document.createElement('p');
    text.textContent = [NAMES[meta.machine] ?? 'No machine data', new Date(meta.start * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }),
      clock(summary.duration), summary.distance !== undefined && `${(summary.distance / 1000).toFixed(2)} km`,
      summary.hr && `${Math.round(summary.hr.avg)} bpm`, meta.end === null && 'interrupted'].filter(Boolean).join(' · ');
    const row = document.createElement('div');
    row.className = 'row';
    const button = (name, action) => {
      const b = document.createElement('button');
      b.textContent = name;
      b.onclick = () => Promise.resolve(action()).catch((e) => warn(e.message));
      row.append(b);
    };
    if (meta.machine) button('Share FIT file', () => share(meta));
    if (meta.end === null) button('Continue recording', async () => {
      if (recorder.recording) return warn('Stop the current workout first.');
      recorder.resume(meta, await store.rows(meta.id));
      document.querySelector(`[name=hrMode][value=${meta.hrMode}]`).checked = true;
      showHrMode();
      controls();
      keepAwake();
      showSaved();
      warn(`Now tap Connect to get the machine back${meta.hrMode === 'strap' ? ', and Connect strap for heart rate' : ''}.`);
    });
    button('Delete', async () => {
      if (!confirm('Delete this workout?')) return;
      await store.remove(meta.id);
      showSaved();
    });
    div.append(text, row);
    items.push(div);
  }
  $('saved').replaceChildren(...(items.length ? items : ['None yet.']));
}

// ---- Start --------------------------------------------------------------

try {
  if (localStorage.getItem('hrMode') === 'strap') document.querySelector('[value=strap]').checked = true;
} catch { /* storage unavailable */ }
showHrMode();
controls();
showSaved().catch((e) => warn(`This browser cannot store workouts: ${e.message}`));
navigator.storage?.persist?.();
addEventListener('error', (e) => warn(e.message));
addEventListener('beforeunload', (e) => { if (recorder.recording) e.preventDefault(); });
if (!navigator.bluetooth) {
  $('connect').disabled = true;
  warn('This browser has no Web Bluetooth. Use Bluefy on iPhone, or Chrome on Windows, over HTTPS.');
}
