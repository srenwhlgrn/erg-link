# erg-link

Personal web app for recording Assault Fitness AirRunner and AssaultBike workouts over Bluetooth.

**Status: phase 1.** This is a diagnostic page that shows and logs what the consoles send. It does not record workouts yet.
It never writes to a characteristic. Subscribing does set the standard notification switch (descriptor 0x2902), because no data arrives without it.

Plain HTML and JavaScript, with no dependencies and no build step.

## Deploy to GitHub Pages

1. Make the repository public (Settings › General › Danger Zone). Pages needs this on a free plan.
2. Push to `main`.
3. In the repository: Settings › Pages › Deploy from a branch › `main`, folder `/ (root)` › Save.
4. After a minute or so, open `https://srenwhlgrn.github.io/erg-link/` in Bluefy (iPhone) or Chrome (Windows).

Do not commit exported logs to a public repository without checking them. They contain the console's Bluetooth name, which includes an ID number.

## Run locally

Web Bluetooth also works on `localhost`:

```
python -m http.server 8000     # then open http://localhost:8000 in Chrome
npm test                       # decoder tests, needs Node 20 or newer
```

## Test a machine

The steps for each machine are on the page under "Test instructions". Export one file per machine.

## Files

| File | Purpose |
|---|---|
| `index.html`, `style.css` | The page |
| `app.js` | Connection, log, markers and export |
| `decode.js` | Decoders for published Bluetooth formats |
| `uuids.js` | Services to request, and names |
| `test/` | Decoder tests with hand-built packets |

## What is known about the consoles

- An [nRF Connect scan of an AirBike Elite](https://forums.trainerday.com/t/connecting-to-assault-airbike-elite/6833) from 2022 shows battery, device information and the Wahoo services `A026EE01`, `EE03` and `EE07`. It shows no FTMS and no Cycling Power. Other models and firmware may differ.
- [qdomyos-zwift](https://github.com/cagnulein/qdomyos-zwift/blob/master/src/devices/truetreadmill/truetreadmill.cpp) reads speed from devices named "ASSAULT TREADMILL" through service `A026EE07`, characteristic `A026E01D`. It lists "ASSAULTRUNNER" devices as FTMS, so both types may exist.
- [Airbike](https://github.com/aprofrudd/Airbike) lists the Assault Bike Pro as FTMS and the AirRunner as Wahoo. For the AirRunner it subscribes to `A026E004` and first writes an unlock command to `A026E002`. qdomyos-zwift does not write anything for its Assault treadmill.
- Rogue's Echo Bike goes blank when an app connects, and [Enter brings the data back](https://help.erg.zone/article/351-echo-bike-how-to-connect). Whether Assault consoles do the same is unknown. The Elite, Pro X and AirRunner guides mention no display setting for it.
- None of this has been checked against our machines. The page shows Wahoo data as raw hex and does not interpret it.

## Sources

- UUIDs: [Bluetooth Assigned Numbers](https://bitbucket.org/bluetooth-SIG/public/src/main/assigned_numbers/uuids/)
- Packet layouts: GATT Specification Supplement (2026-12-18) and [Fitness Machine Service 1.0](https://www.bluetooth.com/specifications/specs/fitness-machine-service-1-0/)
- Concept2 UUIDs: [PM Bluetooth Smart Communication Interface Definition 1.30](http://www.concept2.cn/files/pdf/us/monitors/PM5_BluetoothSmartInterfaceDefinition.pdf)
- Wahoo publishes no list of its UUIDs. The page requests the whole block `A026EE01` to `A026EE1F`, which covers every Wahoo service found in the sources above.
- The serial number (0x2A25) is missing on purpose: browsers [block it](https://github.com/WebBluetoothCG/registries/blob/master/gatt_blocklist.txt).
