# fosi-audio-ds3-app

A NativeScript + Vue 3 Android app for controlling the **Fosi Audio DS3** USB DAC
over USB OTG, compiled directly to native Kotlin with
[`@nstudio/nativescript-compiler`](https://github.com/nstudio/nativescript-compiler)
(no JavaScript runtime in compiled builds).

## What it does

Plug a Fosi Audio DS3 into an Android phone over USB-C / OTG and the app connects
automatically after Android's USB permission prompt.

| Screen / Tab        | What it does                                                                                                                                                                                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Control**         | Volume (0–60 with high-volume confirmation), Gain, Digital Filter (UAC 2.0), Upsampling (UAC 2.0, firmware ≥ 1.4.9), Game Mode (UAC 1.0), LED toggle, Incoming stream sample rate / DSD status, UAC 1.0 / UAC 2.0 switching with automatic reconnect, and Firmware version. |
| **EQ**              | Global EQ toggle in the ActionBar, preset selection / save / reset, pre-gain, 32-band parametric EQ editor (frequency, gain, Q, filter type), and a live frequency-response chart (UAC 2.0 only).                                                                           |
| **Diagnostic mode** | Tap the Home screen ActionBar repeatedly to unlock **Demo mode** (in-memory simulated DS3 for emulators or testing without hardware), the **USB** descriptor topology viewer, and the **Console** tab (live activity log and raw USB/HID inspection).                       |

## DS3 protocol & hardware notes

- **USB IDs:** Matches the DS3 across observed XMOS and Thesycon IDs
  (`20B1:80D5`, `152A:80D5` in UAC 1.0, and `152A:889B` in UAC 2.0).
- **HID vendor protocol:** Implemented in [`app/devices/ds3-protocol.ts`](app/devices/ds3-protocol.ts)
  (report ID 1, 63-byte packets, `0x77` header). Setters echo back the value the
  hardware actually adopted, and firmware update/reboot commands (`0xA7`–`0xAE`)
  are hard-blocked.
- **Mode exclusivity:** UAC 1.0 exposes Game Mode; UAC 2.0 exposes the 32-band
  EQ, Digital Filter, and Upsampling. Switching UAC mode re-enumerates the DAC
  on USB and the app automatically reconnects when it reappears.
- **Worker threading:** All USB transfers, HID traffic, and hardware-button
  polling run off the UI thread inside [`app/workers/usb-worker.ts`](app/workers/usb-worker.ts),
  driven through a serialized request queue in [`app/usb/worker-client.ts`](app/usb/worker-client.ts).

## Android only, by platform constraint

USB host access requires `android.hardware.usb`. iOS does not expose arbitrary
USB devices to third-party apps, so [`app/usb/backend.ios.ts`](app/usb/backend.ios.ts)
is a stub that reports USB as unavailable. On Android emulators (which lack a
USB host controller), unlock Diagnostic mode on the Home screen and tap **Demo**
to exercise the full UI without hardware.

## Prerequisites

- Node.js 20+
- JDK 17 or 21
- Android SDK (compile/target SDK 35) with `ANDROID_HOME` configured

## Building and running (NativeScript Compiler)

Install dependencies (use `--legacy-peer-deps` while `@nativescript/core` is on
`9.2.0-next.2` alongside `@nstudio/ncharts`):

```bash
npm install --legacy-peer-deps
```

Common scripts in [`package.json`](package.json):

```bash
npm run typecheck          # TypeScript + Vue SFC template check (vue-tsc)
npm run build:android      # Compile to native Kotlin APK via `ns compile android`
npm run build:android:aab  # Compile APK + Android App Bundle (.aab)
npm run android            # Compile, install, and launch on a connected device/emulator
npm run dev:android        # Standard V8 dev build with live reload (`ns run android`)
```

Compiled Android outputs are written to:

- `platforms/compiled/android/build/outputs/apk/release/fosiaudio-release.apk`
- `platforms/compiled/android/build/outputs/bundle/release/fosiaudio-release.aab` (with `--aab`)

Compiler plugin replacements for release builds (`@nativescript/localize` and
`@nstudio/ncharts`) are configured in [`nativescript.config.ts`](nativescript.config.ts).

## Layout

```text
app/
  compat/              release-build shims for @nativescript/localize and @nstudio/ncharts
  components/
    Home.vue           auto-connect / device list / demo entry
    DevicePage.vue     device shell, ActionBar EQ switch, tabs
    panels/            ControlsPanel, EqPanel, TopologyPanel, ConsolePanel
    eq/                EqBandCard, EqPreGainControl, EqPresetControls, EqResponseChart
    ui/                SettingRow, SquareSwitch, native-handles
  composables/         EQ curve, band edit batching, animated disclosure
  devices/
    ds3-protocol.ts    Fosi Audio DS3 HID protocol & typed async controller
    fosi-ds3.ts        DS3 profile, known USB IDs, declarative settings
    ds3-mock.ts        in-memory simulated DS3 for Demo mode
    eq-curve.ts        biquad frequency-response calculation
    types.ts           shared setting & profile types
  i18n/                localization bundles (en, en-AU, en-GB, zh)
  store/
    usb-store.ts       reactive device/settings/reconnect store
    preferences.ts     persisted UI notices
  usb/
    backend.android.ts Android UsbManager enumeration, permissions, transfers
    backend.ios.ts     iOS unavailable stub
    descriptors.ts     USB / UAC / HID descriptor parser
    hid.ts             HID control & interrupt transport
    worker-client.ts   main-thread proxy to the USB worker
    worker-protocol.ts binary-safe worker message encoding
  workers/
    usb-worker.ts      off-UI-thread USB & DS3 session owner
```

## Known constraints

- Leaving the device screen closes the USB session cleanly so Android does not
  leave the device descriptor locked until replugged.
- Switching between a debug-signed test build and a release-signed APK requires
  uninstalling the previous build first because the signing certificates differ.
- `vue` is a devDependency solely so `vue-tsc` can typecheck SFC templates.
