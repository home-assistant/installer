import { localize } from "../localization/localize.js";
import type {
  DeviceType,
  HaosConfig,
  ProxmoxSession,
  ProxmoxVmResult,
  UtmVmConfig,
  WifiConfig,
} from "../api/types.js";
import {
  asksIfCm4WasUsed,
  hasBeforeYouStart,
  isYellowCm4,
  usesRpiboot,
  writesInstaller,
  type HaHardwareId,
  type YellowModuleId,
} from "./ha-hardware.js";
import type { DeviceFinder } from "../utils/device-discovery.js";
import { supportsWifi } from "../utils/wifi.js";

/** The way to install, as picked on the first screen. */
export type WizardFlow = "sbc" | "minipc" | "ha-hardware" | "proxmox" | "vm";

export interface WizardStep {
  id: string;
  title: string;
  /** Whether the flow has this step for these selections; always, without it */
  when?(selections: WizardSelections): boolean;
}

/**
 * Values collected while stepping through a flow.
 *
 * Views write and read these independently, so every key is declared and a
 * misspelled key or mistyped value fails the build.
 */
export interface WizardSelections {
  device?: string;
  /** Shown on the summary screens for the selected device. */
  deviceName?: string;
  deviceImage?: string;
  /** The current device picker has successfully refreshed board availability. */
  deviceCatalogReady?: boolean;
  /** HAOS image of the selected device; its board picks the image to flash. */
  deviceConfig?: HaosConfig;
  /** Nabu Casa device picked in the Home Assistant hardware flow. */
  haHardware?: HaHardwareId;
  /** The Yellow's compute modules the catalog offers, each with its storage config. */
  yellowModules?: { id: YellowModuleId; config: HaosConfig }[];
  /** Device id of the selected drive; also the path sent to the backend. */
  drive?: string;
  /** Rest of the selected drive's identity, kept so it can be re-verified. */
  driveName?: string;
  driveSize?: number;
  driveModel?: string;
  driveVendor?: string;
  driveSerial?: string;
  /**
   * Names of the drive's mounted volumes, shown to help recognize it. Not
   * part of its identity: they change when the drive is reformatted.
   */
  driveVolumes?: string[];
  /** No other attached drive reported `driveSerial` when it was selected. */
  driveSerialUnique?: boolean;
  /** Shown as the drive's icon on the confirmation screen. */
  driveType?: DeviceType;
  /** The current drive picker has scanned, so a drive it kept is connected. */
  driveScanReady?: boolean;
  /**
   * The drive was cleared because the install couldn't confirm it, so the
   * drive step explains why.
   */
  driveSelectionLost?: boolean;
  /** Writing ejected the drive; if not, the success screen says to. */
  driveEjected?: boolean;
  /** Network to add to the drive. Its password is cleared once written. */
  wifi?: WifiConfig;

  /** VM configuration, shared by the UTM and Proxmox "Configure VM" steps. */
  vmName?: string;
  cpuCores?: number;
  /** The cores asked for, before they were lowered to what the node has */
  cpuCoresAsked?: number;
  memoryMb?: number;
  diskSizeGb?: number;

  /** Address Home Assistant was reached on, if it was found. */
  ipAddress?: string;
  /** Home Assistant at `ipAddress` finished installing. */
  homeAssistantReady?: boolean;
  /**
   * Looks for the device a drive was written for. Made once the drive is
   * done, so it notes what was on the network before the device started.
   */
  deviceFinder?: DeviceFinder;

  /** UTM was found on the requirements step. */
  utmInstalled?: boolean;
  /**
   * macOS lets the installer control UTM. It keeps the answer, so going back
   * to the requirements step doesn't ask again.
   */
  utmControlAllowed?: boolean;

