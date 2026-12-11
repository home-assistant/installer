import { expect } from "@open-wc/testing";
import type { ListedDrive } from "../../../src/api/types.js";
import { MOCK_MANIFEST } from "../../../src/api/mock-data.js";
import { wizardState } from "../../../src/state/wizard-state.js";
import {
  driveIdentity,
  driveModelLabel,
  clearDriveSelection,
  distrustSharedSerial,
  findDrive,
  isSameDrive,
  getDriveFit,
  isComputeModuleEmmc,
  readDriveSelection,
  expectedDevice,
  storeDriveSelection,
} from "../../../src/utils/drive-selection.js";

const config = MOCK_MANIFEST.devices[0].haos;

const makeDrive = (overrides: Partial<ListedDrive> = {}): ListedDrive => ({
  id: "/dev/sda",
  name: "USB Drive",
  size: 32 * 1000 * 1000 * 1000,
  device_type: "usb_drive",
  removable: true,
  model: "Ultra Fit",
  vendor: "SanDisk",
  serial: "STICK-A",
  volumes: [],
  serial_unique: true,
  ...overrides,
});

describe("drive-selection", () => {
  afterEach(() => wizardState.reset());

  describe("isSameDrive", () => {
    it("rejects an identical stick or a missing previously known serial", () => {
      const selected = driveIdentity(makeDrive());
      for (const serial of ["STICK-B", null, undefined]) {
        expect(isSameDrive(selected, driveIdentity(makeDrive({ serial })))).to
          .be.false;
      }
      expect(isSameDrive(selected, driveIdentity(makeDrive()))).to.be.true;
    });

    it("keeps the existing fallback for drives without a serial", () => {
      expect(
        isSameDrive(
          driveIdentity(makeDrive({ serial: null, model: null, vendor: null })),
          driveIdentity(
            makeDrive({
              serial: undefined,
              model: undefined,
              vendor: undefined,
            })
          )
        )
      ).to.be.true;
    });

    it("accepts a newly discovered serial but still checks the other metadata", () => {
      const selected = driveIdentity(makeDrive({ serial: null }));
      expect(isSameDrive(selected, driveIdentity(makeDrive()))).to.be.true;
      for (const change of [
        { id: "/dev/sdb" },
        { size: 1 },
        { model: null },
        { vendor: null },
      ]) {
        expect(isSameDrive(selected, driveIdentity(makeDrive(change)))).to.be
          .false;
      }
    });

    it("rejects another device that took over the same path", () => {
      expect(
        isSameDrive(
          driveIdentity(makeDrive()),
          driveIdentity(makeDrive({ model: "Cruzer Blade" }))
        )
      ).to.be.false;
    });

    it("ignores the display name, which can change with mount state", () => {
      expect(
        isSameDrive(
          driveIdentity(makeDrive()),
          driveIdentity(makeDrive({ name: "SANDISK (E:)" }))
        )
      ).to.be.true;
    });

    it("never matches an unknown size", () => {
      const unknown = { ...driveIdentity(makeDrive()), size: undefined };
      expect(isSameDrive(unknown, driveIdentity(makeDrive()))).to.be.false;
    });
  });

  // The re-checks before erasing must accept exactly what the picker offers,
  // even when a drive it would hide matches on every identifying field.
  it("finds only drives the picker would offer", () => {
    for (const hidden of [
      makeDrive({ removable: false }),
      makeDrive({ size: 15_200_000_000 - 1 }),
    ]) {
      expect(findDrive([hidden], driveIdentity(hidden), config)).to.be.null;
    }
    expect(findDrive([makeDrive()], driveIdentity(makeDrive()), config)).to
      .exist;
  });

  it("uses per-board nominal capacities with exact reported-byte boundaries", () => {
    const minimum = 15_200_000_000;
    const recommended = 30_400_000_000;
    expect(getDriveFit(minimum - 1, config)).to.equal("too-small");
    expect(getDriveFit(minimum, config)).to.equal("below-recommended");
    expect(getDriveFit(recommended - 1, config)).to.equal("below-recommended");
    expect(getDriveFit(recommended, config)).to.equal("recommended");
    expect(
      getDriveFit(minimum, {
        ...config,
        minimum_storage_bytes: config.recommended_storage_bytes,
      })
    ).to.equal("too-small");
  });

  it("accepts the reported capacity of nominal 16 GB and 32 GB media", () => {
    for (const size of [15_600_000_000, 15_931_539_456, 16_000_000_000]) {
      expect(getDriveFit(size, config)).to.equal("below-recommended");
    }
    expect(getDriveFit(31_914_983_424, config)).to.equal("recommended");
    expect(getDriveFit(8_000_000_000, config)).to.equal("too-small");
  });

  it("fails closed when capacity or board requirements are unknown", () => {
    for (const size of [undefined, 0, -1, NaN, Infinity]) {
      expect(getDriveFit(size, config)).to.equal("unavailable");
    }
    expect(getDriveFit(32_000_000_000)).to.equal("unavailable");
    expect(findDrive([makeDrive()], driveIdentity(makeDrive()))).to.be.null;
  });

  it("uses the selected serial when finding a drive", () => {
    const known = makeDrive();
    const unknown = makeDrive({ serial: null });
    expect(findDrive([known], driveIdentity(unknown), config)).to.equal(known);
    expect(findDrive([unknown], driveIdentity(known), config)).to.be.null;
    expect(
      findDrive(
        [makeDrive({ serial: "STICK-B" })],
        driveIdentity(known),
        config
      )
    ).to.be.null;
  });

  it("stores the full identity, not just the path", () => {
    const drive = makeDrive();
    storeDriveSelection(drive);

    expect(readDriveSelection(wizardState.getState().selections)).to.deep.equal(
      { ...driveIdentity(drive), serialUnique: true }
    );
    // Shown as the drive's icon on the confirmation screen
    expect(wizardState.getState().selections.driveType).to.equal("usb_drive");
    clearDriveSelection();
    expect(wizardState.getState().selections.driveType).to.be.undefined;
  });

  it("records whether the backend found the selected serial unique", () => {
    const selectedUnique = () =>
      expectedDevice(readDriveSelection(wizardState.getState().selections)!)
        .serial_unique;

    storeDriveSelection(makeDrive());
    expect(selectedUnique()).to.be.true;
    storeDriveSelection(makeDrive({ serial_unique: false }));
    expect(selectedUnique()).to.be.false;

    const drive = makeDrive();
    // A selection stored without the flag never lets the backend follow it
    expect(expectedDevice(driveIdentity(drive)).serial_unique).to.be.false;
    clearDriveSelection();
    expect(wizardState.getState().selections.driveSerialUnique).to.be.undefined;
  });

  it("keeps the volume names to show, apart from the identity", () => {
    const drive = makeDrive({ volumes: ["T7 Shield"] });
    storeDriveSelection(drive);

    expect(wizardState.getState().selections.driveVolumes).to.deep.equal([
      "T7 Shield",
    ]);
    // Reformatting renames the volumes, not the drive
    expect(
      isSameDrive(
        driveIdentity(drive),
        driveIdentity(makeDrive({ volumes: ["hassos-boot"] }))
      )
    ).to.be.true;
    clearDriveSelection();
    expect(wizardState.getState().selections.driveVolumes).to.be.undefined;
  });

  it("stops trusting a selected serial once a scan finds it shared", () => {
    const drive = makeDrive();
    const selected = () =>
      readDriveSelection(wizardState.getState().selections)!;
    storeDriveSelection(drive);

    distrustSharedSerial(selected(), drive);
    expect(selected().serialUnique).to.be.true;

    distrustSharedSerial(selected(), makeDrive({ serial_unique: false }));
    expect(selected().serialUnique).to.be.false;
    // Never unique again: the twin may be the drive still attached
    distrustSharedSerial(selected(), drive);
    expect(selected().serialUnique).to.be.false;
  });

  it("clears the serial when clearing or replacing the selection", () => {
    storeDriveSelection(makeDrive());
    clearDriveSelection();
    expect(wizardState.getState().selections.driveSerial).to.be.undefined;
    storeDriveSelection(makeDrive());
    storeDriveSelection(makeDrive({ serial: null }));
    expect(readDriveSelection(wizardState.getState().selections)?.serial).to.be
      .undefined;
  });
});

