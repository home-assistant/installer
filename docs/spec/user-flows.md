# User Flows

## Installation Paths

### Fully Automated

| Path | Description | How it works |
|------|-------------|--------------|
| Single Board Computers | Pi 3/4/5, ODROID, etc. | Flash SD card |
| Mini PC / NUC | Generic x86-64 or ARM64 | Flash connected SSD/NVMe via USB adapter |
| Home Assistant Hardware | Yellow, Green | Flash or restore device |
| Proxmox | VM on Proxmox VE | API-driven VM creation |
| macOS VM | UTM on macOS | Automated VM setup |

### Docs Redirect

| Path | Reason |
|------|--------|
| Windows VMs | Hyper-V complexity, not a priority |
| Linux VMs | Users can handle it |
| Containers | Different product (HA Container, not HAOS) |
| Unraid | Limited API, good community docs exist |
| Synology | Poor API, good community docs exist |
| Portainer | Container-based, not HAOS |

Back always goes one screen back: on a flow's first step it returns to the
path selection, the same as Back on any other screen. Cancel and leaving a
running VM install also return to the path selection. A flow's last step
offers Start over, which returns to the welcome screen, and Close, which
closes the installer.

---

## Flow: Single Board Computer

### Step 1: Select Device

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Select your board                                         │
│                                                             │
│   ┌─────────────────┐  ┌─────────────────┐                  │
│   │  Raspberry Pi 5 │  │  Raspberry Pi 4 │                  │
│   └─────────────────┘  └─────────────────┘                  │
│   ┌─────────────────┐  ┌─────────────────┐                  │
│   │  ODROID-N2+     │  │  ODROID-M1S     │                  │
│   └─────────────────┘  └─────────────────┘                  │
│   ┌─────────────────┐                                       │
│   │  Other...       │                                       │
│   └─────────────────┘                                       │
│                                                             │
│                                             [ Back ]        │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### Step 2: Select Target Drive

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Select the SD card to flash                               │
│                                                             │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  ○  Samsung SD Card - 32 GB (/dev/disk4)            │   │
│   └─────────────────────────────────────────────────────┘   │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  ○  SanDisk Ultra - 64 GB (/dev/disk5)              │   │
│   └─────────────────────────────────────────────────────┘   │
│                                                             │
│   ⚠️  All data on the selected drive will be erased         │
│                                                             │
│   [ Refresh ]                          [ Back ] [ Next ]    │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### Step 2b: Wi-Fi (boards with built-in Wi-Fi only)

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Set up Wi-Fi                                              │
│   Optional. The device joins this network on first start.   │
│                                                             │
│   ( ) Connect to Wi-Fi                                      │
│       Network name  [            ]                          │
│       Password      [            ]  8 to 63 characters      │
│                                                             │
│   Open, WPA3-only and hidden networks aren't supported.     │
│                                                             │
│                                      [ Back ] [ Next ]      │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### Step 3: Confirm and Flash

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Ready to install                                          │
│                                                             │
│   Device:     Raspberry Pi 5                                │
│   Target:     Samsung SD Card - 32 GB                       │
│   Image:      Home Assistant OS 14.0                        │
│                                                             │
│   Wi-Fi:      Home         (if set up in step 2b)           │
│                                                             │
│   ⚠️  This will erase all data on the SD card               │
│                                                             │
│                                      [ Back ] [ Install ]   │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### Step 4: Progress

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Installing Home Assistant                                 │
│                                                             │
│   ████████████████████░░░░░░░░░░░░░░░░░░░░  45%             │
│                                                             │
│   Downloading image...                                      │
│                                                             │
│   Downloaded: 234 MB / 512 MB                               │
│   Speed: 12.4 MB/s                                          │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### Step 5: Start device

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Almost there!                                             │
│   Home Assistant OS has been written to your storage device │
│                                                             │
│   1. Eject the drive                                        │
│   2. Insert it into your Raspberry Pi 5                     │
│   3. Connect Ethernet and power                             │
│   4. Once the device is on, select Next                     │
│                                                             │
│   [ Cancel ]                                     [ Next ]   │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

No Back: the drive is written. This step already notes which Home
Assistants announce themselves on the network, before the device can start.

### Step 6: Set up

