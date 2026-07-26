# fosi-audio

A NativeScript + Vue 3 app that enumerates attached USB devices and changes the
settings a USB DAC exposes — built for the **Fosi Audio DS3**, but it works on any
USB Audio Class device.

## What it actually does

Three screens:

| Screen | What it does |
| --- | --- |
| **Device list** | Enumerates attached USB devices, shows VID/PID and interface classes, requests Android's per-device access permission. |
| **Controls** | Volume, mute, tone and routing controls, each discovered from the device's own descriptors and driven with standard USB Audio Class requests. |
| **Topology** | The full parsed descriptor tree: interfaces, endpoints, feature units and their per-channel control bitmaps, clock sources, stream formats, HID interfaces. Optional raw hex. |
| **Console** | A raw control-transfer builder, HID report descriptor fetch/summary, and feature-report get/set — the tools for working out an undocumented vendor protocol. |

## Honest scope

**Volume, mute and tone controls are real and spec-based.** Every USB DAC is a USB
Audio Class device. Its Feature Units advertise, per channel, exactly which
controls it supports, and the class spec defines how to read and write them:

```
bmRequestType = class | interface (| IN for reads)
bRequest      = SET_CUR / GET_CUR (UAC1) or CUR / RANGE (UAC2)
wValue        = control selector << 8 | channel number
wIndex        = entity ID << 8 | AudioControl interface number
```

The app parses the descriptors, asks the device for its own min/max/resolution,
and builds a slider or switch per control it finds. No device-specific knowledge
is involved, and nothing is guessed.

**The DS3 is `20B1:80D5`, an XMOS xcore design.** VID `0x20B1` is XMOS Ltd, so it
runs a variant of XMOS's USB Audio reference firmware — the silicon behind a large
share of consumer DACs. Practically: expect USB Audio Class 2.0, a programmable
clock source, and Feature Units for volume and mute, all of which the app
discovers and drives with no device-specific code. The IDs are wired into
`KNOWN_IDS` and the attach filter, so the profile matches with full confidence.

**There is still no verified vendor protocol for it.** Fosi publishes none, and
none has been confirmed here. Anything outside the audio class — gain switch,
filter modes, indicator behaviour — is either physical-only or undocumented. So
[`app/devices/fosi-ds3.ts`](app/devices/fosi-ds3.ts) ships **zero invented vendor
commands**; the Console tab gives you safe read-only probing instead, and the
profile documents where to put what you confirm.

> **DFU hazard.** XMOS's reference firmware implements firmware upgrade as *vendor*
> control requests on the AudioControl interface, in the `0xF0`–`0xF5` bRequest
> range: device reset, revert-to-factory, enter/leave DFU. That is characteristic
> of XMOS designs rather than confirmed for this unit, but treat it as real — a
> blind vendor sweep on interface 0 can drop the DAC into DFU mode or wipe its
> firmware. **The Console refuses that request range.** Class requests to Feature
> Units, and HID reads, carry no such risk.

## Android only, by platform constraint

USB host access needs `android.hardware.usb`. iOS gives apps no route to
arbitrary USB devices — `ExternalAccessory` only reaches MFi-licensed hardware —
so [`app/usb/backend.ios.ts`](app/usb/backend.ios.ts) is a stub that reports USB
as unavailable rather than silently failing. The app builds and runs on iOS; it
just cannot talk to a DAC there.

You need a phone with **USB OTG** support and an OTG adapter. Emulators have no
USB host controller, so the app correctly reports USB as unavailable there.

## Running it

```bash
npm install
npm run android        # device or emulator
npm run build:android  # APK only
npm run typecheck      # tsc + Vue SFC templates via vue-tsc
```

Plug the DAC in via OTG and tap **Scan**. Android shows a permission dialog the
first time; accepting it also grants access when the device is attached later,
because the manifest declares a `USB_DEVICE_ATTACHED` intent filter.

### Why `npm run android` and not `ns run android`

On Windows the NativeScript CLI builds each plugin's Android artifacts by
spawning `gradlew.bat` from the plugin's temporary directory without qualifying
the path, so the build dies with:

```
'gradlew.bat' is not recognized as an internal or external command
Failed to build plugin @nativescript/core
```

[`tools/ns.mjs`](tools/ns.mjs) passes `--gradlePath` with the absolute path of the
wrapper the CLI generates in `platforms/android`, adding the platform first if
needed. On macOS and Linux it forwards straight through. `ns run android` works
fine there.

## Layout

```
app/
  usb/                 platform-agnostic USB host layer
    types.ts           the interfaces everything above this line talks to
    backend.android.ts UsbManager: enumerate, permissions, transfers
    backend.ios.ts     honest "not available here" stub
    descriptors.ts     descriptor parser: standard + UAC1/UAC2 + HID
    audio.ts           USB Audio Class control client
    hid.ts             HID reports over control transfers and interrupt endpoints
    constants.ts       USB / UAC / HID spec constants
    bytes.ts           signed-Java-byte plumbing, hex parsing
  devices/
    types.ts           declarative settings model
    uac-settings.ts    controls built from a device's own descriptors
    fosi-ds3.ts        DS3 profile - read the header before adding commands
    index.ts           profile registry, pinning, settings assembly
  store/usb-store.ts   reactive state; all USB errors funnel into its log
  components/          Vue 3 SFCs (device list, controls, topology, console)
```

The layering is deliberate: the UI contains no protocol knowledge, and adding a
control means adding a descriptor in `devices/`, not touching a component.

### A note on threading

Control transfers run on the UI thread. That is fine for the few-byte, few-
millisecond class requests this app makes, and the timeouts are short so a wedged
device cannot hang the app for long. Anything needing sustained bulk throughput
belongs on a worker.

## Probing for a vendor protocol

1. **Topology tab** — if a HID interface is listed, that is where a vendor
   protocol would live.
2. **Console tab** — fetch the HID report descriptor to see which report IDs and
   payload sizes exist, then read Feature reports. Reads are safe.
3. Change a setting physically and watch which report bytes move.
4. Add the confirmed command to `VENDOR_SETTINGS` in `app/devices/fosi-ds3.ts`
   with `verified: true`.

Write transfers to an unknown vendor request are the one genuinely dangerous
thing this app can do. The Console marks them in red and says so.

## Known constraints

- Android's audio HAL usually holds the DAC's audio interfaces. The app claims
  them with `force` (detaching the kernel driver) and falls back to endpoint-zero
  transfers, which normally work anyway. If a write is rejected, stop playback
  and retry.
- The session is closed when you leave the device screen. Holding an Android USB
  file descriptor open in the background leaves the device unopenable until it is
  replugged.
- `vue` is a devDependency purely so `vue-tsc` can typecheck SFC templates;
  NativeScript's webpack config aliases `vue` to `nativescript-vue`, so it never
  reaches the bundle.
