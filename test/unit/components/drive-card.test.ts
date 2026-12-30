import {
  expect,
  fixture,
  fixtureSync,
  html,
  waitUntil,
} from "@open-wc/testing";
import "@home-assistant/webawesome/dist/components/radio-group/radio-group.js";
import "../../../src/components/drive-card.js";
import type { DriveCard } from "../../../src/components/drive-card.js";
import { findByRole, fullA11ySnapshot } from "../helpers/a11y.js";
import { expectReadsLeftToRight } from "../helpers/bidi.js";

describe("drive-card", () => {
  it("renders with drive name", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="My USB Drive"></drive-card>
    `);

    const name = el.shadowRoot!.querySelector(".name");
    expect(name).to.exist;
    expect(name!.textContent).to.equal("My USB Drive");
  });

  // The name is built from the vendor and model, which the details repeat
  for (const [name, vendor, model] of [
    ["SanDisk Cruzer Blade USB Device", "SanDisk", "Cruzer Blade"],
    [
      "GenericSTORAGEDEVICEMultiCardReaderUSB",
      "Generic",
      "STORAGEDEVICEMultiCardReaderUSB",
    ],
  ]) {
    it(`wraps ${name} and its details instead of cutting them off`, async () => {
      // The drive list's width in the smallest window at 200% zoom
      const el = await fixture<DriveCard>(html`
        <drive-card
          style="width: 368px"
          name=${name}
          vendor=${vendor}
          model=${model}
          drive-size="32000000000"
        ></drive-card>
      `);

      /** The text of a line, as laid out */
      const text = (selector: string) => {
        const range = document.createRange();
        range.selectNodeContents(el.shadowRoot!.querySelector(selector)!);
        return range;
      };
      const size = el
        .shadowRoot!.querySelector(".size")!
        .getBoundingClientRect().left;

      expect(text(".name").getClientRects().length).to.be.greaterThan(1);
      for (const selector of [".name", ".details"]) {
        const shown = el.shadowRoot!.querySelector<HTMLElement>(selector)!;
        expect(shown.scrollWidth, selector).to.equal(shown.clientWidth);
        expect(
          text(selector).getBoundingClientRect().right,
          selector
        ).to.be.at.most(size);
      }
    });
  }

  it("shows a lock that says how to unlock a write-protected drive", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" disabled write-protected></drive-card>
    `);
    const lock = el.shadowRoot!.querySelector(".lock")!;
    expect(getComputedStyle(lock).pointerEvents).to.equal("auto");
    const tooltip = lock.querySelector("wa-tooltip")!;
    expect(tooltip.textContent).to.contain("slide the lock switch");
    expect(tooltip.open).to.be.false;
    lock.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    await waitUntil(() => tooltip.open);
    expect(lock.getAttribute("aria-label")).to.equal("Write-protected");

    el.writeProtected = false;
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".lock")).to.not.exist;
  });

  it("renders with formatted size", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" drive-size="32000000000"></drive-card>
    `);

    const size = el.shadowRoot!.querySelector(".size");
    expect(size).to.exist;
    expect(size!.textContent).to.equal("32 GB");
  });

  it("formats large sizes in TB", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" drive-size="2000000000000"></drive-card>
    `);

    const size = el.shadowRoot!.querySelector(".size");
    expect(size!.textContent).to.equal("2 TB");
  });

  it("displays 0 bytes for zero size", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" drive-size="0"></drive-card>
    `);

    const size = el.shadowRoot!.querySelector(".size");
    expect(size!.textContent).to.equal("0 bytes");
  });

  it("shows the selected indicator when checked", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test"></drive-card>
    `);

    expect(el.shadowRoot!.querySelector(".badge")).to.be.null;

    el.checked = true;
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".badge")).to.exist;
  });

  for (const state of ["checked", "disabled"] as const) {
    it(`gives a highlighted card the ${state} border of any other`, async () => {
      const [plain, highlighted] = await Promise.all([
        fixture<DriveCard>(html`<drive-card name="Plain"></drive-card>`),
        fixture<DriveCard>(
          html`<drive-card name="Highlighted" highlight="Label"></drive-card>`
        ),
      ]);
      const card = (el: DriveCard) =>
        el.shadowRoot!.querySelector<HTMLElement>(".card")!;
      const border = (el: DriveCard) =>
        getComputedStyle(card(el)).borderTopColor;
      // Read the end state, not a color on its way there
      for (const el of [plain, highlighted]) card(el).style.transition = "none";
      expect(border(highlighted)).to.not.equal(border(plain));

      for (const el of [plain, highlighted]) {
        el[state] = true;
        await el.updateComplete;
      }
      expect(border(highlighted)).to.equal(border(plain));
    });
  }

  it("reports disabled to assistive technology", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" disabled></drive-card>
    `);

    expect(el.getAttribute("aria-disabled")).to.equal("true");
    expect(el.tabIndex).to.equal(-1);
  });

  it("displays disabled reason when provided", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card
        name="Test"
        highlight="Compute Module eMMC"
        disabled
        disabled-reason="Drive is too small"
      ></drive-card>
    `);

    const details = el.shadowRoot!.querySelector(".details");
    expect(details!.textContent!.trim()).to.equal("Drive is too small");
  });

  it("fades a disabled drive but not the reason it can't be picked", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card
        name="Test"
        highlight="Compute Module eMMC"
        disabled
        disabled-reason="Drive is too small"
      ></drive-card>
    `);
    const opacity = (selector: string) =>
      getComputedStyle(el.shadowRoot!.querySelector(selector)!).opacity;

    for (const selector of [
      ".icon-container",
      ".highlight",
      ".name",
      ".size",
    ]) {
      expect(opacity(selector), selector).to.equal("0.5");
    }
    // Opacity on any of these would fade the reason with it
    for (const selector of [".card", ".info", ".details"]) {
      expect(opacity(selector), selector).to.equal("1");
    }
    // Web Awesome's radio fades its whole host when disabled
    expect(getComputedStyle(el).opacity, "host").to.equal("1");
    const reason = getComputedStyle(
      el.shadowRoot!.querySelector(".details")!
    ).color;

    el.disabled = false;
    await el.updateComplete;
    expect(opacity(".name")).to.equal("1");
    // Nor is the reason paler than an available drive's details
    expect(
      getComputedStyle(el.shadowRoot!.querySelector(".details")!).color
    ).to.equal(reason);
  });

  it("renders SD card icon for sd_card type", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" device-type="sd_card"></drive-card>
    `);

    const icon = el.shadowRoot!.querySelector(".icon-container svg");
    expect(icon).to.exist;
  });

  it("renders USB icon for usb_drive type", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" device-type="usb_drive"></drive-card>
    `);

    const icon = el.shadowRoot!.querySelector(".icon-container svg");
    expect(icon).to.exist;
  });

  it("renders SSD icon for ssd type", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" device-type="ssd"></drive-card>
    `);

    const icon = el.shadowRoot!.querySelector(".icon-container svg");
    expect(icon).to.exist;
  });

  it("renders HDD icon for hdd type", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" device-type="hdd"></drive-card>
    `);

    const icon = el.shadowRoot!.querySelector(".icon-container svg");
    expect(icon).to.exist;
  });

  it("renders SSD icon for nvme type", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" device-type="nvme"></drive-card>
    `);

    const icon = el.shadowRoot!.querySelector(".icon-container svg");
    expect(icon).to.exist;
  });

  it("renders generic icon for unknown type", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" device-type="unknown"></drive-card>
    `);

    const icon = el.shadowRoot!.querySelector(".icon-container svg");
    expect(icon).to.exist;
  });

  // The icon only pictures the drive's kind; the card's text names the drive
  it("keeps its icon from screen readers", async () => {
    await fixture<DriveCard>(html`
      <drive-card
        value="/dev/sda"
        name="SanDisk"
        device-type="sd_card"
      ></drive-card>
    `);
    const tree = await fullA11ySnapshot();

    expect(findByRole(tree, "image")).to.deep.equal([]);
    expect(findByRole(tree, "radio")[0]!.name).to.contain("SanDisk");
  });

  it("shows a highlight only when given one, and reads it with the drive", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" vendor="mmcblk0"></drive-card>
    `);
    expect(el.shadowRoot!.querySelector(".highlight")).to.be.null;

    el.highlight = "Compute Module eMMC";
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".highlight")!.textContent).to.equal(
      "Compute Module eMMC"
    );
    // The vendor and model stay
    expect(el.shadowRoot!.querySelector(".details")!.textContent).to.contain(
      "mmcblk0"
    );
    const tree = await fullA11ySnapshot();
    expect(findByRole(tree, "radio")[0]!.name).to.contain(
      "Compute Module eMMC"
    );
  });

  it("displays vendor and model in details", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" vendor="SanDisk" model="Ultra"></drive-card>
    `);

    const details = el.shadowRoot!.querySelector(".details");
    expect(details!.textContent!.trim()).to.equal("SanDisk Ultra");
  });

  it("does not repeat a vendor the model already starts with", async () => {
    for (const [vendor, model, expected] of [
      ["Samsung", "Samsung EVO Plus", "Samsung EVO Plus"],
      ["APPLE", "Apple SD Card Reader", "Apple SD Card Reader"],
      ["Samsung", "Samsung", "Samsung"],
      // Only a whole word counts
      ["Sam", "Samsung EVO Plus", "Sam Samsung EVO Plus"],
    ]) {
      const el = await fixture<DriveCard>(html`
        <drive-card name="Test" vendor=${vendor} model=${model}></drive-card>
      `);

      const details = el.shadowRoot!.querySelector(".details");
      expect(details!.textContent!.trim()).to.equal(expected);
    }
  });

  // Windows and Linux often name a drive after its vendor and model
  it("shows the drive's kind instead of repeating a name made of its vendor and model", async () => {
    for (const [name, vendor, model] of [
      ["Generic USB Flash Disk", "Generic", "USB Flash Disk"],
      ["Linux File-Stor Gadget", "Linux", "File-Stor Gadget"],
      ["generic  usb flash disk", "Generic", "USB Flash Disk"],
      // Linux names it vendor and model, the label drops the repeated vendor
      ["Kingston Kingston DataTraveler", "Kingston", "Kingston DataTraveler"],
      // Windows takes the vendor from inside the friendly name
      ["ADATA USB Flash Drive", "USB", "Flash Drive"],
      // Windows leaves the spaces out of some names
      [
        "GenericSTORAGEDEVICEMultiCardReaderUSB",
        "Generic",
        "STORAGEDEVICEMultiCardReaderUSB",
      ],
    ]) {
      const el = await fixture<DriveCard>(html`
        <drive-card
          name=${name}
          vendor=${vendor}
          model=${model}
          device-type="usb_drive"
        ></drive-card>
      `);

      const details = el.shadowRoot!.querySelector(".details");
      expect(details!.textContent!.trim(), name).to.equal("USB drive");
    }
  });

  it("still shows the vendor and model when the name only shares part of a word with them", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card
        name="SanDiskette"
        vendor="SanDisk"
        model=""
        device-type="usb_drive"
      ></drive-card>
    `);

    const details = el.shadowRoot!.querySelector(".details");
    expect(details!.textContent).to.contain("SanDisk");
  });

  it("displays type label when vendor/model not provided", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" device-type="usb_drive"></drive-card>
    `);

    const details = el.shadowRoot!.querySelector(".details");
    expect(details!.textContent!.trim()).to.equal("USB drive");
  });

  it("shows the device path in quiet monospace below the details", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" model="Ultra" value="/dev/sdb"></drive-card>
    `);

    const details = el.shadowRoot!.querySelector(".details")!;
    const path = el.shadowRoot!.querySelector(".path")!;
    expect(path.textContent).to.equal("/dev/sdb");
    expect(details.nextElementSibling).to.equal(path);
    expect(getComputedStyle(path).fontFamily).to.contain("monospace");
    expect(getComputedStyle(path).color).to.equal(
      getComputedStyle(details).color
    );
  });

  it("keeps the path on a drive that can't be picked", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card
        name="Test"
        value="/dev/sdb"
        disabled
        disabled-reason="Drive is too small"
      ></drive-card>
    `);

    expect(el.shadowRoot!.querySelector(".path")!.textContent).to.equal(
      "/dev/sdb"
    );
  });

  it("reads the path left to right in a right-to-left language", async () => {
    for (const path of ["/dev/sdb", "\\\\.\\PhysicalDrive2"]) {
      const el = await fixture<DriveCard>(html`
        <drive-card dir="rtl" name="Test" value=${path}></drive-card>
      `);

      expectReadsLeftToRight(el.shadowRoot!.querySelector(".path")!);
    }
  });

  it("is titled by its volumes' names, with the device's name below", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card
        name="Flash Disk"
        model="Flash Disk"
        value="/dev/disk5"
        .volumes=${["Robi", "Backup"]}
      ></drive-card>
    `);

    const name = el.shadowRoot!.querySelector(".name")!;
    expect(name.textContent!.replace(/\s+/g, " ").trim()).to.equal(
      "Robi and Backup"
    );
    expect(name.querySelectorAll("bdi")).to.have.length(2);
    expect(
      el.shadowRoot!.querySelector(".details")!.textContent!.trim()
    ).to.equal("Flash Disk");
    expect(el.shadowRoot!.querySelector(".path")!.textContent).to.equal(
      "/dev/disk5"
    );
  });

  it("describes a drive with volumes by its model when it has no name", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card
        vendor="SanDisk"
        model="Ultra"
        .volumes=${["PHOTOS"]}
      ></drive-card>
    `);

    expect(
      el.shadowRoot!.querySelector(".details")!.textContent!.trim()
    ).to.equal("SanDisk Ultra");
  });

  it("keeps the device's name as the title without mounted volumes", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Flash Disk" vendor="SanDisk" model="Ultra"></drive-card>
    `);

    expect(el.shadowRoot!.querySelector(".name")!.textContent!.trim()).to.equal(
      "Flash Disk"
    );
    expect(
      el.shadowRoot!.querySelector(".details")!.textContent!.trim()
    ).to.equal("SanDisk Ultra");
  });

  it("leaves out the path line without a path", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test"></drive-card>
    `);

    expect(el.shadowRoot!.querySelector(".path")).to.be.null;
  });

  it("has the correct structure", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test"></drive-card>
    `);

    expect(el.shadowRoot!.querySelector(".card")).to.exist;
    expect(el.shadowRoot!.querySelector(".icon-container")).to.exist;
    expect(el.shadowRoot!.querySelector(".info")).to.exist;
    expect(el.shadowRoot!.querySelector(".name")).to.exist;
    expect(el.shadowRoot!.querySelector(".details")).to.exist;
    expect(el.shadowRoot!.querySelector(".size")).to.exist;
  });

  it("stores value property", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card value="/dev/sda" name="Test"></drive-card>
    `);

    expect(el.value).to.equal("/dev/sda");
  });

  it("stores name property", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="My Drive"></drive-card>
    `);

    expect(el.name).to.equal("My Drive");
  });

  it("stores driveSize property", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" drive-size="64000000000"></drive-card>
    `);

    expect(el.driveSize).to.equal(64000000000);
  });

  it("stores deviceType property", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" device-type="usb_drive"></drive-card>
    `);

    expect(el.deviceType).to.equal("usb_drive");
  });

  it("stores model property", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" model="XYZ123"></drive-card>
    `);

    expect(el.model).to.equal("XYZ123");
  });

  it("stores vendor property", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" vendor="Samsung"></drive-card>
    `);

    expect(el.vendor).to.equal("Samsung");
  });

  it("stores disabled property", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" disabled></drive-card>
    `);

    expect(el.disabled).to.be.true;
  });

  it("stores disabledReason property", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card name="Test" disabled-reason="Too small"></drive-card>
    `);

    expect(el.disabledReason).to.equal("Too small");
  });

  it("exposes radio semantics", async () => {
    const el = await fixture<DriveCard>(html`
      <drive-card value="/dev/sda" name="Test"></drive-card>
    `);

    expect(el.getAttribute("role")).to.equal("radio");
    expect(el.getAttribute("aria-checked")).to.equal("false");
  });

  // Keyboard handling belongs to <wa-radio-group>; these check the contract.
  describe("inside a wa-radio-group", () => {
    // See device-card: fixture() on a non-Lit root waits on rAF and hangs.
    const group = async () => {
      const root = fixtureSync<HTMLElement>(html`
        <wa-radio-group radio-tag="drive-card" aria-label="Target drive">
          <drive-card
            .value=${"a"}
            .name=${"A"}
            .driveSize=${64e9}
          ></drive-card>
          <drive-card
            .value=${"small"}
            .name=${"Too small"}
            .driveSize=${1e9}
            .disabled=${true}
            .disabledReason=${"\u26a0 Minimum 8 GB required"}
          ></drive-card>
          <drive-card
            .value=${"c"}
            .name=${"C"}
            .driveSize=${32e9}
          ></drive-card>
        </wa-radio-group>
      `);
      await (root as HTMLElement & { updateComplete: Promise<unknown> })
        .updateComplete;
      await Promise.all(
        Array.from(
          root.querySelectorAll<DriveCard>("drive-card"),
          (c) => c.updateComplete
        )
      );
      return root;
    };

    const cards = (root: HTMLElement) =>
      Array.from(root.querySelectorAll<DriveCard>("drive-card"));

    // See device-card: the group forwards aria-label to its shadow fieldset.
    it("names the radiogroup from the group's aria-label", async () => {
      await group();
      const groups = findByRole(await fullA11ySnapshot(), "radiogroup");

      expect(groups).to.have.length(1);
      expect(groups[0]!.name).to.equal("Target drive");
    });

    it("tells identical drives apart by path in their accessible names", async () => {
      const root = fixtureSync<HTMLElement>(html`
        <wa-radio-group radio-tag="drive-card" aria-label="Target drive">
          ${["/dev/sdb", "/dev/sdc"].map(
            (path) => html`
              <drive-card
                .value=${path}
                .name=${"Flash Disk"}
                .driveSize=${32e9}
              ></drive-card>
            `
          )}
        </wa-radio-group>
      `);
      await (root as HTMLElement & { updateComplete: Promise<unknown> })
        .updateComplete;
      await Promise.all(cards(root).map((c) => c.updateComplete));

      const radios = findByRole(await fullA11ySnapshot(), "radio");

      expect(radios).to.have.length(2);
      expect(radios[0]!.name).to.contain("Flash Disk").and.contain("/dev/sdb");
      expect(radios[1]!.name).to.contain("Flash Disk").and.contain("/dev/sdc");
    });

    it("keeps a disabled drive out of the tab order", async () => {
      const root = await group();
      const [, small] = cards(root);

      expect(small!.getAttribute("aria-disabled")).to.equal("true");
      expect(small!.tabIndex).to.equal(-1);
    });

    it("skips disabled drives when arrowing through the list", async () => {
      const root = await group();
      const list = cards(root);

      list[0]!.click();
      await (root as HTMLElement & { updateComplete: Promise<unknown> })
        .updateComplete;

      root.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })
      );
      await (root as HTMLElement & { updateComplete: Promise<unknown> })
        .updateComplete;

      // a -> c, skipping the too-small drive in between.
      expect((root as HTMLElement & { value: string }).value).to.equal("c");
      expect(list[1]!.checked).to.be.false;
    });

    it("does not select a disabled drive on click", async () => {
      const root = await group();
      const [, small] = cards(root);

      small!.click();
      await (root as HTMLElement & { updateComplete: Promise<unknown> })
        .updateComplete;

      expect(small!.checked).to.be.false;
    });
  });
});
