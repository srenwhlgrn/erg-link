// Writes a FIT activity file. Field numbers, types and scales are from the Garmin FIT SDK profile 21.225,
// and the tests read every file back with that SDK.
const FIT_EPOCH = 631065600; // 1989-12-31T00:00:00Z

const TYPES = { // base type number, size, "no value"
  enum: [0x00, 1, 0xff], u8: [0x02, 1, 0xff], u16: [0x84, 2, 0xffff], u32: [0x86, 4, 0xffffffff], u32z: [0x8c, 4, 0],
};

// message: [global number, { field: [number, type, scale] }]
const SUMMARY = (speed, hr, trigger, sport, subSport) => ({
  timestamp: [253, 'u32', 1], messageIndex: [254, 'u16', 1], event: [0, 'enum', 1], eventType: [1, 'enum', 1],
  startTime: [2, 'u32', 1], elapsed: [7, 'u32', 1000], timer: [8, 'u32', 1000], distance: [9, 'u32', 100], kcal: [11, 'u16', 1],
  avgSpeed: [speed, 'u16', 1000], maxSpeed: [speed + 1, 'u16', 1000], avgHr: [hr, 'u8', 1], maxHr: [hr + 1, 'u8', 1],
  avgCadence: [hr + 2, 'u8', 1], maxCadence: [hr + 3, 'u8', 1], avgPower: [hr + 4, 'u16', 1], maxPower: [hr + 5, 'u16', 1],
  trigger: [trigger, 'enum', 1], sport: [sport, 'enum', 1], subSport: [subSport, 'enum', 1],
});
const MESSAGES = {
  fileId: [0, { type: [0, 'enum', 1], manufacturer: [1, 'u16', 1], product: [2, 'u16', 1], serial: [3, 'u32z', 1], created: [4, 'u32', 1] }],
  event: [21, { timestamp: [253, 'u32', 1], event: [0, 'enum', 1], eventType: [1, 'enum', 1] }],
  record: [20, { timestamp: [253, 'u32', 1], distance: [5, 'u32', 100], speed: [6, 'u16', 1000], hr: [3, 'u8', 1], cadence: [4, 'u8', 1], power: [7, 'u16', 1] }],
  lap: [19, SUMMARY(13, 15, 24, 25, 39)],
  session: [18, { ...SUMMARY(14, 16, 28, 5, 6), firstLap: [25, 'u16', 1], laps: [26, 'u16', 1] }],
  activity: [34, { timestamp: [253, 'u32', 1], timer: [0, 'u32', 1000], sessions: [1, 'u16', 1], type: [2, 'enum', 1], event: [3, 'enum', 1], eventType: [4, 'enum', 1], localTime: [5, 'u32', 1] }],
};

// [sport, sub sport]
const SPORTS = {
  treadmill: [1, 1],      // running, treadmill
  bike: [2, 6],           // cycling, indoor cycling
  rower: [15, 14],        // rowing, indoor rowing
  ski: [4, 25],           // fitness equipment, indoor skiing
  crosstrainer: [4, 15],  // fitness equipment, elliptical
};

const CRC = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];
export function crc16(bytes) {
  let crc = 0;
  for (const b of bytes) for (const nibble of [b & 15, b >> 4]) crc = (crc >> 4) ^ CRC[crc & 15] ^ CRC[nibble];
  return crc;
}

class Writer {
  constructor() { this.bytes = []; }
  int(value, size) { for (let i = 0; i < size; i++) this.bytes.push(Math.floor(value / 256 ** i) % 256); }

  // Writes rows of one message. Fields that no row has are left out of the file.
  message(name, rows) {
    const [number, layout] = MESSAGES[name];
    const local = Object.keys(MESSAGES).indexOf(name);
    const fields = Object.entries(layout).filter(([f]) => rows.some((r) => r[f] !== undefined));
    this.bytes.push(0x40 | local, 0, 0);
    this.int(number, 2);
    this.bytes.push(fields.length);
    for (const [, [num, type]] of fields) this.bytes.push(num, TYPES[type][1], TYPES[type][0]);
    for (const row of rows) {
      this.bytes.push(local);
      for (const [f, [, type, scale]] of fields) {
        const [, size, none] = TYPES[type];
        const v = Math.round(row[f] * scale);
        this.int(v >= 0 && v < (none || 2 ** 32) ? v : none, size); // missing or out of range: "no value"
      }
    }
  }
}

// workout: the result of build(). utcOffset in seconds.
export function encodeFit({ samples, summary }, utcOffset = 0) {
  if (!SPORTS[summary.machine]) throw new Error('Unknown machine type');
  const [sport, subSport] = SPORTS[summary.machine];
  const start = summary.start - FIT_EPOCH, end = start + summary.duration;
  const w = new Writer();
  w.message('fileId', [{ type: 4, manufacturer: 255, product: 0, serial: summary.start, created: start }]); // 255: development
  w.message('event', [{ timestamp: start, event: 0, eventType: 0 }]);
  if (samples.length) w.message('record', samples.map((x) => ({ ...x, timestamp: x.s - FIT_EPOCH })));
  w.message('event', [{ timestamp: end, event: 0, eventType: 4 }]);
  const total = {
    timestamp: end, messageIndex: 0, eventType: 1, startTime: start, elapsed: summary.duration, timer: summary.duration,
    distance: summary.distance, kcal: summary.kcal, avgSpeed: summary.speed?.avg, maxSpeed: summary.speed?.max,
    avgHr: summary.hr?.avg, maxHr: summary.hr?.max, avgCadence: summary.cadence?.avg, maxCadence: summary.cadence?.max,
    avgPower: summary.power?.avg, maxPower: summary.power?.max, sport, subSport,
  };
  w.message('lap', [{ ...total, event: 9, trigger: 7 }]);
  w.message('session', [{ ...total, event: 8, trigger: 0, firstLap: 0, laps: 1 }]);
  w.message('activity', [{ timestamp: end, timer: summary.duration, sessions: 1, type: 0, event: 26, eventType: 1, localTime: end + utcOffset }]);

  const head = new Writer();
  head.bytes.push(14, 0x20);
  head.int(21225, 2);
  head.int(w.bytes.length, 4);
  head.bytes.push(0x2e, 0x46, 0x49, 0x54); // ".FIT"
  head.int(crc16(head.bytes), 2);
  const file = new Writer();
  file.bytes = head.bytes.concat(w.bytes);
  file.int(crc16(file.bytes), 2);
  return Uint8Array.from(file.bytes);
}
