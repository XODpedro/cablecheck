<div align="center">

<img src="build/icon.png" width="96" alt="Cable Check icon">

# Cable Check

**Is your charger or cable lying to you?**<br>
Plug in your laptop and see how much power really gets in. Windows, macOS and Linux.

[Download](https://github.com/XODpedro/cablecheck/releases/latest) · [How it measures](#how-it-measures) · [Build from source](#build-from-source)

</div>

---

## What it does

You bought a 65 W charger, but your laptop charges slowly. Is it the charger, the cable, or the port? Cable Check measures it in 45 seconds and tells you in plain English:

> Your charger says 65 W, but only about 27 W is getting through.<br>
> The cable or the port is probably the bottleneck.

- **Live measurement.** A big live watts number and a small graph while it measures.
- **A clear verdict.** Good, worth a look, or problem found, with the numbers behind it: power into the battery, what the laptop uses for itself, the total from the charger, the share of the charger's rating, charging speed and time to full.
- **How to fix it.** Try another cable (most USB-C cables stop at 3 A, which is 60 W), another port, a port with Power Delivery, or USB-C instead of USB-A.
- **Honest about its limits.** It tells you when a result can't be trusted: battery above 80%, battery full, a charge limit holding the battery, a busy computer, or no battery at all.
- **Battery health.** How much your battery still holds compared to when it was new, and its charge cycles when the system knows them.
- **Copy report.** One click puts the whole result on the clipboard, ready to paste into a chat or a support ticket.
- **Private.** No internet, no account, no admin rights. The window can't even reach the network.

## Screenshots

<table>
<tr>
<td width="50%"><img src="docs/demo-result.png" alt="Result: a 65 W charger delivering only 28 W"></td>
<td width="50%"><img src="docs/windows-full.png" alt="Cable Check on Windows with a full battery"></td>
</tr>
<tr>
<td align="center"><sub>A 65 W charger that only gets 28 W through (sample data)</sub></td>
<td align="center"><sub>Real run on Windows 11: the battery is full, so it asks you to test between 20 and 80%</sub></td>
</tr>
</table>

<p align="center"><img src="docs/demo-mac.png" width="640" alt="On a Mac, Cable Check reads what the charger and cable agreed on"></p>
<p align="center"><sub>On a Mac it reads what the charger and cable actually agreed on (sample data)</sub></p>

## Download

Get the latest version from [Releases](https://github.com/XODpedro/cablecheck/releases/latest):

| System | File |
| --- | --- |
| Windows | `CableCheck-x.y.z-setup.exe` (installer) or `CableCheck-x.y.z-portable.exe` (no install) |
| macOS (Apple Silicon) | `CableCheck-x.y.z-mac-arm64.dmg` |
| macOS (Intel) | `CableCheck-x.y.z-mac-x64.dmg` |
| Linux | `.AppImage` or `.deb` |

**First start**

- **Windows**: the app isn't signed yet, so SmartScreen may say "Windows protected your PC". Click **More info → Run anyway**.
- **macOS**: the app isn't notarized yet, so the first time right-click the app and choose **Open**.

## How to use it

1. Open Cable Check. For the closest result, start with the charger **unplugged** for about 20 seconds: Cable Check measures what your laptop uses on its own.
2. Plug in the charger. The screen changes to **Charger connected**.
3. Pick the number printed on your charger (20, 30, 45, 65, 90, 100 or 140 W, or type another). It's fine if you don't know.
4. Press **Start the test** and leave the laptop alone for 45 seconds.

Test with the battery between **20% and 80%**. Above that, laptops slow down charging on purpose to protect the battery, and every charger looks weak.

## How it measures

The idea is simple: **power from the charger = power into the battery + power the laptop uses for itself**. How much of that each system tells you is different:

| System | What Cable Check reads | How exact |
| --- | --- | --- |
| **macOS** | `ioreg -rn AppleSmartBattery`: battery voltage × current, the charger the Mac agreed on (`AdapterDetails`: watts, volts, amps) and, on Apple silicon, the power coming in from the charger (`PowerTelemetryData`). | The best. The Mac measures the charger's power itself, and knows exactly what the charger and cable agreed on, so a 96 W charger held back to 60 W by a 3 A cable is caught for certain. |
| **Windows** | WMI `root\wmi`: `BatteryStatus` (charge and discharge rate, voltage, remaining capacity, plugged in), `BatteryFullChargedCapacity`, `BatteryStaticData`, `BatteryCycleCount`, and `Win32_Battery`. One PowerShell process runs in the background and prints a reading every 1.5 seconds. | Windows only reports the power going **into the battery**. What the laptop uses for itself is added on top: measured on battery just before you plug in if you did that (about ±3 W), otherwise estimated from how busy the processor is (about ±5 W). The app says which one it used. |
| **Linux** | `/sys/class/power_supply/BAT*` (`power_now`, or `current_now` × `voltage_now`, `status`, `energy_*` or `charge_*`, `cycle_count`) and USB-C Power Delivery sources like `ucsi-source-psy-*` (`voltage_max` × `current_max`) when the kernel has them. | Same as Windows for the total. When a USB-C PD source is listed, the watts the charger offered are shown too. |

**Honest limits**

- A laptop doesn't always take everything a charger offers. A big charger on a small laptop will look "low" even when nothing is wrong. That's why a result between 45% and 65% of the rating is "worth a look", not "problem found".
- Some power turns into heat inside the laptop, so the charger really gives a few watts more than the total shown.
- Some Windows laptops say "charging" but report 0 W. Cable Check then works the power out from how fast the battery fills, which is less exact over 45 seconds.
- On Windows the battery reading can lag a few seconds behind. The first part of each test is skipped and the middle value (median) is used.

## Project layout

Built with [Electron](https://www.electronjs.org/). No other dependencies.

```
src/
  main.js          window, network block, IPC
  preload.js       the bridge the window may use
  battery/
    read.js        reads the battery on Windows, macOS and Linux
    parse.js       turns each system's numbers into one shape
    plist.js       a small parser for macOS property lists
    verdict.js     the verdict, the tips and the copied report
    index.js       reads every 2 s and runs the 45 second test
    fake.js        made-up readings for trying the app without a battery
  ui/              the window
test/              parsing and verdict tests
```

## Build from source

You need [Node.js](https://nodejs.org/) 20 or newer.

```bash
git clone https://github.com/XODpedro/cablecheck.git
cd cablecheck
npm install
npm start          # run it
npm test           # run the tests
npm run dist:win   # or dist:mac / dist:linux
```

No laptop at hand? `CABLECHECK_FAKE=1 npm start` shows made-up readings: a 65 W charger that only gets 27 W through. Other stories: `good`, `mac`, `mac-cable`, `high`, `full`, `held`, `drain`, `unplugged`, `nobattery`. `CABLECHECK_SECONDS=10` makes the test shorter.

Releases are built for every system by GitHub Actions when a version tag is pushed.

## License

[AGPL-3.0](LICENSE). You can use, change and share Cable Check. If you share a changed version, keep the "Made by XODpedro" credit visible in the app (see [NOTICE](NOTICE)).

<div align="center"><sub>Made by <a href="https://github.com/XODpedro">XODpedro</a></sub></div>