  /** Mini PC path: connect the drive here, or boot the mini PC from USB. */
  installMethod?: "direct" | "usb-boot";
  /** Bootable media to create for the USB boot path. */
  liveMedia?: "usb" | "iso";
  /** The live USB checks passed (hai-live found, admin rights where needed). */
  liveReady?: boolean;
  /** Where the ISO is saved: folder and file name as entered, then the saved path. */
  liveIsoFolder?: string;
  liveIsoName?: string;
  /** The user agreed to replace an existing file with that name. */
  liveIsoOverwrite?: boolean;
  liveIsoPath?: string;
  /** UTM install progress, so a retry resumes instead of starting over. */
  vmId?: string;
  /** Native creation outlives its view; reentry must await the same result. */
  utmCreation?: { config: UtmVmConfig; result: Promise<string> };
  /** A completed VM with superseded settings must not be silently recreated. */
  utmSupersededVmId?: string;

  /** Proxmox login, kept so going back to the connect step doesn't log in again. */
  proxmoxSession?: ProxmoxSession;
  proxmoxUsername?: string;
  /** Cleared when a connect field changes, so the session no longer applies. */
  proxmoxConnected?: boolean;
  /**
   * The server of a session that expired or whose certificate changed, so
   * reconnecting starts from it and notices a different certificate.
   */
  proxmoxPreviousServer?: {
    server_url: string;
    certificate_sha256?: string | null;
  };

  /** Proxmox target picked in the "Configure VM" step. */
  proxmoxNode?: string;
  proxmoxStorage?: string;
  proxmoxBridge?: string;
  /** The selected bridge was verified for the current node and session. */
  proxmoxBridgeReady?: boolean;
  proxmoxVlanTag?: number;
  proxmoxVmId?: number;
  /** Node, storage, and VLAN tag were verified by the current configure view. */
  proxmoxConfigureReady?: boolean;
  /** The current configure view found active import storage on the node. */
  proxmoxImportReady?: boolean;
  /** Storage this flow enabled Import on, per server origin, for the reminder. */
  proxmoxImportChanges?: { serverOrigin: string; storage: string }[];
  /** Set once the Proxmox VM exists, so a retry resumes instead of starting over. */
  proxmoxVmResult?: ProxmoxVmResult;
}

export interface WizardState {
  currentFlow: WizardFlow | null;
  currentStepIndex: number;
  steps: WizardStep[];
  selections: WizardSelections;
}

type WizardStateListener = (state: WizardState) => void;

/**
 * A step whose title is looked up each time it is read, so it follows the
 * language. The step itself is built once and stays the same object, which
 * the step indicator relies on to keep its steps between selection changes.
 */
function localizedStep(
  id: string,
  title: () => string,
  when?: WizardStep["when"]
): WizardStep {
  return {
    id,
    get title() {
      return title();
    },
    when,
  };
}

/**
 * After a drive is written: starting the device from it, waiting for Home
 * Assistant on it, and where to find it. The write's own success screen
 * says how to start the device, under the id the flows have always had.
 */
const DEVICE_STEPS: WizardStep[] = [
  localizedStep("success", () => localize("state.wizard_state.start_device")),
  localizedStep("setup", () => localize("state.wizard_state.set_up")),
  localizedStep("done", () => localize("common.done")),
];

/** Wi-Fi is offered only for boards that have it. */
const wifiStep = localizedStep(
  "wifi",
  () => localize("state.wizard_state.wifi"),
  (selections) => supportsWifi(selections.deviceConfig?.board)
);

