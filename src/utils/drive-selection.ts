import type { BlockDevice, ExpectedDevice, HaosConfig } from "../api/types.js";
import { localize } from "../localization/localize.js";
import { wizardState, type WizardSelections } from "../state/wizard-state.js";

/**
 * Snapshot of the drive the user picked, taken at selection time.
 *
 * The device id doubles as the path handed to the backend (`/dev/sda`,
 * `disk2`, `\\.\PhysicalDrive1`), and the OS is free to hand that same path to
 * a different device once the original is unplugged. Compare the hardware
 * serial when available, along with the size, model and vendor.
 *
 * `undefined` means the value is unknown.
 */
export interface DriveIdentity {
  id: string;
  name: string;
  size?: number;
  model?: string;
  vendor?: string;
  serial?: string;
  /**
   * No other attached drive reported `serial` at selection time. Only then
   * may the backend follow the drive to another path.
   */
  serialUnique?: boolean;
}

/**
 * Vendor and model as one label, like "SanDisk Ultra". Models often start with
 * their vendor already ("Samsung EVO Plus"), so it isn't said twice.
 */
export function driveModelLabel(
  vendor: string | null | undefined,
  model: string | null | undefined
): string {
  const vendorInModel =
    !!vendor &&
    `${(model ?? "").toLowerCase()} `.startsWith(`${vendor.toLowerCase()} `);
  return [vendorInModel ? "" : vendor, model].filter(Boolean).join(" ");
}

/**
 * Whether this is a Compute Module's eMMC, shown as a drive by rpiboot's mass
 * storage gadget. The gadget reports the module's device name, `mmcblk0`, as
 * the drive's SCSI inquiry string, which each OS spreads over the vendor,
 * model and name in its own way.
 */
export function isComputeModuleEmmc(drive: BlockDevice): boolean {
  // The gadget is always a USB disk. Linux names a built-in SD reader
  // `mmcblk0` when it reports no vendor or model.
  return (
    !drive.id.startsWith("/dev/mmcblk") &&
    /\bmmcblk0\b/i.test([drive.vendor, drive.model, drive.name].join(" "))
  );
}

export function driveIdentity(drive: BlockDevice): DriveIdentity {
  return {
    id: drive.id,
    name: drive.name,
    size: drive.size,
    // The backend sends null for a value the device does not report.
    model: drive.model ?? undefined,
    vendor: drive.vendor ?? undefined,
    serial: drive.serial ?? undefined,
  };
}

/**
 * Whether no other drive in `attached` reports `drive`'s serial. `attached`
 * must be every drive the scan listed, those that can't be selected
 * included: a twin is a twin whatever its size or whether it is removable.
 */
export function serialIsUnique(
  drive: BlockDevice,
  attached: BlockDevice[]
): boolean {
  return (
    !!drive.serial &&
    !attached.some(
      (other) => other.id !== drive.id && other.serial === drive.serial
    )
  );
}

/**
 * Stop trusting the selected serial once a scan finds a twin beside `kept`,
 * the selected drive in that scan. It never becomes unique again, since the
 * twin may be the one still attached later.
 */
export function distrustSharedSerial(
  selection: DriveIdentity,
  kept: BlockDevice,
  attached: BlockDevice[]
) {
  if (selection.serialUnique && !serialIsUnique(kept, attached)) {
    wizardState.setSelection("driveSerialUnique", false);
  }
}

/** The identity the backend re-checks right before writing. */
export function expectedDevice(drive: DriveIdentity): ExpectedDevice {
  return {
    size: drive.size,
    model: drive.model,
    vendor: drive.vendor,
    serial: drive.serial,
    serial_unique: drive.serialUnique === true,
  };
}

/**
 * Whether the current snapshot still matches the selected device.
 *
 * `name` is deliberately excluded: it is a display label some enumerators
 * build from the mount state, so it can change while the device does not.
 * An unknown size never matches, since every enumerated device has one.
 * Only require a serial when it was known at selection time.
 */