The waits of a VM install, for the device: looking for it on the network
(a landing page that wasn't there before), waiting for Home Assistant to
answer, then the Core download its landing page reports, with the time it
has left at the pace it goes. Skip goes on without it; while it looks, it
says how to find the device without it.

While Home Assistant installs, the step also offers the companion app: one
QR code for the phone, which opens that phone's own store, and a link to each
store. It is the longest wait with nothing to do, and Home Assistant has
answered by then. A problem the landing page reports takes its place. The
VM installs offer it at the same stage, and the last step shows it again.

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Installing Home Assistant                                 │
│   ✓ Looking for your device on the network                  │
│   ✓ Waiting for Home Assistant                              │
│   ◉ Installing Home Assistant            ████████░░░  42%   │
│   Checking Home Assistant at http://192.168.1.50            │
│                                                             │
│   [ Back ] [ Cancel ]                            [ Skip ]   │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### Step 7: Done

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   ✓  You're all set!                                        │
│   Home Assistant is ready on your device                    │
│                                                             │
│   1. Open http://192.168.1.50 in your browser               │
│   2. Create your user account and start automating!         │
│                                                             │
│   [ Start over ]                                [ Close ]   │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

After Skip, it adds how long to wait, and names homeassistant.local and the
router when the device wasn't found.

---

## Flow: Mini PC / NUC

### Step 1: Installation method

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   How will you install?                                     │
│                                                             │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  Create a USB installer  [Recommended]              │   │
│   │  Start the mini PC from it to install               │   │
│   └─────────────────────────────────────────────────────┘   │
│                                                             │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  Write the mini PC's drive here                     │   │
│   │  Connect its SSD or NVMe drive with a USB adapter   │   │
│   └─────────────────────────────────────────────────────┘   │
│                                                             │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  Save an ISO file                                   │   │
│   │  Write it with another tool, or burn it to a disc   │   │
│   └─────────────────────────────────────────────────────┘   │
│                                                             │
│   [ Back ]                                                  │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

A USB installer goes on to picking the USB stick, and an ISO file to where to
save it. Both then offer Wi-Fi as in step 2b, and build a stick or ISO that
installs Home Assistant OS when the mini PC starts from it. The network is
added to the installed drive.

If "Write the mini PC's drive here" is selected, continue to:

### Step 2: Select Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Select your system type                                   │
│                                                             │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  Generic x86-64 (most mini PCs, NUCs, etc.)         │   │
│   └─────────────────────────────────────────────────────┘   │
│                                                             │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  Generic ARM64 (some SBCs without specific builds)  │   │
│   └─────────────────────────────────────────────────────┘   │
│                                                             │
│                                             [ Back ]        │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

Then continues to drive selection (same as SBC flow).

---

## Flow: Home Assistant Hardware

### Step 1: Select Device

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Select your device                                        │
│                                                             │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  Home Assistant Green                               │   │
│   └─────────────────────────────────────────────────────┘   │
│                                                             │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  Home Assistant Yellow                              │   │
│   └─────────────────────────────────────────────────────┘   │
│                                                             │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  Home Assistant Blue                                │   │
│   └─────────────────────────────────────────────────────┘   │
│                                                             │
│                                             [ Back ]        │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

Picking a device goes on, as it does on the other device and architecture steps,
without a dialog: the Green and Blue to Before you start, the Yellow to its
compute module.

### Step 2: Select Module (Yellow only)

The Yellow has a Raspberry Pi Compute Module 4 or 5 inside, and each is prepared
differently, so it gets one card per module the catalog has (the CM5 needs the
`yellow` board). The step indicator shows this step as soon as the Yellow is
picked.

### Step 2b: Used before? (CM4 only)

A CM4 only starts the USB installer while its eMMC is empty, so whether it was
used before decides the way. Never used goes on to Before you start and the USB
installer. Used before, or not sure, is written over USB-C with rpiboot, which
works either way, and goes on to its Connect step. The step is left out when
the catalog has only one way for a CM4. The next steps of the USB installer say
to start over and choose Used before, or not sure, if the Yellow starts a
previous system instead.

### Step 3: Before you start

Official hardware ships with Home Assistant, so before anything is connected
this step says whether reinstalling is needed at all and what it takes. For the
Green and Blue, the subtitle says the device comes with Home Assistant
installed. A blue info box, in the theme's primary color with the info icon
rather than the orange of a warning, says that a new one only needs Ethernet,
then power, then homeassistant.local, and to reinstall only for issues or a
fresh start, as it erases everything on the device. The Green's adds to try a
reset first, linking Nabu Casa's article, which says when its button reset
works; there is none for the Blue. Their links add port 8123, since they may
still run a Home Assistant OS too old to answer without it. A new CM4 has no
subtitle or box: the step before has just asked whether it was used before.

Under it, Requirements lists what to have at hand (a microSD card and a reader
if the computer has no slot for the Green, a USB drive and a free USB port for
the CM4, a No. 2 hex key and an eMMC adapter or Petitboot setup for the Blue),
and How it works says what the install writes and erases, with a reminder to
back up first.

A used CM4 and the CM5 skip this step: their Connect step says it all in one
place, since both take opening the case. An orange warning says the installer
writes the module over USB-C, which is an advanced installation (for the CM5,
that a CM4 is far easier), then come what it
needs (a USB-C cable that carries data and a free USB port), a reminder to back
up first, and the installer's own rpiboot steps. For a new kit, whose module
and heat sink are seated first, a link opens Nabu Casa's Yellow Kit guide for
that module (CM4 or CM5); the steps that follow in it are the ones on this
step. A new CM4's Before you start links its kit guide the same way, up to
reassembling the Yellow, since the installer does the rest.

The Green's next steps call its microSD card the recovery tool, as this step
does, and ask for a backup if none was made yet.

Then continues to drive selection and flashing.

---

## Flow: Proxmox

### Step 1: Connect

Before authentication, the installer looks at the server's certificate without
sending an HTTP request. A certificate the operating system trusts is validated
the normal way, and the login continues without a question.

Any other certificate opens a "Trust this Proxmox server?" dialog. Most Proxmox
servers use the certificate Proxmox created during installation, and people
reach them by IP address, a local name, or a VPN address, so this is the common
case. The dialog says so, points out that the browser shows the same warning for
the Proxmox web interface, and shows the SHA-256 fingerprint for anyone who
wants to compare it with System > Certificates. Credentials are only sent after
"Trust and connect". Cancel, Escape, or leaving the view sends none.

The trusted certificate is pinned for the login session: every later request,
including uploads and VM API calls, must present exactly that certificate, and
the TLS handshake signature is still verified. A changed certificate is refused
and sends the user back to reconnect, which starts from the same server and
user. The certificate trusted before isn't asked about again; a different one,
or an untrusted one where the platform trusted the certificate before, gets the
question with a warning that it isn't the certificate the server showed last
time. The answer is remembered per server origin, so a second attempt (an
authenticator code, a mistyped password) or editing the address to another
server and back doesn't ask again. Nothing is saved to disk.

Server URLs must be bare HTTPS origins without embedded credentials, paths,
queries, or fragments. API redirects are not followed. Proxmox connections are
direct and do not use system proxies, so a proxy's certificate cannot be
mistaken for the Proxmox certificate.

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Connect to your Proxmox server                            │
│                                                             │
│   Server URL   [ https://192.168.1.100:8006 ]               │
│                                                             │
│   Username     [ root@pam                   ]               │
│   Password     [ ••••••••••••••             ]               │
│                                                             │
│                                    [ Back ] [ Connect ]     │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### Step 2: Configure VM

Continuing requires an active, non-ESXi storage with free space that accepts
Import on the selected node, in addition to storage for the VM disk. Import
storage can be separate from the selected VM disk storage. Existing usable
Import storage needs no configuration change or approval.

If none is available, show "Import storage required" and keep continuation
disabled. Offer active directory storage with free space as candidates for
"Enable Import...". The confirmation names the chosen storage and explains
that existing content types are preserved, the change applies cluster-wide,
and the installer will not automatically restore the previous setting after
installation. Only choosing "Enable Import" applies the change. "Not now" or
dismissing the dialog makes no change and shows that installation is paused.
The user can reopen the dialog, choose another node, or configure storage in
Proxmox and use "Refresh storage".

After enabling Import, refresh storage and allow continuation only when the
readiness check succeeds. If enabling fails, show the error and advise checking
permissions/configuration; an expired session or changed certificate offers
Reconnect, like the other lookups on this step. If no
directory storage is eligible, advise freeing space, choosing another node, or
updating storage in Proxmox. Whenever Import storage is required, provide a link
to the Proxmox directory storage documentation.

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Configure the Home Assistant VM                           │
│                                                             │
│   Node          [ pve             ▼ ]                       │
│   Storage       [ local-lvm       ▼ ]                       │
│   VM ID         [ 100               ]  (auto-suggested)     │
│                                                             │
│   Resources                                                 │
│   CPU cores     [ 2                 ]                       │
│   Memory        [ 2048         ] MB                         │
│   Disk size     [ 32           ] GB                         │
│                                                             │
│   ☑ Start VM after creation                                 │
│                                                             │
│                                 [ Back ] [ Create VM ]      │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### Step 3: Progress

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Creating Home Assistant VM                                │
│                                                             │
│   ✓  Connected to Proxmox                                   │
│   ✓  Downloaded HAOS image                                  │
│   ⟳  Uploading image to storage...                          │
│   ○  Creating VM                                            │
│   ○  Starting VM                                            │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### Step 4: Complete

If this flow successfully enabled Import, show a reminder naming the changed
storages for the current Proxmox server. Do not show it merely because Import
was already enabled. The reminder describes the change made by this installer,
not a fresh verification that nobody has subsequently changed the setting.
Explain that it is cluster-wide and is not restored automatically. Ask the user
to review the storage in Proxmox and remove Import only if no other workflows
need it, keeping other content types unchanged; link to the storage documentation.

Reminder records last for this installation flow, including node changes and
signing back in to the same server. A different server's changes are not shown,
and resetting or starting a new flow clears the records. A later storage refresh
failure does not erase knowledge of an already successful change.

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   ✓  Home Assistant VM created                              │
│                                                             │
│   VM ID: 100                                                │
│   Status: Running                                           │
│                                                             │
│   Next steps:                                               │
│                                                             │
│   1. Wait ~20 minutes for first boot                        │
│   2. Visit http://homeassistant.local                       │
│      (or check the VM console for the IP address)           │
│                                                             │
│   [ Start over ]                                [ Close ]   │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

---

## Flow: macOS VM (UTM)

### Step 1: Check UTM

If UTM is not installed:

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   UTM Required                                              │
│                                                             │
│   To run Home Assistant in a virtual machine on your Mac,   │
│   you'll need UTM installed.                                │
│                                                             │
│   UTM is a free, open-source virtualizer for macOS.         │
│                                                             │
│   [ Download UTM ]                    [ I've installed it ] │
│                                                             │
│                                             [ Back ]        │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

If UTM is installed:

### Step 2: Configure VM

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Configure the Home Assistant VM                           │
│                                                             │
│   CPU cores     [ 2                 ]                       │
│   Memory        [ 2048         ] MB                         │
│   Disk size     [ 32           ] GB                         │
│                                                             │
│   ☑ Start VM after creation                                 │
│                                                             │
│                                 [ Back ] [ Create VM ]      │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### Step 3: Progress and Complete

Similar to Proxmox flow.

---

## Flow: Other Options

```
┌─────────────────────────────────────────────────────────────┐
│                                                             │
│   Other Installation Methods                                │
│                                                             │
│   This installer supports direct flashing and automated     │
│   VM setup for Proxmox and UTM. For other platforms,        │
│   we have detailed guides:                                  │
│                                                             │
│   Virtual Machines                                          │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  Windows (Hyper-V, VirtualBox)        [ View Guide ]│   │
│   └─────────────────────────────────────────────────────┘   │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  Linux (KVM, VirtualBox)              [ View Guide ]│   │
│   └─────────────────────────────────────────────────────┘   │
│                                                             │
│   NAS Devices                                               │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  Unraid                               [ View Guide ]│   │
│   └─────────────────────────────────────────────────────┘   │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  Synology                             [ View Guide ]│   │
│   └─────────────────────────────────────────────────────┘   │
│                                                             │
│   Containers                                                │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  Docker / Portainer                   [ View Guide ]│   │
│   │  Note: This runs HA Container, not full HAOS        │   │
│   └─────────────────────────────────────────────────────┘   │
│                                                             │
│                                             [ Back ]        │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```