const FLOW_STEPS: Record<WizardFlow, WizardStep[]> = {
  sbc: [
    localizedStep("device", () => localize("state.wizard_state.select_device")),
    localizedStep("drive", () => localize("state.wizard_state.select_drive")),
    wifiStep,
    localizedStep("confirm", () => localize("common.confirm")),
    localizedStep("flash", () => localize("common.install")),
    ...DEVICE_STEPS,
  ],
  minipc: [
    localizedStep("method", () =>
      localize("state.wizard_state.installation_method")
    ),
    localizedStep("architecture", () =>
      localize("state.wizard_state.select_processor")
    ),
    localizedStep("drive", () => localize("state.wizard_state.select_drive")),
    wifiStep,
    localizedStep("confirm", () => localize("common.confirm")),
    localizedStep("flash", () => localize("common.install")),
    ...DEVICE_STEPS,
  ],
  "ha-hardware": [
    localizedStep("device", () => localize("state.wizard_state.select_device")),
    // Only for the Yellow, whose compute modules the device step hands on
    localizedStep(
      "module",
      () => localize("state.wizard_state.select_module"),
      (selections) => !!selections.yellowModules?.length
    ),
    // A CM4 starts the USB installer only while nothing is on it
    localizedStep(
      "used",
      () => localize("state.wizard_state.used_before"),
      (selections) =>
        isYellowCm4(selections.haHardware) &&
        asksIfCm4WasUsed(selections.yellowModules)
    ),
    // What the install needs and erases, before anything is connected
    localizedStep(
      "before",
      () => localize("state.wizard_state.before_you_start"),
      (selections) => hasBeforeYouStart(selections.haHardware)
    ),
    // Only for a module written with rpiboot, which takes opening the case
    // and setting up before its eMMC shows up
    localizedStep(
      "connect",
      () => localize("state.wizard_state.connect_device"),
      (selections) => usesRpiboot(selections.haHardware)
    ),
    localizedStep("drive", () => localize("state.wizard_state.select_drive")),
    wifiStep,
    localizedStep("confirm", () => localize("common.confirm")),
    localizedStep("flash", () =>
      writesInstaller(wizardState.getState().selections.deviceConfig?.board)
        ? localize("common.create")
        : localize("common.install")
    ),
    ...DEVICE_STEPS,
  ],
  proxmox: [
    localizedStep("connection", () =>
      localize("state.wizard_state.connect_to_proxmox")
    ),
    localizedStep("configure", () =>
      localize("state.wizard_state.configure_vm")
    ),
    localizedStep("confirm", () => localize("common.confirm")),
    localizedStep("install", () => localize("common.install")),
    localizedStep("success", () => localize("common.done")),
  ],
  vm: [
    localizedStep("check", () =>
      localize("state.wizard_state.check_requirements")
    ),
    localizedStep("configure", () =>
      localize("state.wizard_state.configure_vm")
    ),
    localizedStep("confirm", () => localize("common.confirm")),
    localizedStep("install", () => localize("common.install")),
    localizedStep("success", () => localize("common.done")),
  ],
};

/** The steps of `flow` that apply to `selections`. */
export function stepsFor(
  flow: WizardFlow,
  selections: WizardSelections
): WizardStep[] {
  // Booting the mini PC from USB has steps of its own. Steps follow the
  // selections, so this keeps them when a later selection changes.
  if (flow === "minipc" && selections.installMethod === "usb-boot") {
    return MINIPC_STEPS[selections.liveMedia ?? "usb"];
  }

  return FLOW_STEPS[flow].filter((step) => step.when?.(selections) ?? true);
}

/** The USB path keeps the drive/confirm/flash/success ids, so the shell's drive
 * re-checks, erase confirmation and retry handling apply to it unchanged. */
function liveUsbSteps(target: WizardStep): WizardStep[] {
  return [
    localizedStep("method", () =>
      localize("state.wizard_state.installation_method")
    ),
    target,
    localizedStep("wifi", () => localize("state.wizard_state.wifi")),
    localizedStep("confirm", () => localize("common.confirm")),
    localizedStep("flash", () => localize("common.create")),
    ...DEVICE_STEPS,
  ];
}

/** Mini PC paths share the method step, then each shows its own steps. */
export const MINIPC_STEPS = {
  // No board is picked yet; choosing one adds the Wi-Fi step back.
  direct: stepsFor("minipc", {}),
  usb: liveUsbSteps(
    localizedStep("drive", () =>
      localize("state.wizard_state.select_usb_stick")
    )
  ),
  iso: liveUsbSteps(
    localizedStep("location", () =>
      localize("state.wizard_state.save_location")
    )
  ),
};

function createInitialState(): WizardState {
  return {
    currentFlow: null,
    currentStepIndex: 0,
    steps: [],
    selections: {},
  };
}

