import { DEFAULT_SERVICES, nameOf, parseExtra, shortUuid } from './uuids.js';
import { decode, toHex } from './decode.js';

const $ = (id) => document.getElementById(id);
const LOG_KEY = 'assault-log', EXTRA_KEY = 'assault-extra';
const OP_TIMEOUT = 10000, CONNECT_TIMEOUT = 30000;

let entries = [];
let device = null;
let session = 0; // increases on every connect/disconnect, so a stale connection attempt can stop
let dirty = false, needsRender = true;
const latest = new Map();

// ---- Log ----------------------------------------------------------------

function log(type, data = {}, time = new Date()) {
  entries.push({ t: time.toISOString(), type, ...data });
  dirty = needsRender = true;
}

function warn(message) {
  $('warning').textContent = message || '';
  $('warning').hidden = !message;
}

function save() {
  if (!dirty) return;
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(entries));
    dirty = false;
  } catch {
    warn('The log no longer fits in browser storage. Export it before you close this page.');
  }
}

function exportText() {
  // One entry per line keeps the file readable and diffable.
  const head = { format: 'assault-diagnostics', version: 1, exported: new Date().toISOString(), utcOffsetMinutes: -new Date().getTimezoneOffset(), userAgent: navigator.userAgent };
  return JSON.stringify(head).slice(0, -1) + ',"entries":[\n' + entries.map((e) => JSON.stringify(e)).join(',\n') + '\n]}\n';
}

const describe = (o) => Object.entries(o).map(([k, v]) =>
  `${k}=${typeof v === 'number' ? +v.toFixed(3) : Array.isArray(v) ? v.join('/') : typeof v === 'object' && v ? JSON.stringify(v) : v}`).join(' ');

function line({ t, type, service, characteristic, hex, decoded, ...rest }) {
  const where = characteristic ? ` ${nameOf(service)} / ${nameOf(characteristic)}` : '';
  return [t.slice(11, 23), type + where, hex, decoded && describe(decoded), describe(rest)].filter(Boolean).join('  ');
}

function render() {
  if (!needsRender) return;
  needsRender = false;
  $('count').textContent = entries.length;
  $('log').textContent = entries.slice(-100).reverse().map(line).join('\n');
  if (!latest.size) return;
  $('latest').replaceChildren(...[...latest.values()].map((v) => {
    const div = document.createElement('div');
    div.className = 'item';
    const add = (tag, text) => {
      const p = document.createElement('p'), el = document.createElement(tag);
      el.textContent = text; p.append(el); div.append(p);
    };
    add('strong', `${v.name} (${v.count})`);
    add('code', v.hex || '(empty)');
    if (v.decoded) add('span', describe(v.decoded));
    return div;
  }));
}

// ---- Bluetooth ----------------------------------------------------------

// Bluetooth calls can hang forever, especially on iOS.
function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
  })]).finally(() => clearTimeout(timer));
}

function packet(type, service, characteristic, value) {
  const s = shortUuid(service), c = shortUuid(characteristic);
  const entry = { service: s, characteristic: c, hex: toHex(value) };
  const decoded = decode(c, value);
  if (decoded) entry.decoded = decoded;
  log(type, entry);
  const key = s + c;
  latest.set(key, { ...entry, name: `${nameOf(s)} / ${nameOf(c)}`, count: (latest.get(key)?.count || 0) + 1 });
}

async function findServices(server, uuids) {
  try {
    const found = await withTimeout(server.getPrimaryServices(), OP_TIMEOUT, 'Service discovery');
    if (found.length) return found;
  } catch (e) {
    log('error', { step: 'getPrimaryServices', message: String(e) });
  }
  if (!server.connected) return [];
  // Fallback for browsers that cannot list everything at once.
  const found = [];
  for (const uuid of uuids) {
    try { found.push(await withTimeout(server.getPrimaryService(uuid), OP_TIMEOUT, uuid)); } catch { /* not present */ }
    if (!server.connected) break;
  }
  return found;
}

