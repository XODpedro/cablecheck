'use strict';
const assert = require('assert');
const { parseWindows, parseMac, parseLinux } = require('../src/battery/parse');
const { parsePlist } = require('../src/battery/plist');

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok -', name); };

/* ---------------- Windows ---------------- */
test('Windows: charging laptop, one battery', () => {
  const json = '{"status":[{"InstanceName":"ACPI\\\\PNP0C0A\\\\1_0","Active":true,"ChargeRate":18432,"DischargeRate":0,"Voltage":12612,"PowerOnline":true,"Charging":true,"Discharging":false,"RemainingCapacity":24105}],"full":[{"InstanceName":"ACPI\\\\PNP0C0A\\\\1_0","FullChargedCapacity":52310}],"static":[{"InstanceName":"ACPI\\\\PNP0C0A\\\\1_0","DesignedCapacity":57000}],"cycles":[{"InstanceName":"ACPI\\\\PNP0C0A\\\\1_0","CycleCount":212}],"battery":[{"EstimatedChargeRemaining":46,"BatteryStatus":2}]}';
  const r = parseWindows(json);
  assert.strictEqual(r.hasBattery, true);
  assert.strictEqual(r.plugged, true);
  assert.strictEqual(r.charging, true);
  assert.strictEqual(r.batteryW, 18.43);
  assert.strictEqual(r.percent, 46);
  assert.strictEqual(r.nowWh, 24.105);
  assert.strictEqual(r.fullWh, 52.31);
  assert.strictEqual(r.designWh, 57);
  assert.strictEqual(r.cycles, 212);
  assert.strictEqual(r.inputW, null);
  assert.strictEqual(r.full, false);
});

test('Windows: on battery, PowerShell 5.1 array wrapping and single objects', () => {
  const j = {
    status: { value: [{ Active: true, ChargeRate: 0, DischargeRate: 9120, Voltage: 11870, PowerOnline: false, Charging: false, Discharging: true, RemainingCapacity: 30000 }], Count: 1 },
    full: { FullChargedCapacity: 50000 },
    static: [],
    battery: { EstimatedChargeRemaining: 60, BatteryStatus: 1 },
  };
  const r = parseWindows(j);
  assert.strictEqual(r.plugged, false);
  assert.strictEqual(r.charging, false);
  assert.strictEqual(r.batteryW, -9.12);
  assert.strictEqual(r.designWh, null);
  assert.strictEqual(r.cycles, null);
});

test('Windows: plugged in but still draining (charger too weak)', () => {
  const r = parseWindows({ status: [{ Active: true, ChargeRate: 0, DischargeRate: 6200, PowerOnline: true, Charging: false, Discharging: true, RemainingCapacity: 20000 }], battery: [{ EstimatedChargeRemaining: 40, BatteryStatus: 2 }] });
  assert.strictEqual(r.plugged, true);
  assert.strictEqual(r.batteryW, -6.2);
});

test('Windows: two batteries are added up', () => {
  const r = parseWindows({ status: [{ ChargeRate: 10000, DischargeRate: 0, PowerOnline: true, Charging: true, RemainingCapacity: 10000 }, { ChargeRate: 5000, DischargeRate: 0, PowerOnline: true, Charging: true, RemainingCapacity: 12000 }], full: [{ FullChargedCapacity: 23000 }, { FullChargedCapacity: 24000 }], battery: [{ EstimatedChargeRemaining: 47 }] });
  assert.strictEqual(r.batteryW, 15);
  assert.strictEqual(r.nowWh, 22);
  assert.strictEqual(r.fullWh, 47);
});

test('Windows: full battery and desktop PC', () => {
  const full = parseWindows({ status: [{ ChargeRate: 0, DischargeRate: 0, PowerOnline: true, Charging: false, Discharging: false, RemainingCapacity: 52000 }], full: [{ FullChargedCapacity: 52000 }], battery: [{ EstimatedChargeRemaining: 100, BatteryStatus: 3 }] });
  assert.strictEqual(full.full, true);
  assert.strictEqual(full.batteryW, 0);
  const desk = parseWindows('{"status":[],"full":[],"static":[],"cycles":[],"battery":[]}');
  assert.strictEqual(desk.hasBattery, false);
});

/* ---------------- macOS ---------------- */
const APPLE_SILICON = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<array>
	<dict>
		<key>AdapterDetails</key>
		<dict>
			<key>AdapterID</key>
			<integer>0</integer>
			<key>AdapterVoltage</key>
			<integer>20000</integer>
			<key>Current</key>
			<integer>3000</integer>
			<key>Description</key>
			<string>pd charger</string>
			<key>IsWireless</key>
			<false/>
			<key>Name</key>
			<string>60W USB-C Power Adapter</string>
			<key>Watts</key>
			<integer>60</integer>
		</dict>
		<key>AppleRawCurrentCapacity</key>
		<integer>2912</integer>
		<key>AppleRawMaxCapacity</key>
		<integer>4382</integer>
		<key>AppleRawBatteryVoltage</key>
		<integer>12415</integer>
		<key>Amperage</key>
		<integer>3504</integer>
		<key>InstantAmperage</key>
		<integer>3521</integer>
		<key>BatteryInstalled</key>
		<true/>
		<key>CurrentCapacity</key>
		<integer>66</integer>
		<key>MaxCapacity</key>
		<integer>100</integer>
		<key>DesignCapacity</key>
		<integer>4790</integer>
		<key>CycleCount</key>
		<integer>143</integer>
		<key>ExternalConnected</key>
		<true/>
		<key>FullyCharged</key>
		<false/>
		<key>IsCharging</key>
		<true/>
		<key>NominalVoltage</key>
		<integer>11450</integer>
		<key>PowerTelemetryData</key>
		<dict>
			<key>BatteryPower</key>
			<integer>43712</integer>
			<key>SystemPowerIn</key>
			<integer>56120</integer>
			<key>SystemLoad</key>
			<integer>8400</integer>
		</dict>
		<key>Voltage</key>
		<integer>12415</integer>
	</dict>