class WizardStateStore {
  private state: WizardState = createInitialState();
  private _flowGeneration = 0;
  private listeners: Set<WizardStateListener> = new Set();

  /** Identifies a flow across navigation and selection updates. */
  get flowGeneration(): number {
    return this._flowGeneration;
  }

  getState(): WizardState {
    return this.state;
  }

  subscribe(listener: WizardStateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    this.listeners.forEach((listener) => listener(this.state));
  }

  startFlow(flow: WizardFlow) {
    this._flowGeneration++;
    this.state = {
      currentFlow: flow,
      currentStepIndex: 0,
      steps: stepsFor(flow, {}),
      selections: {},
    };
    this.notify();
  }

  /** Start `flow` with `selections` made, on the step `stepId`, or its first. */
  resumeFlow(flow: WizardFlow, selections: WizardSelections, stepId: string) {
    this._flowGeneration++;
    const steps = stepsFor(flow, selections);
    this.state = {
      currentFlow: flow,
      currentStepIndex: Math.max(
        steps.findIndex((step) => step.id === stepId),
        0
      ),
      steps,
      selections: { ...selections },
    };
    this.notify();
  }

  nextStep() {
    if (this.state.currentStepIndex < this.state.steps.length - 1) {
      this.state = {
        ...this.state,
        currentStepIndex: this.state.currentStepIndex + 1,
        selections: {
          ...this.state.selections,
          deviceCatalogReady: false,
          driveScanReady: false,
        },
      };
      this.notify();
    }
  }

  previousStep() {
    if (this.state.currentStepIndex > 0) {
      this.state = {
        ...this.state,
        currentStepIndex: this.state.currentStepIndex - 1,
        selections: {
          ...this.state.selections,
          deviceCatalogReady: false,
          driveScanReady: false,
        },
      };
      this.notify();
    }
  }

  goToStep(index: number) {
    if (index >= 0 && index < this.state.steps.length) {
      this.state = {
        ...this.state,
        currentStepIndex: index,
        selections:
          index === this.state.currentStepIndex
            ? this.state.selections
            : {
                ...this.state.selections,
                deviceCatalogReady: false,
                driveScanReady: false,
              },
      };
      this.notify();
    }
  }

  setSelection<K extends keyof WizardSelections>(
    key: K,
    value: WizardSelections[K]
  ) {
    this.setSelections({ [key]: value });
  }

  /**
   * Set several selections at once, so subscribers hear of them once.
   *
   * State is never changed in place, so values are compared by identity. A
   * write that changes nothing keeps the same `selections` object and
   * notifies no one, so a check that compares selections by identity to
   * notice a change while it ran still applies.
   */
  setSelections(changes: Partial<WizardSelections>) {
    const previous = this.state.selections;
    const keys = Object.keys(changes) as (keyof WizardSelections)[];
    if (keys.every((key) => Object.is(previous[key], changes[key]))) return;
    const selections = { ...previous, ...changes };
    const { currentFlow, currentStepIndex, steps } = this.state;
    // Selections decide which steps the flow has; stay on the same step. The
    // same steps stay the same array, so the step indicator keeps them.
    const next = currentFlow ? stepsFor(currentFlow, selections) : steps;
    const changed =
      next.length !== steps.length ||
      next.some((step, index) => step !== steps[index]);
    const index = next.findIndex(
      (step) => step.id === steps[currentStepIndex]?.id
    );
    this.state = {
      ...this.state,
      steps: changed ? next : steps,
      currentStepIndex: index >= 0 ? index : currentStepIndex,
      selections,
    };
    this.notify();
  }

  reset() {
    this._flowGeneration++;
    this.state = createInitialState();
    this.notify();
  }

  get currentStep(): WizardStep | null {
    return this.state.steps[this.state.currentStepIndex] || null;
  }

  get isFirstStep(): boolean {
    return this.state.currentStepIndex === 0;
  }

  get isLastStep(): boolean {
    return this.state.currentStepIndex === this.state.steps.length - 1;
  }
}

// Singleton instance
export const wizardState = new WizardStateStore();