const PROPERTIES = ['broadcast', 'read', 'writeWithoutResponse', 'write', 'notify', 'indicate',
  'authenticatedSignedWrites', 'reliableWrite', 'writableAuxiliaries'];

async function inspect(service, characteristic) {
  const where = { service: shortUuid(service.uuid), characteristic: shortUuid(characteristic.uuid) };
  const props = PROPERTIES.filter((p) => characteristic.properties[p]);
  log('characteristic', { ...where, properties: props });

  // Read before adding the listener: a read also fires characteristicvaluechanged.
  if (props.includes('read')) {
    try {
      packet('read', service.uuid, characteristic.uuid, await withTimeout(characteristic.readValue(), OP_TIMEOUT, 'Read'));
    } catch (e) { log('error', { ...where, step: 'read', message: String(e) }); }
  }
  if (!props.includes('notify') && !props.includes('indicate')) return 0;
  characteristic.addEventListener('characteristicvaluechanged', (e) =>
    packet('packet', service.uuid, characteristic.uuid, e.target.value));
  try {
    await withTimeout(characteristic.startNotifications(), OP_TIMEOUT, 'Subscribe');
    log('subscribed', where);
    return 1;
  } catch (e) {
    log('error', { ...where, step: 'subscribe', message: String(e) });
    return 0;
  }
}

async function connect() {
  const { valid, invalid } = parseExtra($('extra').value);
  if (invalid.length) return warn('Not a valid UUID: ' + invalid.join(', '));
  warn('');
  const mine = ++session;
  const optionalServices = [...new Set([...DEFAULT_SERVICES, ...valid])];
  $('connect').disabled = true;
  try {
    $('status').textContent = 'Choose the machine…';
    const chosen = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices });
    device = chosen;
    log('connecting', { device: chosen.name || '(no name)', extraServices: valid });
    $('status').textContent = `Connecting to ${chosen.name || 'device'}…`;
    chosen.addEventListener('gattserverdisconnected', onDisconnected);
    const server = await withTimeout(chosen.gatt.connect(), CONNECT_TIMEOUT, 'Connection');
    log('connected');
    setConnected(true);
    keepAwake();

    $('status').textContent = 'Reading services…';
    const services = await findServices(server, optionalServices);
    log('services', { found: services.map((s) => shortUuid(s.uuid)) });
    let subscriptions = 0;
    for (const service of services) {
      let characteristics = [];
      try {
        characteristics = await withTimeout(service.getCharacteristics(), OP_TIMEOUT, 'Characteristic discovery');
      } catch (e) { log('error', { service: shortUuid(service.uuid), step: 'getCharacteristics', message: String(e) }); }
      for (const c of characteristics) {
        if (mine !== session) return;
        subscriptions += await inspect(service, c);
      }
    }
    if (mine !== session) return;
    log('ready', { subscriptions });
    $('status').textContent = `Listening to ${chosen.name || 'device'} (${subscriptions} data streams)`;
    if (!subscriptions) warn('No data streams found. Check the services in nRF Connect and add the missing UUIDs at the bottom of this page.');
  } catch (e) {
    if (mine !== session) return; // already handled by onDisconnected
    log('error', { step: 'connect', message: String(e) });
    session++;
    device?.gatt.disconnect();
    setConnected(false);
    $('status').textContent = 'Not connected';
    if (e.name !== 'NotFoundError') warn(`Could not connect: ${e.message}`); // NotFoundError: picker closed
  } finally {
    $('connect').disabled = false;
  }
}

function onDisconnected(event) {
  event.target.removeEventListener('gattserverdisconnected', onDisconnected);
  if (event.target !== device) return;
  session++;
  device = null;
  log('disconnected');
  setConnected(false);
  $('status').textContent = 'Disconnected. The log is kept.';
  save();
}

function setConnected(on) {
  $('connect').textContent = on ? 'Disconnect' : 'Connect';
  $('connect').classList.toggle('primary', !on);
  $('connect').disabled = false;
}

