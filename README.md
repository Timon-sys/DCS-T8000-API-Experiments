# D-Link DCS-T8000: teardown, root, and full local control 😈

The DCS-T8000 is a small 720p indoor camera, a D-Link rebranded by Telekom in
Germany as the "SmartHome Kamera Innen Basic". It is end of life, and its
firmware was only ever distributed through Telekom, so there is no download
anywhere. The official setup goes through the Telekom SmartHome app, but the
camera joins Wi-Fi on its own over WPS (a short ~1s press of the button, then
press WPS on the router), which is how mine got on the network.
It does not need a hub to run like this. This repo is what came out of taking one
apart and making it do what I want on my own network, with no cloud: a root
shell, a telnet login that survives reboots, the full local HTTP API, hardware
day/night control, and an in-camera 90 degree rotation that no app or API
exposes.

Everything here was verified on real units. All MACs, IP addresses and passwords
in this document are placeholders. Do this only on hardware you own.

<img src="images/camera-front.jpg" alt="DCS-T8000 front" height="360"> <img src="images/camera-back.jpg" alt="DCS-T8000 back" height="360">

**Contents**

- [Part 1: rooting the camera](#part-1-rooting-the-camera) (the story)
  - [What is inside](#what-is-inside)
  - [The locked bootloader](#the-locked-bootloader)
  - [Reading the flash](#reading-the-flash)
  - [How the root password is made](#how-the-root-password-is-made)
  - [A shell, then telnet that survives reboots](#a-shell-then-telnet-that-survives-reboots)
  - [Under the hood](#under-the-hood)
- [Part 2: properties and commands](#part-2-properties-and-commands) (reference)
  - [HTTP API](#http-api-nipca-v197)
  - [Console and shell commands](#console-and-shell-commands)
  - [Browser control panel](#browser-control-panel)

---

# Part 1: rooting the camera

## What is inside

<img src="images/board.jpg" alt="DCS-T8000 main board" width="420">

Opening the case and reading the boot log off the serial console gives the full
parts list (the complete capture, with my SSID/MAC/IP redacted, is in
[`boot.log`](boot.log)):

- **SoC:** Realtek RTS3901L. This is a MIPS part (little-endian, rlx / rx5281
  core, built with Realtek's RSDK toolchain), not ARM. 64 MiB DRAM.
- **Wi-Fi and Bluetooth:** RTL8723BU, 802.11n + BT 4.0, on an internal USB bus.
- **Flash:** Winbond W25Q128FV, 16 MiB SPI NOR in a SOIC-8 package.
- **Sensor:** OmniVision OV9732, 720p, with a mechanical IR-cut filter and IR LEDs.
- **Software:** U-Boot 2014.01, Linux 3.10, BusyBox 1.22.1, all built in 2017.
  The video path is a Hantro H1 (hx280) H.264 encoder fed by Realtek's ISP.

<img src="images/board-wifi.jpg" alt="The RTL8723BU Wi-Fi and Bluetooth module next to the RTS3901L SoC" width="420">

<img src="images/front-daughterboard.jpg" alt="The front daughterboard: ambient-light sensor and microphone, with the lens barrel at right" width="420">

The console is a UART on the board, `ttyS1`, 57600 8N1. There are four pads,
from the inside of the board outward: GND, RX, TX, 3V3. The micro-USB is 5 V
power only. The case has four holes in the bottom that line up with those pads,
so you can reach the console without opening anything (see the persistent telnet
section).

<img src="images/uart-pads.jpg" alt="UART pads and case holes" width="420">

<img src="images/connector.jpg" alt="Bottom cap: the WPS button, micro-USB power, and the 4-pin UART header" width="420">

## The locked bootloader

The usual way in is to interrupt U-Boot and boot with `init=/bin/sh`. That is not
possible here. The autoboot does count down (`Press ESC to abort autoboot in 3
seconds` in the log), but the key-abort is disabled, so nothing you send during
those 3 seconds is accepted and holding keys on the line does nothing. There is
no U-Boot prompt to reach.

So the login has to be the real one, and that means getting the root password.
The firmware sets a genuine, non-blank password at boot (an empty password gives
"Login incorrect"), and it is not the empty password used by the web admin
account. The question became: where does that password come from.

## Reading the flash

With no firmware download and no bootloader prompt, the device itself is the only
source. I read the 16 MiB SPI flash directly:

- A CH341A USB programmer and a SOIC-8 clip on the W25Q128.
- The chip reads in-circuit: clip it on with the camera powered off, and the
  programmer powers just the flash chip.
- flashrom no longer ships a Windows build, so this ran under WSL with the USB
  device forwarded in by `usbipd`.

<img src="images/flash-dump.jpg" alt="CH341A programmer and a SOIC-8 clip reading the flash in-circuit" width="420">

<img src="images/flash.jpg" alt="The Winbond W25Q128 flash and the JP2 serial pads on the board" width="420">

```sh
flashrom -p ch341a_spi             # should report: Found Winbond W25Q128.V
flashrom -p ch341a_spi -r dump.bin
```

The flash holds nine partitions. The ones that matter:

| mtd | offset   | size  | name     | notes                           |
|-----|----------|-------|----------|---------------------------------|
| 1   | 0x40000  | 128 K | pib      | per-device factory data         |
| 2   | 0x60000  | 1 M   | userdata | writable, used for the boot hook|
| 8   | 0x4E0000 | 11 M  | rootfs   | SquashFS, read only             |

Carve and unpack the root filesystem:

```sh
dd if=dump.bin of=rootfs.sqfs bs=64k skip=78 count=176   # 0x4E0000, 11 MiB
unsquashfs -d rootfs rootfs.sqfs
```

There is no `/etc/shadow` on disk. The system builds `/etc/passwd` in RAM at
boot, which is exactly what sets the password we are after.

## How the root password is made

At boot, `dbd.sh` runs a small stripped MIPS binary, `/bin/console_secure`, and
that binary sets the root password. You can watch it happen in the
[`boot.log`](boot.log): `Startting dbd... Password for 'root' changed`. The Realtek rlx core will not run under
qemu-user (it faults on an illegal instruction on every CPU model), so I read the
logic statically with `objdump` instead. It computes:

```
input    = FactoryPassword + "+" + MacAddress + "\n"
digest   = md5_hex(input)                 # 32 lowercase hex chars
password = digest[0:3] + digest[27:32]    # first 3 and last 5 hex chars
```

Both inputs come out of the `pib` factory partition through `libpib`:

- `MacAddress` is formatted uppercase with colons, `%02X:%02X:%02X:%02X:%02X:%02X`.
- `FactoryPassword` is **empty** on this unit, so the input is just `+<MAC>\n`.
  The binary has a branch that would prepend a factory password for some builds,
  but on this one the pib field is blank. I have not confirmed which builds fill
  it, so treat that part as my reading of the code, not an established fact.

So the console root password is eight hex characters, derived from nothing but
the MAC address. A reference implementation is in
[`derive_password.py`](derive_password.py):

```python
import hashlib
mac = "AA:BB:CC:DD:EE:FF"     # pibinfo MacAddress, uppercase, colon separated
fp  = ""                      # FactoryPassword, empty on the D-Link build
h   = hashlib.md5((fp + "+" + mac + "\n").encode()).hexdigest()
print(h[0:3] + h[27:32])
```

One catch worth knowing: the MAC the hash uses is the one stored in `pib`, which
on some units is not the same as the MAC the network stack and the web API
report. If the derived password does not work, do not keep guessing. You already
have the flash dump, so read the real `MacAddress` out of the `pib` partition and
recompute from that. (Once you do have a shell, `pibinfo MacAddress` prints the
same value.)

Log in on the UART console as `root` with the eight-character result.

## A shell, then telnet that survives reboots

You do not even have to open the case for this. The four holes in the bottom line
up with the UART pads, so four pogo pins poked through reach the console. That is
fine on the bench, but a camera on a cable is still not how I want to use them.

My first idea was a small ESP-01S wired to the UART pads as a Wi-Fi to serial
bridge, so I could open a shell over the LAN with no cable attached. That worked.
Then came the better idea: have the camera start telnet by itself on every boot,
so no extra hardware is needed at all.

<img src="images/esp01s.jpg" alt="An ESP-01S wired to the UART as a Wi-Fi to serial bridge" width="420">

The rootfs is read-only SquashFS, so you cannot drop a startup script into
`/etc`. The firmware gives you a clean hook anyway: `network_services.sh` runs
this at boot:

```sh
[ -x "/opt/opt.local" ] && /opt/opt.local start
```

`/opt` is the writable `userdata` partition (mtd2). Put an `opt.local` there and
it runs on every normal boot, with the rest of the firmware untouched:

```sh
#!/bin/sh
case "$1" in
  start)
    echo "root:password" | /bin/busybox chpasswd   # set your own
    pidof telnetd >/dev/null 2>&1 || /bin/busybox telnetd
    ;;
esac
```

[`build_userdata.sh`](build_userdata.sh) packs that into a 1 MiB SquashFS image
that matches the stock partition layout. You write it two ways:

- **With the programmer**, writing only the userdata region so the rest of the
  chip is never touched: `flashrom -p ch341a_spi -l layout.txt -i userdata -w image.bin`.
- **Over the UART, no programmer**, once you already have a shell. The firmware
  can flash its own partition. Copy the image across (base64 over the link, or
  `wget` from a PC), check its md5, then `flashcp -v userdata.sqfs /dev/mtd2` and
  reboot. This is the clean way for every unit after the first, because you never
  need to open the case or touch the clip again.

After reboot, `telnet <CAM>` is up with the login you set. telnet is plaintext
and there is no SSH on this firmware (no dropbear, only BusyBox telnetd), so use
it only on a network you trust.

BusyBox on this build is cut down. `base64` is the `base64 de 'string'` form, not
`base64 -d`, so decode with `openssl enc -base64 -d`, and `tr`, `cut`, `sort`,
`strings`, `seq` and `nc` are all absent.

## Under the hood

With a root shell you can see what the camera is doing and change things the app
and the HTTP API never touch. A few of the findings:

**The running processes.** Everything runs as root: the video daemon `vcd`, the
audio daemon `acd`, two `rtspd` instances (ports 554 and 8000), `lighttpd` for
the HTTP API, `orthrus` for UPnP/SSDP, `dbd` for the config database, plus
`watchDog`, `wpa_supplicant` and two mDNS stacks. With no Telekom app or cloud
present, `netstat` shows no established outbound connections. On a plain network
the camera does not call home.

**The config is a database, not files.** There are no plaintext config files on
the live filesystem. Settings live in `dbd`'s binary store in the `db`
partition, read and written with a `tdb` tool. That matters for the next part.

**Past the encoder caps.** The web API hard-validates the encoder: bitrate only
256, 512 or 1024 kbps, framerate only 10/15/20/30. Writing the config database
directly with `tdb` and restarting the A/V daemons bypasses the validation. The
Hantro H1 holds 30 fps well past 12 Mbps; the real ceiling is the single MIPS
core running `rtspd`, which saturates around 12.6 Mbps over TCP per viewer. One
gotcha: the DMA pool fragments after three or four encoder restarts per boot and
then will not allocate its 1.4 MB buffer, so only a power cycle recovers it.
Plan each experiment to cost one restart.

**Day and night are three separate controls.** On the stock firmware, "night" is
one welded macro: IR-cut filter swings out, IR LEDs on, picture goes mono. From a
shell all three turn out to be separate controls:

- The **IR-cut filter** is an H-bridge on ISP GPIO 3 and 7, driven by a vendor
  command through `/dev/rtscamctrl`. (3,7) = (0,1) pulls it in, (1,0) pushes it
  out.
- The **IR LEDs** are PWM channel 3, a single enable write to `0x188200c0`.
- **Colour vs mono** is a one-byte ISP vendor command (0x0A08), independent of
  both of the above.

Setting them by hand gets you the state the firmware never offers: a colour
picture with the filter in place and the IR LEDs lit.

**In-camera hardware rotation, built in and off by default.** For a sideways
mount I wanted the H.264 stream rotated 90 degrees in the camera, at zero CPU
cost. The Hantro H1
can do this in hardware, and the firmware has the whole feature built in. It just
defaults to off and nothing ever turns it on. The encoder setup function in
`librtstream` reads a rotation value from its context, and when it is nonzero it
both swaps width and height (to 720x1280) and passes the rotation into
`H264EncSetPreProcessing`, which reaches the ASIC. Forcing that value to 1 (an
8-byte change at two call sites in the library, carried in the userdata image so
it reloads at boot) gives a permanent hardware-rotated stream with no transcoding
and no extra CPU load.

One trap on the way to making it stick: the boot hook first restarted both the
video and the audio daemon together so they would pick up the patched library,
and that pinned the stream at 1 fps and broke the streamer (only the keyframe and
one P-frame per second reached `rtspd`). Restarting only `vcd`, and leaving the
stock `acd` alone, fixed it and gave a clean rotated feed at the full frame rate.

All of the shell-side commands for the above are in the
[console reference](#console-and-shell-commands) below.

---

# Part 2: properties and commands

## HTTP API (NIPCA v1.9.7)

Every endpoint and value below was read back from the camera itself, not copied
from generic D-Link documentation. `config/stream_info.cgi` and
`config/sensor_info.cgi` return the authoritative value ranges straight out of
the firmware.

```
http://admin:@<CAM>/<path>?<param>=<value>&<param>=<value>
```

- **Auth:** user `admin`, **empty password** (`admin:` becomes `admin:@` in a
  URL). Basic auth.
- **Convention:** call an endpoint **without** parameters to **read** current
  values; add parameters to **write**. Multiple parameters per request are fine.
- The IP may be DHCP and can change. I paired it over WPS: a short ~1s press of
  the button puts the camera into WPS mode, then match it on the router. Hold
  the same button ~10s and it factory resets instead (the label reads
  "1s WPS / 10s RESET"), so keep the press brief.
- Fixed sensor: **1280x720, H.264 only**, one video profile (`profileid=1`).
  There is only the one profile; selecting any other profile crashes the video
  daemon.

### Endpoint index

| Endpoint | Purpose |
|---|---|
| `common/info.cgi` | Device model, MAC, feature flags |
| `config/stream_info.cgi` | Full capability list (authoritative value ranges) |
| `config/video.cgi` | Bitrate / framerate / quality / GOP |
| `config/sensor.cgi` | Image tuning (brightness ... mirror/flip) |
| `config/icr.cgi` | Day/Night, IR LEDs |
| `config/timestamp.cgi` | On-image clock/label overlay |
| `config/led.cgi` | Front status LED |
| `config/motion.cgi` | Motion detection |
| `config/datetime.cgi` | Clock / NTP |
| `config/wireless.cgi` | Wi-Fi client config |
| `config/wlansurvey.cgi` | Wi-Fi scan |
| `config/rtspurl.cgi` | RTSP URL info |
| `config/mic.cgi` | Microphone enable + volume |
| `config/irled.cgi` | IR LED on/off (independent of `icr`) |
| `config/camera_info.cgi` | Camera name / location |
| `config/sensor_info.cgi` | Authoritative value ranges for `sensor.cgi` |
| `config/wlansignal.cgi` | Current Wi-Fi signal quality |
| `config/notify_stream.cgi` | Live status feed: motion, audio, IR, mic |
| `config/user_mod.cgi` | Account modify (write-only) |
| `users/verify.cgi` | Group of the authenticated user |
| `config/system_reboot.cgi` | Reboot the camera |
| `config/system_reset.cgi` | Factory reset |
| `config/firmwareupgrade.cgi` | Firmware upload |
| `image/jpeg.cgi` | JPEG snapshot |
| `video/ACVS-H264.cgi`, `audio/ACAS*.cgi` | Raw A/V streams |

### Device and capabilities

```
common/info.cgi          # model, name=DCS-T8000, brand, version 1.00/07, hw A,
                         # nipca 1.9.7, macaddr, feature flags
config/stream_info.cgi   # every valid encoder/audio value in one response
```

Feature flags (this model): `icr=yes ir=yes mic=yes wireless=yes`,
`pir=no speaker=no videoout=no td=no`.

### Video: `config/video.cgi`

Bitrate, framerate and quality. Always pass `profileid=1`.

```
Read:   config/video.cgi?profileid=1
Write:  config/video.cgi?profileid=1&qualitymode=CBR&bitrate=1024&framerate=30
```

| Param | Values | Notes |
|---|---|---|
| `profileid` | `1` | Required |
| `codec` | `H264` | Fixed |
| `resolution` | `1280x720` | Fixed |
| `framerate` | `10` `15` `20` `30` | fps |
| `qualitymode` | `CBR` / `Fixquality` | selects which quality field is active |
| `bitrate` | `256` `512` `1024` | kbps, **CBR only** |
| `quality` | `55` `65` `75` `85` `95` | **Fixquality only** (replaces `bitrate`) |
| `goplength` | `1`-`60` | keyframe interval in frames (**hard-capped at 60**) |

- In `CBR` the response exposes `bitrate`; switching to `Fixquality` swaps it for
  `quality`. Set the mode and its matching value together.
- **CBR** = fixed bitrate, variable quality. **Fixquality** = fixed quality,
  variable bitrate.
- To go past these caps, see the `tdb` route in the console reference below.

### Image: `config/sensor.cgi`

Picture tuning. Writes do **not** restart the encoder, so the stream stays up.

```
Read:   config/sensor.cgi
Write:  config/sensor.cgi?brightness=50&sharpness=40
```

| Param | Allowed values |
|---|---|
| `brightness` | 0-100, **step 5** |
| `contrast` | 0-100, **step 5** |
| `saturation` | 0-100, **step 10** |
| `sharpness` | 0-100, **step 20** (0/20/40/60/80/100) |
| `maxexposuretime` | `30` `15` `10` `7.5` `3.75` |
| `flicker` | `auto` `50` `60`, mains anti-banding (Hz) |
| `mirror` | `on` / `off` (horizontal) |
| `flip` | `on` / `off` (vertical, ceiling mount) |
| `color` | `yes` / `no` (`no` = black and white) |

Off-grid values return **HTTP 400**. Defaults: `50/50/50/40`,
`maxexposuretime=30`, `flicker=50`, `mirror/flip=off`, `color=yes`. The `flicker`
field is mains-light banding, unrelated to the codec quality swing.

### Day / Night: `config/icr.cgi`

```
config/icr.cgi                     # read: mode, night_irled, light_threshold
config/icr.cgi?mode=auto           # auto | day | night
config/icr.cgi?night_irled=off     # on | off, IR LEDs in night mode
config/icr.cgi?light_threshold=45  # 0-100, step 5, darkness that trips auto -> night
```

### Timestamp overlay: `config/timestamp.cgi`

```
config/timestamp.cgi                       # read: enable, showtime, label, position
config/timestamp.cgi?enable=off            # on | off, whole overlay
config/timestamp.cgi?showtime=on           # on | off, the clock
config/timestamp.cgi?label=Cam-01          # custom caption
config/timestamp.cgi?position=top_left     # top_left | top_right | bottom_left | bottom_right
```

- **`label` charset is `[A-Za-z0-9-]` only.** Space, `_`, `.`, `+` give HTTP 400.
  Use `Cam-01`, not `Cam 01`.

### Status LED: `config/led.cgi`

```
config/led.cgi?led=off             # on | off, front status LED
```

### Motion: `config/motion.cgi`

```
config/motion.cgi                  # read: enable, sensitivity, pir_sensitivity, mbmask
config/motion.cgi?enable=yes       # yes | no
config/motion.cgi?sensitivity=90   # 0-100
```

- `mbmask` is the macroblock detection grid (`F...` = whole frame).
- **No PIR hardware** (`pir=no`); `pir_sensitivity` is inert shared-firmware
  leftover.
- **No local recording or upload**: `event/smtp/ftp/sdcard/record/mydlink`
  endpoints are 404, and there is no SD slot. Detection state is exposed through
  `config/notify_stream.cgi`, but a trigger only raises an event for the cloud
  hub. Standalone, the camera takes no local action.

### Clock: `config/datetime.cgi`

```
config/datetime.cgi                                  # read: method, timeserver, tz, dst
config/datetime.cgi?method=1&timeserver=192.168.1.1  # NTP sync, point at your router
```

- Ships pointing at `ntp1.dlink.com` (dead), so the clock drifts to 2017. Fix it
  or the timestamp overlay is wrong.

### Wi-Fi: `config/wireless.cgi`, `config/wlansurvey.cgi`

```
config/wireless.cgi                                # read: enable, mode, essid, channel, auth, encryption, passphrase
config/wireless.cgi?essid=<NAME>&passphrase=<PW>   # join a network
```

| Param | Values |
|---|---|
| `essid` | SSID |
| `passphrase` | key |
| `auth` | e.g. `WPA2-PSK` |
| `encryption` | `AES` / `TKIP` |
| `channel` | 1-13 |

```
config/wlansurvey.cgi              # trigger scan; may briefly interrupt the stream
```

Returns one block per network (`ssid`, `signal` 0-100, `mode`, `channel`, `auth`,
`encryption`).

### Streaming and snapshot

```
rtsp://admin:@<CAM>/live1.sdp      # the only RTSP stream (H.264 + AAC); live2..4 = 404
config/rtspurl.cgi?profileid=1     # profileid, urlentry, video_codec, audio_codec
image/jpeg.cgi                     # single JPEG snapshot
video/ACVS-H264.cgi?profileid=1    # raw H.264 video profile
audio/ACAS.cgi                     # PCM audio profile
audio/ACAS-AAC.cgi                 # AAC audio profile
```

Audio caps: PCM/AAC, 16 kHz, 256/32 kbps. Port 8000 is the RTSP server's
RTSP-over-HTTP port.

### Microphone: `config/mic.cgi`

```
config/mic.cgi                 # read: enable, volume
config/mic.cgi?volume=80       # 0-100, step 10
config/mic.cgi?enable=no       # yes | no
```

### IR LED: `config/irled.cgi`

```
config/irled.cgi               # read: mode
config/irled.cgi?mode=off      # on | off, IR illuminator
```

This is the direct IR-LED switch, separate from `config/icr.cgi` `night_irled`
(which only governs the LEDs while `icr` is in night mode).

### Info endpoints (read only)

```
config/camera_info.cgi         # name, location shown in apps
config/sensor_info.cgi         # authoritative allowed values for every sensor.cgi field
config/wlansignal.cgi          # signal = 0-100, current Wi-Fi quality
users/verify.cgi               # group=Administrator, confirms auth and privilege
```

`sensor_info.cgi` is the source of truth for `sensor.cgi` ranges, e.g.
`maxexposuretime=30,15,10,7.5,3.75` and `flicker=auto,50,60`.

### Status feed: `config/notify_stream.cgi`

A live snapshot of detection and device status: `md1`/`mdv1` (motion flag +
value), `pir` (inert), `recording` (off), `vsignal`, `mic`/`mic_muted`, `irled`,
`audio_detected`/`audio_detect_val`, `cameraname`, `keep_alive`. This is the only
local event surface; there is no smtp/ftp/sdcard/record action.

### System and account

```
config/system_reboot.cgi       # reboots the camera (real endpoint, not 404)
config/system_reset.cgi        # factory reset (destructive, wipes config)
config/user_mod.cgi            # account modify, write-only, the counterpart to users/verify.cgi
config/firmwareupgrade.cgi     # firmware upload
```

`user_mod.cgi` is the correct endpoint for changing the `admin` account; the
older D-Link names (`pwdgrp.cgi`, `setSystemAdmin`) do not exist here.

### Quirks

- **`video.cgi` writes drop the HTTP socket**: the encoder restarts and the
  stream blips. The change still applies, so read back to confirm. **Rapid
  consecutive writes hang the encoder** (0-byte snapshots, dead stream) and
  recovery is a physical power cycle or `config/system_reboot.cgi`.
- `goplength` is silently clamped to **60**.
- `sensor.cgi` uses discrete steps and `timestamp.cgi` `label` is `[A-Za-z0-9-]`;
  both give 400 otherwise.

## Console and shell commands

These need a root shell, over the UART console or telnet. No SSH exists on this
firmware.

### Login

```
(press Enter)        -> localhost login:
root                 -> Password:
<8-hex password>     -> #        (derive it from the MAC, see Part 1)
```

### Encoder past the web caps (the tdb route)

```
# read (ALWAYS redirect </dev/null or tdb wedges the console):
tdb get Profile1 Bitrate_num </dev/null
tdb get Profile1 EncodeMethod_byte </dev/null
# write: EncodeMethod 0=CBR 1=VBR 2=CVBR
tdb set Profile1 EncodeMethod_byte=0
tdb set Profile1 Bitrate_num=8192
tdb set Profile1 MaxBitrate_num=8192
/etc/rc.d/init.d/avcd.sh restart        # apply (about 3s stream drop, no reboot)
# key suffixes: _byte (1B), _num (4B int), _ls/_ss/_ms (strings)
# full schema + defaults: /etc/db/default.xml
```

- `tdb` applies only the FIRST key per `set` call, so one key per call.
- Do NOT enable Profile2-6. The firmware supports one profile; `vcd` crashes on
  start, and after a couple of crashes the DMA buffer cannot be allocated until a
  power cycle.
- Even clean restarts fragment the DMA pool: about 3-4 per boot, then
  `dma_alloc_coherent of size 1384448 failed` and no video until a power cycle.
- `tdb` Profile1 settings survive a reboot.

### Day / night, taken apart (ISP controls)

```
TestIR get irState           # read IR lamp state (on/off)
TestIR get irMode            # read mode (auto/manual)
TestIR manual on             # full night: filter out + IR lamp on + mono
TestIR manual off            # full day:   filter in, lamp off, colour
TestIR auto                  # hand day/night back to the light sensor
```

The three parts of "night" are independent once you drive them directly:

- **IR-cut filter** = H-bridge on ISP GPIO 3 + 7 via a vendor command on
  `/dev/rtscamctrl`. (3,7)=(0,1) pulls the filter in (day position),
  (1,0) pushes it out (night position), (1,1) is rest.
- **IR LEDs** = PWM channel 3 enable: `devmem 0x188200c0 32 1` on, `0` off.
- **Colour vs mono** = ISP vendor command 0x0A08: 0 = colour, 1 = mono.

watchDog re-decides day/night only when `irMode` is auto; set it manual first.
The "colour picture with filter in and IR LEDs on" state, which the firmware
never offers, is: `TestIR manual on` (opens the LED gate), then drive the filter
in and switch colour back on.

### Light sensor

```
sniff lightsensor            # raw ADC + live Lux (dark ~1.7, railed = 1310.70)
```

### Front status LED

Only `power` (solid red) and `wpsLed` (solid green) actually drive the front LED
on this unit. The other names in the tool (`active`, `led`, `pow_r`, `pow_g`,
`eth_*`, `wifi_*`, `camera`) did nothing visible, or at most a brief flash that
`watchDog` immediately overrode. The tool's names do not match the hardware.

```
light power on|off           # solid red
light wpsLed on|off          # solid green
light ir on|off              # NOT an LED toggle: full night / day macro
TestLED allDark | allLight   # kill all / all on
```

### Stream and system

```
rtsp://admin:@<CAM>/live1.sdp           # the only stream: H.264 1280x720 + AAC
/etc/rc.d/init.d/avcd.sh restart        # restart video + audio daemons (vcd + acd)
pidof vcd acd                           # both should print a PID
dmesg | grep -v RTL871X | tail          # kernel log without the Wi-Fi rekey spam
reboot
```

Never `cat` a binary over the serial console; it floods the port.

### Telnet (no SSH on this firmware)

```
telnet <CAM>                 # root login (plaintext, LAN only)
busybox telnetd              # start it from the serial console
```

Not reboot-proof by itself (rootfs is read only). Persistent start = the boot
hook on the userdata partition from Part 1. Skip `telnetd -l /bin/sh` (that is a
passwordless login).

### The camera as its own Wi-Fi access point

The Realtek driver is built with `CONFIG_CONCURRENT_MODE`, so it can run a second
interface `wlan1` alongside `wlan0`, and the firmware ships Realtek's `hostapd`
plus BusyBox `udhcpd`. The camera stays on your home Wi-Fi and serves its own
network at the same time. There is one radio, so the AP must use the same channel
`wlan0` is on:

```
grep cur_channel /proc/net/rtl8723bu/wlan0/ap_info   # AP MUST use this channel
# write /tmp/ap/hostapd.conf (interface=wlan1, driver=rtl871xdrv, channel=<above>, wpa2)
# write /tmp/ap/udhcpd.conf  (192.168.4.100-150, router 192.168.4.1)
touch /tmp/ap/leases
ifconfig wlan1 192.168.4.1 netmask 255.255.255.0 up
/var/www/hostapd -B /tmp/ap/hostapd.conf
udhcpd /tmp/ap/udhcpd.conf
/var/www/hostapd_cli -p /tmp/ap/ctrl -i wlan1 all_sta   # connected clients
killall hostapd udhcpd; ifconfig wlan1 down             # stop
```

Do not use D-Link's `wifi-tool start_ap`; it pulls the AP channel from the config
database (11 by default), which fights the single-radio rule. `hostapd_cli` here
has no `status` command; `all_sta` works. Full config files are in the AP section
notes.

### Things that do not work

- **MJPEG from the camera**: the firmware runs one stream profile. Enabling the
  JPEG profile crashes `vcd`, and `image/jpeg.cgi` tops out near 1.75 fps. A
  smooth MJPEG feed has to come from a stronger box converting the RTSP H.264
  (ffmpeg, go2rtc).
- **Bluetooth**: the RTL8723BU has BT and `hci0` exists with a full kernel stack,
  but nothing in userspace uses it, there are no BT tools on the box, and it does
  not advertise. Using it would need a cross-compiled tool.

## Browser control panel

[`camera-control-ui.js`](camera-control-ui.js) is a self-contained,
browser-injectable panel that drives every HTTP command above, so you do not
hand-type URLs.

1. Open `http://<CAM>/` in a browser (the "File not found" page is fine, it is
   still the camera). The panel targets whatever page you paste it on, so the
   same script works on every camera.
2. Open DevTools, **Console** (F12). If the first paste is blocked, type
   `allow pasting` and Enter, then paste again.
3. Paste the whole file, Enter. The panel appears top right.

Grouped sections (Video, Image, Day/Night, LED, Timestamp, Motion, Clock, Tools),
each with its own **Send** button, and a live URL preview under each section.
Sliders snap to the camera's valid steps, dropdowns list only valid options, and
the status bar shows the raw result (`OK 200` green, `REJECTED 400` red). The
Video Send restarts the encoder, so set your values and send once. Image changes
are stream-safe. A strict page CSP can block console scripts.

---

The flash dump itself is not in this repo. It carries the device RSA key and the
Wi-Fi credentials, so keep yours private.