describe("driveModelLabel", () => {
  it("names the vendor once, even when the model already starts with it", () => {
    for (const [vendor, model, label] of [
      ["SanDisk", "Ultra", "SanDisk Ultra"],
      ["Samsung", "Samsung EVO Plus", "Samsung EVO Plus"],
      ["SAMSUNG", "Samsung EVO Plus", "Samsung EVO Plus"],
      // Only a whole word counts as the vendor
      ["Sam", "Samsung EVO Plus", "Sam Samsung EVO Plus"],
      [undefined, "Ultra", "Ultra"],
      ["SanDisk", undefined, "SanDisk"],
      [null, null, ""],
    ] as const) {
      expect(driveModelLabel(vendor, model), `${vendor} ${model}`).to.equal(
        label
      );
    }
  });
});

// Where the gadget's `mmcblk0` lands differs by OS
describe("isComputeModuleEmmc", () => {
  for (const drive of [
    { vendor: "mmcblk0", model: null },
    { vendor: null, model: " MMCBLK0 " },
    { vendor: null, model: null, name: "mmcblk0 USB Device" },
  ]) {
    it(`recognises ${JSON.stringify(drive)}`, () => {
      expect(isComputeModuleEmmc(makeDrive(drive))).to.be.true;
    });
  }

  for (const drive of [
    {},
    { vendor: "nvme0n1", model: null },
    { vendor: "mmcblk0p1", model: null },
    { vendor: null, model: null, name: "mmcblk01" },
    // A built-in SD reader on Linux, named after its kernel device
    { id: "/dev/mmcblk0", vendor: null, model: null, name: "mmcblk0" },
  ]) {
    it(`passes over ${JSON.stringify(drive)}`, () => {
      expect(isComputeModuleEmmc(makeDrive(drive))).to.be.false;
    });
  }
});