async function keepAwake() {
  if (!device?.gatt.connected) return;
  try {
    await navigator.wakeLock.request('screen');
    log('screen', { wakeLock: 'granted' });
  } catch (e) { log('screen', { wakeLock: String(e) }); }
}

// ---- Controls -----------------------------------------------------------

$('connect').onclick = () => (device?.gatt.connected ? device.gatt.disconnect() : connect());

let markerAt = null;
function closeMarker() {
  markerAt = null;
  $('markerForm').reset();
  $('markerForm').hidden = true;
  $('marker').disabled = false;
}
$('marker').onclick = () => {
  markerAt = new Date();
  $('markerTime').textContent = markerAt.toLocaleTimeString('en-GB');
  $('markerForm').hidden = false;
  $('marker').disabled = true;
  $('markerForm').scrollIntoView({ block: 'center' });
};
$('markerCancel').onclick = closeMarker;

const filled = (form) => Object.fromEntries([...new FormData(form)].filter(([, v]) => v.trim()));
$('markerForm').onsubmit = (e) => {
  e.preventDefault();
  // t is the moment Marker was tapped, so this entry can be older than the one before it.
  log('marker', { display: filled(e.target) }, markerAt);
  closeMarker();
  save();
};
$('displayForm').onsubmit = (e) => {
  e.preventDefault();
  log('display-behaviour', { answer: filled(e.target) });
  e.target.reset();
  save();
  $('status').textContent = 'Answer saved in the log';
};

$('export').onclick = async () => {
  const name = `assault-log-${new Date().toISOString().slice(0, 19).replace(/:/g, '')}.json`;
  const file = new File([exportText()], name, { type: 'application/json' });
  // iOS: the share sheet can save to Files. Blob downloads are not documented for Bluefy.
  if (/iPhone|iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};

$('copy').onclick = async () => {
  const text = exportText();
  $('manual').hidden = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    $('manual').hidden = false;
    $('manualText').value = text;
    $('manualText').focus();
    $('manualText').setSelectionRange(0, text.length);
    if (!document.execCommand('copy')) return;
    $('manual').hidden = true;
  }
  $('copy').textContent = 'Copied';
  setTimeout(() => { $('copy').textContent = 'Copy JSON'; }, 2000);
};

$('clear').onclick = () => {
  if (entries.length && !confirm('Delete the whole log? Export it first if you need it.')) return;
  entries = [];
  latest.clear();
  $('latest').textContent = 'Nothing received yet.';
  warn('');
  if (device?.gatt.connected) log('note', { message: 'Log cleared while connected' });
  dirty = needsRender = true;
  save();
};

// ---- Start --------------------------------------------------------------

try {
  entries = JSON.parse(localStorage.getItem(LOG_KEY)) || [];
  $('extra').value = localStorage.getItem(EXTRA_KEY) || '';
} catch { /* storage unavailable or damaged: start empty */ }
$('extra').onchange = () => { try { localStorage.setItem(EXTRA_KEY, $('extra').value); } catch { /* optional */ } };

log('page-opened', {
  bluetooth: !!navigator.bluetooth,
  wakeLock: 'wakeLock' in navigator,
  bluefyScreenDim: typeof navigator.bluetooth?.setScreenDimEnabled === 'function',
});
if (!navigator.bluetooth) {
  $('connect').disabled = true;
  warn('This browser has no Web Bluetooth. Use Bluefy on iPhone, or Chrome on Windows, over HTTPS.');
}
addEventListener('error', (e) => log('error', { step: 'page', message: e.message }));
document.addEventListener('visibilitychange', () => {
  log('visibility', { state: document.visibilityState });
  save();
  if (document.visibilityState === 'visible') keepAwake();
});
addEventListener('pagehide', save);
setInterval(() => { $('clock').textContent = new Date().toLocaleTimeString('en-GB'); render(); }, 250);
setInterval(save, 5000);