</array>
</plist>`;

test('plist parser: types, nesting, entities, negative 64-bit numbers', () => {
  const p = parsePlist('<plist><dict><key>a&amp;b</key><string>x &lt; y</string><key>n</key><integer>18446744073709550999</integer><key>r</key><real>1.5</real><key>e</key><dict/><key>l</key><array><true/><false/></array></dict></plist>');
  assert.deepStrictEqual(p, { 'a&b': 'x < y', n: -617, r: 1.5, e: {}, l: [true, false] });
});

test('Mac (Apple silicon): charging from a 60 W charger', () => {
  const r = parseMac(parsePlist(APPLE_SILICON));
  assert.strictEqual(r.hasBattery, true);
  assert.strictEqual(r.plugged, true);
  assert.strictEqual(r.charging, true);
  assert.strictEqual(r.percent, 66);
  assert.strictEqual(r.batteryW, 43.71); // 12.415 V × 3.521 A
  assert.strictEqual(r.inputW, 56.12);
  assert.deepStrictEqual(r.adapter, { watts: 60, volts: 20, amps: 3, name: '60W USB-C Power Adapter', wireless: false });
  assert.strictEqual(r.cycles, 143);
  assert.ok(Math.abs(r.fullWh - 50.17) < 0.05, r.fullWh); // 4382 mAh × 11.45 V
  assert.ok(Math.abs(r.designWh - 54.85) < 0.05, r.designWh);
});

test('Mac (Intel): on battery, amperage written as unsigned 64-bit', () => {
  const xml = `<plist version="1.0"><array><dict>
    <key>Amperage</key><integer>18446744073709550616</integer>
    <key>Voltage</key><integer>11400</integer>
    <key>CurrentCapacity</key><integer>3000</integer>
    <key>MaxCapacity</key><integer>5000</integer>
    <key>DesignCapacity</key><integer>6000</integer>
    <key>ExternalConnected</key><false/>
    <key>IsCharging</key><false/>
    <key>FullyCharged</key><false/>
    <key>CycleCount</key><integer>512</integer>
  </dict></array></plist>`;
  const r = parseMac(parsePlist(xml));
  assert.strictEqual(r.plugged, false);
  assert.strictEqual(r.batteryW, -11.4); // -1000 mA × 11.4 V
  assert.strictEqual(r.percent, 60);
  assert.strictEqual(r.adapter, null);
  assert.strictEqual(r.inputW, null);
  assert.strictEqual(r.cycles, 512);
});

test('Mac: no battery (desktop Mac gives an empty array)', () => {
  const r = parseMac(parsePlist('<plist version="1.0"><array/></plist>'));
  assert.strictEqual(r.hasBattery, false);
});

/* ---------------- Linux ---------------- */
test('Linux: power_now and a USB-C Power Delivery source', () => {
  const r = parseLinux({
    AC: { type: 'Mains', online: '0' },
    BAT0: { type: 'Battery', status: 'Charging', power_now: '21430000', voltage_now: '12650000', energy_now: '23100000', energy_full: '50200000', energy_full_design: '57000000', capacity: '46', cycle_count: '0' },
    'ucsi-source-psy-USBC000:001': { type: 'USB', online: '1', voltage_max: '20000000', current_max: '3250000', usb_type: 'C [PD] PD_PPS' },
    'ucsi-source-psy-USBC000:002': { type: 'USB', online: '0', voltage_max: '5000000', current_max: '0' },
  });
  assert.strictEqual(r.plugged, true);
  assert.strictEqual(r.charging, true);
  assert.strictEqual(r.batteryW, 21.43);
  assert.strictEqual(r.percent, 46);
  assert.strictEqual(r.fullWh, 50.2);
  assert.strictEqual(r.designWh, 57);
  assert.strictEqual(r.cycles, null);
  assert.deepStrictEqual(r.adapter, { watts: 65, volts: 20, amps: 3.25, name: 'USB-C', wireless: false });
});

test('Linux: current_now × voltage_now and charge_* in µAh, discharging', () => {
  const r = parseLinux({
    ADP1: { type: 'Mains', online: '0' },
    BAT1: { type: 'Battery', status: 'Discharging', current_now: '800000', voltage_now: '11500000', voltage_min_design: '11400000', charge_now: '2000000', charge_full: '4000000', charge_full_design: '4500000', capacity: '50', cycle_count: '301' },
    hidpp_battery_0: { type: 'Battery', scope: 'Device', status: 'Discharging', capacity: '20' }, // a wireless mouse
  });
  assert.strictEqual(r.plugged, false);
  assert.strictEqual(r.batteryW, -9.2);
  assert.strictEqual(r.fullWh, 45.6);
  assert.strictEqual(r.designWh, 51.3);
  assert.strictEqual(r.percent, 50);
  assert.strictEqual(r.cycles, 301);
});

test('Linux: desktop without battery', () => {
  const r = parseLinux({ AC: { type: 'Mains', online: '1' } });
  assert.strictEqual(r.hasBattery, false);
  assert.strictEqual(r.plugged, true);
});

console.log(`\n${n} parse tests passed`);
