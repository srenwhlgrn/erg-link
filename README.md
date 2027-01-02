# erg-link

Records workouts from Concept2, AssaultBike and AirRunner consoles over Bluetooth and turns them into FIT files.

**Status:** the recorder works with replayed real packets and simulated Bluetooth. It has not been tried on a real machine yet.
`index.html` is the diagnostic page, `record.html` the recorder.
It never writes to a characteristic. Subscribing does set the standard notification switch (descriptor 0x2902), because no data arrives without it.

Plain HTML and JavaScript with no build step. The pages have no dependencies. The tests use Garmin's FIT SDK.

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
npm install && npm test        # needs Node 20 or newer
```

## Test a machine

The steps for each machine are on the page under "Test instructions". Export one file per machine.

## Record a workout

Open `record.html` (`https://srenwhlgrn.github.io/erg-link/record.html`): Connect, Start, train on the machine as usual, Stop, Share FIT file. The app only listens. It never writes to the machine.

- **Heart rate** comes from the machine (strap paired to the console) or from a strap connected to the phone. The two are never mixed.
- **Saving** happens on every packet, in the browser on this device. After a crash the workout is listed as interrupted and can be continued or shared.
- **Dropouts** reconnect automatically. Missing seconds stay missing. The total distance includes what the console counted in the meantime.
- **Distance and calories** count from Start, also when the console is reset during the workout.
- Keep the browser in front. iOS stops web pages in the background.

## Files

| File | Purpose |
|---|---|
| `index.html`, `style.css` | The page |
| `app.js` | Connection, log, markers and export |
| `decode.js` | Packet decoders |
| `record.html`, `record.css`, `record.js` | The recorder page |
| `machines.js` | Which data streams to use, and packet to workout fields |
| `workout.js` | Recording, totals, gaps and heart rate merging. No browser code |
| `fit.js` | FIT file writer. No browser code |
| `link.js`, `store.js` | Bluetooth with reconnect, and storage (browser only) |
| `uuids.js` | Services to request, and names |
| `test/` | Tests with hand-built packets and real captures. FIT files are read back with Garmin's FIT SDK |

## What is known about the consoles

- An [nRF Connect scan of an AirBike Elite](https://forums.trainerday.com/t/connecting-to-assault-airbike-elite/6833) from 2022 shows battery, device information and the Wahoo services `A026EE01`, `EE03` and `EE07`. It shows no FTMS and no Cycling Power. Other models and firmware may differ.
- [qdomyos-zwift](https://github.com/cagnulein/qdomyos-zwift/blob/master/src/devices/truetreadmill/truetreadmill.cpp) reads speed from devices named "ASSAULT TREADMILL" through service `A026EE07`, characteristic `A026E01D`. It lists "ASSAULTRUNNER" devices as FTMS, so both types may exist.
- [Airbike](https://github.com/aprofrudd/Airbike) lists the Assault Bike Pro as FTMS and the AirRunner as Wahoo. For the AirRunner it subscribes to `A026E004` and first writes an unlock command to `A026E002`. qdomyos-zwift does not write anything for its Assault treadmill.
- Rogue's Echo Bike goes blank when an app connects, and [Enter brings the data back](https://help.erg.zone/article/351-echo-bike-how-to-connect). Whether Assault consoles do the same is unknown. The Elite, Pro X and AirRunner guides mention no display setting for it.
- None of this has been checked against our machines.

## Evidence for the packet layouts

| Format | Evidence |
|---|---|
| Treadmill, bike, rower (Fitness Machine) | Published specification. Bike also checked on 61 packets from an AssaultBike Pro X |
| Concept2 PM5 | Published specification only, no real capture yet |
| Assault bike, `A026E01D`, 25 bytes | 61 packets sent together with the standard format by the same Pro X. All fields agree |
| AirRunner, `A026E01D`, 16 bytes | One 6.5 minute run. Time is clear, speed times time matches distance within 1 %. Calories are inferred from the bike layout. Two fields are unknown and not used |

The captures are logs attached to qdomyos-zwift issues [1446](https://github.com/cagnulein/qdomyos-zwift/issues/1446) and [3380](https://github.com/cagnulein/qdomyos-zwift/issues/3380), reduced to packets and relative times. Other lengths or headers are ignored instead of guessed.

No Assault capture contains heart rate from the console, so it is unknown whether these consoles pass it on. The PM5 specification includes it.

## Sources

- UUIDs: [Bluetooth Assigned Numbers](https://bitbucket.org/bluetooth-SIG/public/src/main/assigned_numbers/uuids/)
- Packet layouts: GATT Specification Supplement (2026-12-18) and [Fitness Machine Service 1.0](https://www.bluetooth.com/specifications/specs/fitness-machine-service-1-0/)
- Concept2 UUIDs: [PM Bluetooth Smart Communication Interface Definition 1.30](http://www.concept2.cn/files/pdf/us/monitors/PM5_BluetoothSmartInterfaceDefinition.pdf)
- Wahoo publishes no list of its UUIDs. The page requests the whole block `A026EE01` to `A026EE1F`, which covers every Wahoo service found in the sources above.
- The serial number (0x2A25) is missing on purpose: browsers [block it](https://github.com/WebBluetoothCG/registries/blob/master/gatt_blocklist.txt).
