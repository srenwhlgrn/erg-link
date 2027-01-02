// One Bluetooth connection that only listens, and reconnects by itself until disconnect() is called.
const TIMEOUT = 10000, CONNECT_TIMEOUT = 20000, RETRY = [1000, 2000, 5000];

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

// Bluetooth calls can hang forever, especially on iOS.
function within(promise, ms, what) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${what} timed out`), { timeout: true })), ms);
  })]).finally(() => clearTimeout(timer));
}

export class Link {
  // profiles: best first. onData(characteristicUuid, dataView, profileId), onState(state, detail).
  constructor({ profiles, onData, onState }) { Object.assign(this, { profiles, onData, onState }); this.run = 0; }

  // Needs a tap. Shows the browser's device picker.
  async choose(options) {
    const device = await navigator.bluetooth.requestDevice(options);
    this.disconnect();
    this.device = device;
    this.profile = null;
    this.keepConnected(++this.run);
  }

  disconnect() {
    this.run++;
    this.device?.gatt.disconnect();
    this.device = null;
    this.onState('off');
  }

  async keepConnected(run) {
    const { device } = this;
    for (let tries = 0; run === this.run;) {
      this.onState(tries || this.profile ? 'reconnecting' : 'connecting', device.name);
      try {
        const lost = new Promise((r) => { device.addEventListener('gattserverdisconnected', r, { once: true }); });
        await this.open(device, run);
        if (run !== this.run) return;
        tries = 0;
        this.onState('on', device.name);
        await lost;
      } catch (e) {
        if (run !== this.run) return;
        device.gatt.disconnect();
        if (e.fatal) { this.disconnect(); this.onState('failed', e.message); return; }
      }
      if (run === this.run) await sleep(RETRY[Math.min(tries++, RETRY.length - 1)]);
    }
  }

  async open(device, run) {
    const server = await within(device.gatt.connect(), CONNECT_TIMEOUT, 'Connection');
    // After a dropout, stay with the same format: another one may count distance differently.
    const wanted = this.profile ? [this.profile] : this.profiles;
    for (const profile of wanted) {
      let service;
      try { service = await within(server.getPrimaryService(profile.service), TIMEOUT, 'Service'); } catch (e) {
        if (!server.connected || e.timeout) throw e;
        continue; // not on this device
      }
      const found = (await within(service.getCharacteristics(), TIMEOUT, 'Characteristics'))
        .filter((c) => profile.characteristics.includes(c.uuid) && (c.properties.notify || c.properties.indicate));
      if (!found.length) continue;
      for (const c of found) {
        c.addEventListener('characteristicvaluechanged', (e) => {
          if (run === this.run) this.onData(c.uuid, e.target.value, profile.id);
        });
        await within(c.startNotifications(), TIMEOUT, 'Subscribe');
      }
      this.profile = profile;
      return;
    }
    if (this.profile) throw new Error('Data stream missing after reconnect');
    throw Object.assign(new Error('This device sends no workout data the app can read.'), { fatal: true });
  }
}
