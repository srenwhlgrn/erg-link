// SIG names: Bluetooth Assigned Numbers. Wahoo publishes no UUID list; see README for sources.
const SIG_BASE = '-0000-1000-8000-00805f9b34fb';
const WAHOO_BASE = '-0a7d-4ab3-97fa-f1500f9feb8b';

export const SIG_SERVICES = {
  '1826': 'Fitness Machine',
  '1818': 'Cycling Power',
  '1816': 'Cycling Speed and Cadence',
  '1814': 'Running Speed and Cadence',
  '180d': 'Heart Rate',
  '180a': 'Device Information',
  '180f': 'Battery',
};

// The whole a026ee01-a026ee1f block: undeclared services are invisible, declaring absent ones is harmless.
const WAHOO_SERVICES = Array.from({ length: 0x1f }, (_, i) =>
  'a026ee' + (i + 1).toString(16).padStart(2, '0') + WAHOO_BASE);

// Concept2 PM5: device information, control, rowing (PM Bluetooth Interface Definition 1.30).
const C2_BASE = '-43e5-11e4-916c-0800200c9a66';
const C2_SERVICES = ['ce060010', 'ce060020', 'ce060030'].map((id) => id + C2_BASE);

const CHARACTERISTICS = {
  '2a19': 'Battery Level',
  '2a23': 'System ID',
  '2a24': 'Model Number',
  '2a26': 'Firmware Revision',
  '2a27': 'Hardware Revision',
  '2a28': 'Software Revision',
  '2a29': 'Manufacturer Name',
  '2a37': 'Heart Rate Measurement',
  '2a38': 'Body Sensor Location',
  '2a50': 'PnP ID',
  '2a53': 'RSC Measurement',
  '2a54': 'RSC Feature',
  '2a5b': 'CSC Measurement',
  '2a5c': 'CSC Feature',
  '2a5d': 'Sensor Location',
  '2a63': 'Cycling Power Measurement',
  '2a65': 'Cycling Power Feature',
  '2a66': 'Cycling Power Control Point',
  '2acc': 'Fitness Machine Feature',
  '2acd': 'Treadmill Data',
  '2ace': 'Cross Trainer Data',
  '2ad1': 'Rower Data',
  '2ad2': 'Indoor Bike Data',
  '2ad3': 'Training Status',
  '2ad4': 'Supported Speed Range',
  '2ad5': 'Supported Inclination Range',
  '2ad6': 'Supported Resistance Range',
  '2ad7': 'Supported Heart Rate Range',
  '2ad8': 'Supported Power Range',
  '2ad9': 'Fitness Machine Control Point',
  '2ada': 'Fitness Machine Status',
};

// '1826', '0x1826' or a full UUID -> full lowercase UUID, or null if malformed.
export function toFullUuid(text) {
  const s = text.trim().toLowerCase().replace(/^0x/, '');
  if (/^[0-9a-f]{4}$/.test(s)) return '0000' + s + SIG_BASE;
  if (/^[0-9a-f]{8}$/.test(s)) return s + SIG_BASE;
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s) ? s : null;
}

// SIG UUIDs -> 4 hex digits; everything else is kept in full.
export function shortUuid(uuid) {
  const u = uuid.toLowerCase();
  return u.startsWith('0000') && u.endsWith(SIG_BASE) ? u.slice(4, 8) : u;
}

export function nameOf(uuid) {
  const s = shortUuid(uuid);
  if (s.endsWith(WAHOO_BASE)) return 'Wahoo ' + s.slice(4, 8).toUpperCase();
  if (s.endsWith(C2_BASE)) return 'Concept2 ' + s.slice(4, 8).toUpperCase();
  return SIG_SERVICES[s] || CHARACTERISTICS[s] || 'Unknown';
}

export function parseExtra(text) {
  const valid = [], invalid = [];
  for (const part of text.split(/[\s,;]+/).filter(Boolean)) {
    const uuid = toFullUuid(part);
    if (uuid) valid.push(uuid); else invalid.push(part);
  }
  return { valid, invalid };
}

export const DEFAULT_SERVICES = [...Object.keys(SIG_SERVICES).map(toFullUuid), ...WAHOO_SERVICES, ...C2_SERVICES];
