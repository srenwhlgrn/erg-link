// Which data streams to record from a machine, and what its packets mean for a workout.
import { shortUuid, toFullUuid } from './uuids.js';
import { decode } from './decode.js';

const C2 = (id) => `ce06${id}-43e5-11e4-916c-0800200c9a66`;
const WAHOO = (id) => `a026${id}-0a7d-4ab3-97fa-f1500f9feb8b`;

// Best first. Only one is used per machine, because consoles send the same workout in several formats.
export const PROFILES = [
  { id: 'concept2', service: C2('0030'), characteristics: [C2('0031'), C2('0032'), C2('0033'), C2('0036')] },
  { id: 'ftms', service: toFullUuid('1826'), characteristics: ['2acd', '2ad2', '2ad1', '2ace'].map(toFullUuid) },
  { id: 'wahoo', service: WAHOO('ee07'), characteristics: [WAHOO('e01d')] },
];
export const STRAP = { id: 'strap', service: toFullUuid('180d'), characteristics: [toFullUuid('2a37')] };

const FTMS_MACHINE = { '2acd': 'treadmill', '2ad2': 'bike', '2ad1': 'rower', '2ace': 'crosstrainer' };

// PM5 erg machine types, from the appendix of the PM Bluetooth Interface Definition.
function ergMachine(type) {
  if (type === undefined) return undefined;
  if ((type >= 128 && type <= 143) || type === 225) return 'ski';
  if ((type >= 192 && type <= 207) || type === 226) return 'bike';
  return 'rower';
}

// One packet -> the fields a workout uses, or null. Fields the machine did not send are left out.
export function reading(characteristic, dataView) {
  const id = shortUuid(characteristic);
  const d = decode(id, dataView);
  if (!d || d.error) return null;
  const pace = d.pace_s_per_500m;
  const fields = {
    machine: d.machine ?? FTMS_MACHINE[id] ?? ergMachine(d.erg_type),
    distance: d.distance_m,
    speed: d.speed_kmh !== undefined ? d.speed_kmh / 3.6 : pace ? 500 / pace : undefined,
    cadence: d.cadence_rpm ?? d.stroke_rate_spm,
    power: d.power_w ?? d.stroke_power_w,
    kcal: d.total_energy_kcal,
    hr: d.heart_rate_bpm || undefined, // 0 means no strap
  };
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null));
}