export function isSameDrive(
  selected: DriveIdentity,
  current: DriveIdentity
): boolean {
  return (
    selected.id === current.id &&
    selected.size !== undefined &&
    selected.size === current.size &&
    selected.model === current.model &&
    selected.vendor === current.vendor &&
    (selected.serial === undefined || selected.serial === current.serial)
  );
}

export type DriveFit =
  "unavailable" | "too-small" | "below-recommended" | "recommended";

/** Nominal capacity allows 5% for manufacturer-reserved space. Keep in sync
 * with HaosConfig::minimum_reported_storage_bytes in hai-core. */
function reportedCapacityFloor(nominal: number): number {
  return nominal - Math.floor(nominal / 20);
}

/** Compare reported bytes; display rounding must never decide eligibility. */
export function getDriveFit(
  size: number | undefined,
  config?: HaosConfig
): DriveFit {
  if (
    size === undefined ||
    !Number.isFinite(size) ||
    size <= 0 ||
    !config ||
    !Number.isFinite(config.minimum_storage_bytes) ||
    config.minimum_storage_bytes <= 0 ||
    !Number.isFinite(config.recommended_storage_bytes) ||
    config.recommended_storage_bytes < config.minimum_storage_bytes
  )
    return "unavailable";
  if (size < reportedCapacityFloor(config.minimum_storage_bytes))
    return "too-small";
  if (size < reportedCapacityFloor(config.recommended_storage_bytes))
    return "below-recommended";
  return "recommended";
}

/**
 * Enumeration returns every disk, internal ones included, so this is the gate
 * for selection and the pre-erase re-checks. Small and write-protected
 * removable drives remain visible in the picker, but cannot be selected.
 */
export function isEligibleFlashTarget(
  drive: BlockDevice,
  config?: HaosConfig
): boolean {
  const fit = getDriveFit(drive.size, config);
  return (
    drive.removable &&
    !drive.read_only &&
    (fit === "below-recommended" || fit === "recommended")
  );
}

/**
 * The eligible drive in `drives` that is still the one described by
 * `identity`.
 */
export function findDrive(
  drives: BlockDevice[],
  identity: DriveIdentity,
  config?: HaosConfig
): BlockDevice | null {
  return (
    drives
      .filter((drive) => isEligibleFlashTarget(drive, config))
      .find((drive) => isSameDrive(identity, driveIdentity(drive))) ?? null
  );
}

/** The stored selection, or null when nothing is selected. */
export function readDriveSelection(
  selections: WizardSelections
): DriveIdentity | null {
  if (!selections.drive) {
    return null;
  }
  return {
    id: selections.drive,
    name: selections.driveName || "",
    size: selections.driveSize,
    model: selections.driveModel,
    vendor: selections.driveVendor,
    serial: selections.driveSerial,
    serialUnique: selections.driveSerialUnique,
  };
}

/**
 * Record the full identity, not just the path, so it can be re-checked later.
 * `attached` is every drive the same scan listed.
 */
export function storeDriveSelection(
  drive: BlockDevice,
  attached: BlockDevice[]
) {
  const identity = driveIdentity(drive);
  wizardState.setSelections({
    drive: identity.id,
    driveName: identity.name,
    driveSize: identity.size,
    driveModel: identity.model,
    driveVendor: identity.vendor,
    driveSerial: identity.serial,
    driveVolumes: drive.volumes,
    driveSerialUnique: serialIsUnique(drive, attached),
    driveType: drive.device_type,
  });
}

export function clearDriveSelection() {
  wizardState.setSelections({
    drive: undefined,
    driveName: undefined,
    driveSize: undefined,
    driveModel: undefined,
    driveVendor: undefined,
    driveSerial: undefined,
    driveVolumes: undefined,
    driveSerialUnique: undefined,
    driveType: undefined,
  });
}

/** The success step to eject the written drive, when writing didn't. */
export function ejectStep(selections: WizardSelections): string[] {
  return selections.driveEjected ? [] : [localize("common.success.step_eject")];
}
