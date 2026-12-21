import {
  expect,
  fixture,
  fixtureCleanup,
  fixtureSync,
  html,
  waitUntil,
} from "@open-wc/testing";
import "../../../../src/views/ha-hardware/device-selection-view.js";
import "../../../../src/views/ha-hardware/module-selection-view.js";
import "../../../../src/views/ha-hardware/cm4-used-view.js";
import { selectYellowModule } from "../../../../src/views/ha-hardware/module-selection-view.js";
import "../../../../src/views/ha-hardware/connect-instructions.js";
import "../../../../src/views/ha-hardware/before-you-start-view.js";
import "../../../../src/views/ha-hardware/connect-view.js";
import "../../../../src/views/ha-hardware/success-view.js";
import "../../../../src/views/sbc/confirmation-view.js";
import "../../../../src/views/sbc/drive-selection-view.js";
import "../../../../src/views/sbc/progress-view.js";
import type { HaHardwareDeviceSelectionView } from "../../../../src/views/ha-hardware/device-selection-view.js";
import type { HaHardwareConnectInstructions } from "../../../../src/views/ha-hardware/connect-instructions.js";
import type { CardButton } from "../../../../src/components/card-button.js";
import type { OptionCard } from "../../../../src/components/option-card.js";
import {
  HA_HARDWARE,
  findHaHardware,
  installerConfig,
  type HaHardwareId,
} from "../../../../src/state/ha-hardware.js";
import {
  MOCK_BLOCK_DEVICES,
  MOCK_MANIFEST,
} from "../../../../src/api/mock-data.js";
import type { FlashRequest } from "../../../../src/api/types.js";
import { wizardState } from "../../../../src/state/wizard-state.js";
import { wizardStep } from "../../../../src/components/wizard-steps.js";
import {
  isEligibleFlashTarget,
  storeDriveSelection,
} from "../../../../src/utils/drive-selection.js";
import { deferred, mockTauriIpc, restoreTauriIpc } from "../../tauri-ipc.js";
import { expectThemeLink } from "../../helpers/link-style.js";

function configFor(id: HaHardwareId) {
  const hardware = findHaHardware(id)!;
  if (hardware.installer) return installerConfig(hardware.installer);
  return MOCK_MANIFEST.devices.find(
    (device) => device.haos.board === hardware.manifestBoard
  )!.haos;
}

/** Selections as the device step leaves them. */
function select(id: HaHardwareId, name: string) {
  wizardState.startFlow("ha-hardware");
  wizardState.setSelection("device", findHaHardware(id)!.deviceId);
  wizardState.setSelection("haHardware", id);
  wizardState.setSelection("deviceName", name);
  wizardState.setSelection("deviceConfig", configFor(id));
}

const text = (root: ShadowRoot) => root.textContent!.replace(/\s+/g, " ");

/** The cards of the step `el` shows */
const cardsOf = (el: Element) => [
  ...el.shadowRoot!.querySelectorAll<CardButton>("device-card, option-card"),
];

/** Pick the card for `value` on the step `el` shows */
function pick(el: Element, value: string) {
  cardsOf(el)
    .find((card) => card.value === value)!
    .click();
}

describe("Home Assistant hardware views", () => {
  afterEach(() => {
    fixtureCleanup();
    restoreTauriIpc();
    wizardState.reset();
  });

  describe("device selection", () => {
    it("offers the Green, one Yellow and the Blue", async () => {
      wizardState.startFlow("ha-hardware");
      const el = await fixture(
        html`<ha-hardware-device-selection-view></ha-hardware-device-selection-view>`
      );
      await waitUntil(() => el.shadowRoot!.querySelector("device-card"));
      const cards = [...el.shadowRoot!.querySelectorAll("device-card")];
      expect(cards.map((card) => card.value)).to.deep.equal([
        "ha-green",
        "ha-yellow",
        "ha-blue",
      ]);
      expect(cards.map((card) => card.name)).to.deep.equal([
        "Home Assistant Green",
        "Home Assistant Yellow",
        "Home Assistant Blue",
      ]);
    });

    // Each goes on to its Before you start step, or the Yellow's to its
    // module, which decides the way
    it("has no question of its own for any device", async () => {
      for (const [id, name] of [
        ["green", "Home Assistant Green"],
        ["yellow-cm4", "Home Assistant Yellow with CM4"],
        ["blue", "Home Assistant Blue"],
      ] as const) {
        select(id, name);
        const el = await fixture<HaHardwareDeviceSelectionView>(
          html`<ha-hardware-device-selection-view></ha-hardware-device-selection-view>`
        );
        await waitUntil(() => el.shadowRoot!.querySelector("device-card"));
        expect(el.shadowRoot!.querySelector("info-dialog"), id).to.equal(null);
        expect(wizardStep("ha-hardware", "device")?.beforeNext).to.equal(
          undefined
        );
        fixtureCleanup();
      }
    });

    for (const [value, id, board] of [
      ["ha-green", "green", "green-installer"],
      ["ha-blue", "blue", "odroid-n2"],
    ] as const) {
      it(`selecting ${value} stores the ${board} board`, async () => {
        wizardState.startFlow("ha-hardware");
        const el = await fixture(
          html`<ha-hardware-device-selection-view></ha-hardware-device-selection-view>`
        );
        await waitUntil(() => el.shadowRoot!.querySelector("device-card"));
        pick(el, value);
        const selections = wizardState.getState().selections;
        expect(selections.device).to.equal(value);
        expect(selections.haHardware).to.equal(id);
        expect(selections.deviceConfig!.board).to.equal(board);
        expect(selections.deviceCatalogReady).to.equal(true);
        expect(
          wizardState.getState().steps.map((step) => step.id)
        ).not.to.include("module");
      });
    }

    it("selecting the Yellow leaves its compute module to the next step", async () => {
      wizardState.startFlow("ha-hardware");
      const el = await fixture(
        html`<ha-hardware-device-selection-view></ha-hardware-device-selection-view>`
      );
      await waitUntil(() => el.shadowRoot!.querySelector("device-card"));
      pick(el, "ha-yellow");
      const { selections, steps } = wizardState.getState();
      expect(selections.device).to.equal("ha-yellow");
      expect(selections.deviceName).to.equal("Home Assistant Yellow");
      expect(selections.haHardware).to.equal(undefined);
      expect(selections.deviceConfig).to.equal(undefined);
      expect(selections.yellowModules!.map(({ id }) => id)).to.deep.equal([
        "yellow-cm4",
        "yellow-cm4-rpiboot",
        "yellow-cm5",
      ]);
      expect(steps.map((step) => step.id).slice(0, 3)).to.deep.equal([
        "device",
        "module",
        "drive",
      ]);
    });

    it("keeps the compute module when the Yellow is picked again", async () => {
      select("yellow-cm5", "Home Assistant Yellow with CM5");
      storeDriveSelection(MOCK_BLOCK_DEVICES[2], []);
      const el = await fixture(
        html`<ha-hardware-device-selection-view></ha-hardware-device-selection-view>`
      );
      await waitUntil(() => el.shadowRoot!.querySelector("device-card"));
      pick(el, "ha-yellow");
      const { selections } = wizardState.getState();
      expect(selections.haHardware).to.equal("yellow-cm5");
      expect(selections.deviceName).to.equal("Home Assistant Yellow with CM5");
      expect(selections.drive).to.equal(MOCK_BLOCK_DEVICES[2].id);
    });

    it("asks for the compute module again after another device", async () => {
      select("yellow-cm5", "Home Assistant Yellow with CM5");
      const el = await fixture(
        html`<ha-hardware-device-selection-view></ha-hardware-device-selection-view>`
      );
      await waitUntil(() => el.shadowRoot!.querySelector("device-card"));
      pick(el, "ha-green");
      expect(
        wizardState.getState().steps.map((step) => step.id)
      ).not.to.include("module");

      pick(el, "ha-yellow");
      const { selections, steps } = wizardState.getState();
      expect(selections.haHardware).to.equal(undefined);
      expect(selections.deviceName).to.equal("Home Assistant Yellow");
      expect(selections.deviceConfig).to.equal(undefined);
      expect(steps.map((step) => step.id)).to.include("module");
      expect(wizardStep("ha-hardware", "module")!.ready!(selections)).to.equal(
        false
      );
    });

    it("hands on the compute modules again when the catalog reloads", async () => {
      // Back from the module step reloads the catalog, which may have changed
      select("yellow-cm4", "Home Assistant Yellow with CM4");
      wizardState.setSelection("yellowModules", []);
      const el = await fixture(
        html`<ha-hardware-device-selection-view></ha-hardware-device-selection-view>`
      );
      await waitUntil(() => el.shadowRoot!.querySelector("device-card"));
      expect(
        wizardState.getState().selections.yellowModules!.map(({ id }) => id)
      ).to.deep.equal(["yellow-cm4", "yellow-cm4-rpiboot", "yellow-cm5"]);
    });

    it("leaves out the Blue and the CM5 when the catalog lacks their boards", async () => {
      wizardState.startFlow("ha-hardware");
      const manifest = deferred<typeof MOCK_MANIFEST>();
      mockTauriIpc(() => manifest.promise);
      const el = await fixture(
        html`<ha-hardware-device-selection-view></ha-hardware-device-selection-view>`
      );
      manifest.resolve({ ...MOCK_MANIFEST, devices: [] });
      await waitUntil(() => el.shadowRoot!.querySelector("device-card"));
      const values = [...el.shadowRoot!.querySelectorAll("device-card")].map(
        (card) => card.value
      );
      expect(values).to.deep.equal(["ha-green", "ha-yellow"]);
      pick(el, "ha-yellow");
      expect(
        wizardState.getState().selections.yellowModules!.map(({ id }) => id)
      ).to.deep.equal(["yellow-cm4"]);
    });

    it("forgets the drive when switching to another device", async () => {
      select("yellow-cm4", "Home Assistant Yellow with CM4");
      storeDriveSelection(MOCK_BLOCK_DEVICES[2], []);
      const el = await fixture(
        html`<ha-hardware-device-selection-view></ha-hardware-device-selection-view>`
      );
      await waitUntil(() => el.shadowRoot!.querySelector("device-card"));
      pick(el, "ha-yellow");
      expect(wizardState.getState().selections.drive).to.equal(
        MOCK_BLOCK_DEVICES[2].id
      );

      pick(el, "ha-green");
      expect(wizardState.getState().selections.drive).to.equal(undefined);
    });

    it("forgets the drive when the previous device was cleared", async () => {
      // A catalog refresh can drop the selected device but leave its drive
      select("blue", "Home Assistant Blue");
      storeDriveSelection(MOCK_BLOCK_DEVICES[2], []);
      wizardState.setSelection("haHardware", undefined);
      const el = await fixture(
        html`<ha-hardware-device-selection-view></ha-hardware-device-selection-view>`
      );
      await waitUntil(() => el.shadowRoot!.querySelector("device-card"));
      pick(el, "ha-green");
      expect(wizardState.getState().selections.drive).to.equal(undefined);
    });
  });

  describe("before you start", () => {
    const render = async (id: HaHardwareId, name: string) => {
      select(id, name);
      const el = await fixture(
        html`<ha-hardware-before-you-start-view></ha-hardware-before-you-start-view>`
      );
      return el.shadowRoot!;
    };

    for (const [id, name, requirements, erases, backUp] of [
      [
        "green",
        "Home Assistant Green",
        ["One microSD card", "A microSD card reader"],
        "the Home Assistant Green will be fully wiped",
        "Ensure you back up your Home Assistant Green before you get started.",
      ],
      [
        "yellow-cm4",
        "Home Assistant Yellow with CM4",
        ["One USB drive", "A free USB port"],
        "the Home Assistant Yellow will be fully wiped",
        "Ensure you back up your Home Assistant Yellow before you get started.",
      ],
      [
        "blue",
        "Home Assistant Blue",
        ["A No. 2 hex key", "A USB eMMC adapter"],
        "All data on the Blue will be deleted",
        "Ensure you back up your Home Assistant Blue before you get started.",
      ],
    ] as const) {
      it(`says what reinstalling the ${id} needs and erases`, async () => {
        const root = await render(id, name);
        expect(root.querySelector("h2")!.textContent).to.equal(
          "Before you start"
        );
        const items = [...root.querySelectorAll("li")].map((li) =>
          li.textContent!.trim()
        );
        expect(items).to.have.length(2);
        requirements.forEach((start, index) =>
          expect(items[index]).to.match(new RegExp(`^${start}`))
        );
        expect(text(root)).to.contain(erases);
        expect(text(root)).to.contain(backUp);
        if (id === "yellow-cm4") {
          // The step before just asked whether this one was used before
          expect(root.querySelector(".subtitle")).to.equal(null);
          expect(root.querySelector(".note")).to.equal(null);
          // A new kit seats its CM4 as Nabu Casa's guide shows, up to the
          // install, which this installer does
          expect(text(root)).to.contain(
            'up to "Reassembling your Home Assistant Yellow"'
          );
          expect(
            [...root.querySelectorAll<HTMLAnchorElement>(".content > p a")].map(
              (a) => a.href
            )
          ).to.deep.equal([
            "https://support.nabucasa.com/hc/en-us/articles/25298668266269",
          ]);
        } else {
          // It ships with Home Assistant, which the subtitle says first
          expect(root.querySelector(".subtitle")!.textContent).to.match(
            /Home Assistant( OS)? installed|preinstalled/
          );
          // and the note when to go on anyway, and that going on erases it
          const note = root
            .querySelector(".note")!
            .textContent!.replace(/\s+/g, " ")
            .trim();
          expect(note).to.contain(
            `fresh start, as it erases everything on the ${id === "green" ? "Green" : "Blue"}.`
          );
          // A new one only needs plugging in, where it ships ready to use
          const host = root.querySelector<HTMLAnchorElement>(".note a");
          // Either may still run the Home Assistant OS it shipped with,
          // which only answers on its port
          const address = "homeassistant.local:8123";
          // The likelier case first, then when to reinstall anyway
          expect(note).to.match(
            /^Setting up a new (Green|Blue)\? You don't need this installer\. Connect Ethernet, then power, then open /
          );
          expect(note).to.contain(`then open ${address}. Only reinstall if`);
          expect(host!.textContent).to.equal(address);
          expect(host!.href).to.equal(`http://${address}/`);
          // A Green can often be reset with its button instead; Nabu Casa
          // has no such article for the Blue
          const reset = root.querySelectorAll<HTMLAnchorElement>(".note a")[1];
          if (id === "green") {
            expect(note).to.match(
              /Only reinstall if .* fresh start, .*\. Try a reset first: /
            );
            expect(reset.textContent).to.contain("How to reset your Green");
            expect(reset.href).to.equal(
              "https://support.nabucasa.com/hc/en-us/articles/25161225495837"
            );
          } else {
            expect(reset).to.equal(undefined);
          }
        }
        const link = root.querySelector<HTMLAnchorElement>("section a")!;
        expect(link.textContent).to.contain("How to back up your data");
        expect(link.href).to.equal(
          "https://www.home-assistant.io/common-tasks/general/backups/"
        );
      });
    }

    it("shows nothing for a module written with rpiboot, which its Connect step covers", async () => {
      for (const [id, name] of [
        ["yellow-cm4-rpiboot", "Home Assistant Yellow with CM4"],
        ["yellow-cm5", "Home Assistant Yellow with CM5"],
      ] as const) {
        const root = await render(id, name);
        expect(root.querySelector("h2"), id).to.equal(null);
        fixtureCleanup();
      }
    });
  });

  describe("compute module selection", () => {
    /** Selections as the module step leaves them for `id`. */
    function selectModule(id: HaHardwareId) {
      wizardState.setSelection("haHardware", id);
      wizardState.setSelection("deviceConfig", configFor(id));
    }

    /** Selections as the device step leaves them for the Yellow. */
    function pickYellow() {
      wizardState.startFlow("ha-hardware");
      wizardState.setSelection("device", "ha-yellow");
      wizardState.setSelection("deviceName", "Home Assistant Yellow");
      wizardState.setSelection("yellowModules", [
        { id: "yellow-cm4", config: configFor("yellow-cm4") },
        { id: "yellow-cm4-rpiboot", config: configFor("yellow-cm4-rpiboot") },
        { id: "yellow-cm5", config: configFor("yellow-cm5") },
      ]);
    }

    it("offers one card per module, as the doc's CM4 or CM5", async () => {
      pickYellow();
      const el = await fixture(
        html`<ha-hardware-module-selection-view></ha-hardware-module-selection-view>`
      );
      const cards = [
        ...el.shadowRoot!.querySelectorAll<OptionCard>("option-card"),
      ];
      expect(cards.map((card) => card.value)).to.deep.equal(["cm4", "cm5"]);
      expect(cards.map((card) => card.heading)).to.deep.equal([
        "Compute Module 4",
        "Compute Module 5",
      ]);
      expect(text(el.shadowRoot!)).to.contain("4 or 5 inside");
    });

    for (const [card, id, next, connects] of [
      // Until the next step says it is new, the way that works for any
      ["cm4", "yellow-cm4-rpiboot", "used", true],
      ["cm5", "yellow-cm5", "connect", true],
    ] as const) {
      it(`goes on from the ${card} card to ${next}`, async () => {
        pickYellow();
        const el = await fixture(
          html`<ha-hardware-module-selection-view></ha-hardware-module-selection-view>`
        );
        let wentOn = 0;
        el.addEventListener("wizard-next", () => wentOn++);
        pick(el, card);
        expect(wentOn).to.equal(1);
        const { selections, steps } = wizardState.getState();
        expect(selections.haHardware).to.equal(id);
        expect(selections.deviceConfig!.board).to.equal("yellow");
        const ids = steps.map((step) => step.id);
        expect(ids[ids.indexOf("module") + 1]).to.equal(next);
        expect(ids.includes("connect")).to.equal(connects);
      });
    }

    it("offers only the modules the catalog has", async () => {
      pickYellow();
      wizardState.setSelection("yellowModules", [
        { id: "yellow-cm4", config: configFor("yellow-cm4") },
      ]);
      const cm4Only = await fixture(
        html`<ha-hardware-module-selection-view></ha-hardware-module-selection-view>`
      );
      expect(cardsOf(cm4Only).map((card) => card.value)).to.deep.equal(["cm4"]);
      fixtureCleanup();

      wizardState.setSelection("yellowModules", undefined);
      const none = await fixture(
        html`<ha-hardware-module-selection-view></ha-hardware-module-selection-view>`
      );
      expect(cardsOf(none)).to.deep.equal([]);
    });

    it("keeps the module when the catalog lacks the one asked for", () => {
      pickYellow();
      wizardState.setSelection("yellowModules", [
        { id: "yellow-cm4", config: configFor("yellow-cm4") },
      ]);
      selectModule("yellow-cm4");
      expect(selectYellowModule("yellow-cm5")).to.equal(false);
      expect(wizardState.getState().selections.haHardware).to.equal(
        "yellow-cm4"
      );
    });

    it("keeps a CM4's answer when picked again from the next step", async () => {
      pickYellow();
      wizardState.setSelection("haHardware", "yellow-cm4");
      wizardState.setSelection("deviceConfig", configFor("yellow-cm4"));
      const el = await fixture(
        html`<ha-hardware-module-selection-view></ha-hardware-module-selection-view>`
      );
      pick(el, "cm4");
      expect(wizardState.getState().selections.haHardware).to.equal(
        "yellow-cm4"
      );
    });

    it("skips the used-before question when the catalog has one way for a CM4", async () => {
      pickYellow();
      wizardState.setSelection("yellowModules", [
        { id: "yellow-cm4", config: configFor("yellow-cm4") },
      ]);
      const el = await fixture(
        html`<ha-hardware-module-selection-view></ha-hardware-module-selection-view>`
      );
      pick(el, "cm4");
      const ids = wizardState.getState().steps.map((step) => step.id);
      expect(wizardState.getState().selections.haHardware).to.equal(
        "yellow-cm4"
      );
      expect(ids).not.to.include("used");
      expect(ids).to.include("before");
    });

    for (const [value, id, name, board, next] of [
      [
        "yellow-cm4",
        "yellow-cm4",
        "Home Assistant Yellow with CM4",
        "yellow-installer",
        "before",
      ],
      [
        "yellow-cm4-rpiboot",
        "yellow-cm4-rpiboot",
        "Home Assistant Yellow with CM4",
        "yellow",
        "connect",
      ],
    ] as const) {
      it(`the used-before step's ${value} card stores the ${board} board and goes on to ${next}`, async () => {
        pickYellow();
        selectModule("yellow-cm4-rpiboot");
        const el = await fixture(
          html`<ha-hardware-cm4-used-view></ha-hardware-cm4-used-view>`
        );
        expect(el.shadowRoot!.querySelector("h2")!.textContent).to.equal(
          "Has this Compute Module 4 been used before?"
        );
        let wentOn = 0;
        el.addEventListener("wizard-next", () => wentOn++);
        pick(el, value);
        expect(wentOn).to.equal(1);
        const { selections, steps } = wizardState.getState();
        expect(selections.haHardware).to.equal(id);
        expect(selections.deviceName).to.equal(name);
        expect(selections.deviceConfig!.board).to.equal(board);
        const ids = steps.map((step) => step.id);
        expect(ids[ids.indexOf("used") + 1]).to.equal(next);
      });
    }

    it("forgets the drive when the way to write the module changes", async () => {
      pickYellow();
      const el = await fixture(
        html`<ha-hardware-module-selection-view></ha-hardware-module-selection-view>`
      );
      pick(el, "cm4");
      storeDriveSelection(MOCK_BLOCK_DEVICES[2], []);

      pick(el, "cm4");
      expect(wizardState.getState().selections.drive).to.equal(
        MOCK_BLOCK_DEVICES[2].id
      );

      pick(el, "cm5");
      expect(wizardState.getState().selections.drive).to.equal(undefined);
    });

    it("takes the compute module's storage from the reloaded catalog", async () => {
      // Back on the device step, the catalog reloaded and changed the CM5's
      pickYellow();
      wizardState.setSelection("haHardware", "yellow-cm5");
      wizardState.setSelection("deviceConfig", configFor("yellow-cm5"));
      const reloaded = {
        ...configFor("yellow-cm5"),
        minimum_storage_bytes: 64_000_000_000,
      };
      wizardState.setSelection("yellowModules", [
        { id: "yellow-cm4", config: configFor("yellow-cm4") },
        { id: "yellow-cm5", config: reloaded },
      ]);
      await fixture(
        html`<ha-hardware-module-selection-view></ha-hardware-module-selection-view>`
      );
      expect(wizardState.getState().selections.deviceConfig).to.equal(reloaded);
    });

    it("drops a compute module the catalog no longer offers", async () => {
      pickYellow();
      wizardState.setSelection("haHardware", "yellow-cm5");
      wizardState.setSelection("deviceConfig", configFor("yellow-cm5"));
      wizardState.setSelection("yellowModules", [
        { id: "yellow-cm4", config: configFor("yellow-cm4") },
      ]);
      await fixture(
        html`<ha-hardware-module-selection-view></ha-hardware-module-selection-view>`
      );
      const selections = wizardState.getState().selections;
      expect(selections.haHardware).to.equal(undefined);
      expect(selections.deviceConfig).to.equal(undefined);
    });
  });

  it("accepts small drives for the installers only", () => {
    const smallCard = { ...MOCK_BLOCK_DEVICES[0], size: 2_000_000_000 };
    for (const hardware of HA_HARDWARE) {
      expect(isEligibleFlashTarget(smallCard, configFor(hardware.id))).to.equal(
        !!hardware.installer,
        hardware.id
      );
    }
  });

  describe("connect instructions", () => {
    // The stub shadows the prototype getter; deleting it restores the real UA.
    afterEach(() => {
      delete (window.navigator as { userAgent?: string }).userAgent;
    });

    for (const [id, expected] of [
      ["green", ["Connect a microSD card", "card reader"]],
      ["yellow-cm4", ["Connect a USB flash drive"]],
      ...(["yellow-cm4-rpiboot", "yellow-cm5"] as const).map(
        (id) =>
          [
            id,
            [
              "Set jumper JP1 to USB",
              "recovery button",
              "bridge JP2",
              "Only the red LED",
              "remove the JP2 bridge",
              "RPi-MSD",
            ],
          ] as const
      ),
      [
        "blue",
        [
          "USB eMMC adapter",
          "No. 2 hex key",
          "from MMC to SPI",
          "micro-USB OTG",
          "Exit to shell",
          "ums /dev/mmcblk0",
          "carries data",
          "keyboards don't work in Petitboot",
          "shell instead of its menu",
          "prints nothing",
          "Linux File-Stor Gadget",
        ],
      ],
    ] as const) {
      it(`explains how to connect ${id}`, async () => {
        const el = await fixture<HaHardwareConnectInstructions>(
          html`<ha-hardware-connect-instructions
            .hardware=${id}
          ></ha-hardware-connect-instructions>`
        );
        for (const part of expected) {
          expect(text(el.shadowRoot!)).to.contain(part);
        }
      });
    }

    for (const [platform, userAgent, code, shown, hidden] of [
      [
        "macos",
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
        "sudo ./rpiboot -d mass-storage-gadget64",
        [
          "Build rpiboot",
          "README",
          "in Terminal in its folder",
          "Rosetta",
          "choose Ignore",
        ],
        ["Start menu", "format", "Device Manager"],
      ],
      [
        "linux",
        "Mozilla/5.0 (X11; Linux x86_64)",
        "sudo ./rpiboot -d mass-storage-gadget64",
        ["Build rpiboot", "README", "in a terminal in its folder"],
        ["Rosetta", "Start menu", "Ignore", "format", "Device Manager"],
      ],
      [
        "windows",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
        "rpiboot - Mass Storage Gadget",
        [
          "Install rpiboot",
          "latest Windows installer",
          "publisher is unknown",
          "BCM2711 Boot under Other devices",
          "Start menu",
          "choose Cancel",
        ],
        ["sudo", "Rosetta", "Ignore"],
      ],
    ] as const) {
      it(`tells ${platform} users how to run rpiboot`, async () => {
        Object.defineProperty(window.navigator, "userAgent", {
          value: userAgent,
          configurable: true,
        });
        const el = await fixture<HaHardwareConnectInstructions>(
          html`<ha-hardware-connect-instructions
            .hardware=${"yellow-cm4-rpiboot"}
          ></ha-hardware-connect-instructions>`
        );
        const codes = [...el.shadowRoot!.querySelectorAll("code")].map(
          (node) => node.textContent
        );
        expect(codes).to.include(code);
        for (const part of shown) {
          expect(text(el.shadowRoot!)).to.contain(part);
        }
        for (const part of hidden) {
          expect(text(el.shadowRoot!)).not.to.contain(part);
        }
      });
    }

    it("links rpiboot", async () => {
      const el = await fixture<HaHardwareConnectInstructions>(
        html`<ha-hardware-connect-instructions
          .hardware=${"yellow-cm4-rpiboot"}
        ></ha-hardware-connect-instructions>`
      );
      expect(el.shadowRoot!.querySelector("a")!.href).to.equal(
        "https://github.com/raspberrypi/usbboot"
      );
      expectThemeLink(el.shadowRoot!.querySelector("a")!);
      expect(el.shadowRoot!.querySelector("ol")).to.exist;
    });

    it("links Windows users to rpiboot's installer", async () => {
      Object.defineProperty(window.navigator, "userAgent", {
        value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
        configurable: true,
      });
      const el = await fixture<HaHardwareConnectInstructions>(
        html`<ha-hardware-connect-instructions
          .hardware=${"yellow-cm5"}
        ></ha-hardware-connect-instructions>`
      );
      expect(el.shadowRoot!.querySelector("a")!.href).to.equal(
        "https://github.com/raspberrypi/usbboot/releases"
      );
    });

    it("renders nothing without a device", async () => {
      const el = await fixture<HaHardwareConnectInstructions>(
        html`<ha-hardware-connect-instructions></ha-hardware-connect-instructions>`
      );
      expect(el.shadowRoot!.querySelector(".instructions")).to.equal(null);
    });
  });

  it("drive step shows the instructions for the selected device", async () => {
    select("blue", "Home Assistant Blue");
    const el = await fixture(
      html`<drive-selection-view></drive-selection-view>`
    );
    const instructions = el.shadowRoot!.querySelector(
      "ha-hardware-connect-instructions"
    )!;
    expect(instructions.hardware).to.equal("blue");
    expect(text(el.shadowRoot!)).to.contain(
      "Connect the storage of your device"
    );
  });

  // Connecting a used CM4 is a step of its own, so the drive step only lists drives
  it("connects a used CM4 on a step before the drive step", async () => {
    select("yellow-cm4-rpiboot", "Home Assistant Yellow with CM4");
    const ids = wizardState.getState().steps.map(({ id }) => id);
    expect(ids.indexOf("connect")).to.equal(ids.indexOf("drive") - 1);

    const connect = await fixture(
      html`<ha-hardware-connect-view></ha-hardware-connect-view>`
    );
    expect(connect.shadowRoot!.querySelector("h2")!.textContent).to.equal(
      "Connect your Yellow"
    );
    const instructions = connect.shadowRoot!.querySelector(
      "ha-hardware-connect-instructions"
    )!;
    expect(instructions.hardware).to.equal("yellow-cm4-rpiboot");
    expect(instructions.standalone).to.equal(true);

    const drive = await fixture(
      html`<drive-selection-view></drive-selection-view>`
    );
    expect(drive.shadowRoot!.querySelector("ha-hardware-connect-instructions"))
      .to.not.exist;
    expect(text(drive.shadowRoot!)).to.contain("marked Compute Module eMMC");
  });

  // The CM5's steps are the used CM4's, on a step of its own too
  it("connects a CM5 on its own step, so the drive step only lists drives", async () => {
    select("yellow-cm5", "Home Assistant Yellow with CM5");
    const ids = wizardState.getState().steps.map(({ id }) => id);
    expect(ids.indexOf("connect")).to.equal(ids.indexOf("drive") - 1);
    const drive = await fixture(
      html`<drive-selection-view></drive-selection-view>`
    );
    expect(drive.shadowRoot!.querySelector("ha-hardware-connect-instructions"))
      .to.not.exist;
  });

  // A new kit's guide shows seating its module first
  for (const [id, name, warning, kitGuide] of [
    [
      "yellow-cm4-rpiboot",
      "Home Assistant Yellow with CM4",
      "This installer writes a Compute Module 4 that was used before over USB-C",
      "https://support.nabucasa.com/hc/en-us/articles/25298668266269",
    ],
    [
      "yellow-cm5",
      "Home Assistant Yellow with CM5",
      "far easier to use a Compute Module 4",
      "https://support.nabucasa.com/hc/en-us/articles/25606333033501",
    ],
  ] as const) {
    it(`warns, says what ${id} needs, then how to connect it, on one step`, async () => {
      select(id, name);
      const connect = await fixture(
        html`<ha-hardware-connect-view></ha-hardware-connect-view>`
      );
      const root = connect.shadowRoot!;
      expect(root.querySelector("inline-notice")!.textContent).to.contain(
        warning
      );
      expect(
        [...root.querySelectorAll("li")]
          .slice(0, 2)
          .map((li) => li.textContent!.trim())
      ).to.deep.equal([
        "A USB-C cable that carries data",
        "A free USB port on this system",
      ]);
      expect(text(root)).to.contain(
        "Ensure you back up your Home Assistant Yellow"
      );
      expect(text(root)).to.contain("Setting up a new kit?");
      const links = [...root.querySelectorAll<HTMLAnchorElement>("a")].map(
        (a) => a.href
      );
      expect(links).to.include(kitGuide);
      expect(
        root.querySelector("ha-hardware-connect-instructions")!.hardware
      ).to.equal(id);
    });
  }

  it("other devices get no connect step", async () => {
    select("blue", "Home Assistant Blue");
    expect(wizardState.getState().steps.map(({ id }) => id)).not.to.include(
      "connect"
    );
  });

  it("other flows do not get the instructions", async () => {
    wizardState.startFlow("sbc");
    const el = await fixture(
      html`<drive-selection-view></drive-selection-view>`
    );
    expect(el.shadowRoot!.querySelector("ha-hardware-connect-instructions")).to
      .not.exist;
  });

  describe("confirmation", () => {
    it("names the installer instead of looking up a release", async () => {
      select("green", "Home Assistant Green");
      let calls = 0;
      mockTauriIpc(() => {
        calls++;
        throw new Error("must not look up a release");
      });
      const el = await fixture(html`<confirmation-view></confirmation-view>`);
      const content = text(el.shadowRoot!);
      expect(content).to.contain("Green installer, December 10, 2026");
      expect(content).not.to.contain("green-installer");
      expect(el.shadowRoot!.querySelector(".subtitle")!.textContent).to.contain(
        "creates a microSD card that reinstalls the latest version of Home Assistant on your Home Assistant Green"
      );
      expect(calls).to.equal(0);
    });

    // The drive gets an installer, which installs once the device starts
    it("creates the installer rather than installing", async () => {
      select("green", "Home Assistant Green");
      mockTauriIpc(() => {
        throw new Error("must not look up a release");
      });
      const el = await fixture(html`<confirmation-view></confirmation-view>`);
      expect(el.shadowRoot!.querySelector("h2")!.textContent).to.equal(
        "Ready to create"
      );
      const selections = wizardState.getState().selections;
      expect(
        wizardStep("ha-hardware", "confirm")!.nextLabel!(selections)
      ).to.equal("Create");
      expect(
        wizardState.getState().steps.find(({ id }) => id === "flash")!.title
      ).to.equal("Create");
    });

    it("shows the Yellow installer for a CM4", async () => {
      select("yellow-cm4", "Home Assistant Yellow with CM4");
      const el = await fixture(html`<confirmation-view></confirmation-view>`);
      expect(text(el.shadowRoot!)).to.contain(
        "Yellow installer, December 10, 2026"
      );
    });

    it("shows the HAOS release for a CM5", async () => {
      select("yellow-cm5", "Home Assistant Yellow with CM5");
      mockTauriIpc((command, args) => {
        expect(command).to.equal("get_haos_release");
        expect(args).to.have.property("board", "yellow");
        return { version: "18.2", images: [] };
      });
      const el = await fixture(html`<confirmation-view></confirmation-view>`);
      await waitUntil(() => text(el.shadowRoot!).includes("Version 18.2"));
      expect(text(el.shadowRoot!)).not.to.contain("installer");
      expect(el.shadowRoot!.querySelector(".subtitle")!.textContent).to.contain(
        "This installs the latest version of Home Assistant on your"
      );
      // It says what happens; the erase dialog that follows warns about the drive
      expect(el.shadowRoot!.querySelector(".subtitle a")).to.equal(null);
      expect(text(el.shadowRoot!)).not.to.contain("lost");
      expect(el.shadowRoot!.querySelector("h2")!.textContent).to.equal(
        "Ready to install"
      );
      expect(
        wizardStep("ha-hardware", "confirm")!.nextLabel!(
          wizardState.getState().selections
        )
      ).to.equal("Install");
    });

    it("shows the HAOS release for the Blue", async () => {
      select("blue", "Home Assistant Blue");
      mockTauriIpc((command, args) => {
        expect(command).to.equal("get_haos_release");
        expect(args).to.have.property("board", "odroid-n2");
        return { version: "18.2", images: [] };
      });
      const el = await fixture(html`<confirmation-view></confirmation-view>`);
      await waitUntil(() => text(el.shadowRoot!).includes("Version 18.2"));
      expect(el.shadowRoot!.querySelector(".subtitle")!.textContent).to.contain(
        "This installs the latest version of Home Assistant on your"
      );
    });

    it("keeps the SBC confirmation's subtitle", async () => {
      wizardState.startFlow("sbc");
      mockTauriIpc(() => ({ version: "18.2", images: [] }));
      wizardState.setSelection("deviceConfig", MOCK_MANIFEST.devices[0].haos);
      const el = await fixture(html`<confirmation-view></confirmation-view>`);
      expect(el.shadowRoot!.querySelector(".subtitle")!.textContent).to.contain(
        "Review your selections"
      );
    });
  });

  it("flashes the installer board and says so", async () => {
    select("yellow-cm4", "Home Assistant Yellow with CM4");
    storeDriveSelection(MOCK_BLOCK_DEVICES[2], []);
    const requests: FlashRequest[] = [];
    mockTauriIpc((command, args) => {
      expect(command).to.equal("flash_image");
      requests.push((args as { request: FlashRequest }).request);
      return new Promise(() => {});
    });
    const el = fixtureSync(html`<progress-view></progress-view>`);
    await waitUntil(() => requests.length === 1);
    expect(requests[0].board).to.equal("yellow-installer");
    expect(requests[0].device_id).to.equal(MOCK_BLOCK_DEVICES[2].id);
    const progress = el.shadowRoot!.querySelector("install-progress")!;
    expect(progress.description).to.equal("Downloading the installer image");
  });

  describe("success", () => {
    for (const [id, expected, guide] of [
      [
        "green",
        [
          "Shut down Home Assistant",
          "Then disconnect the power cable.",
          "until it clicks",
          "network with internet access, then connect power and press the power button.",
          "downloaded and written",
          "heartbeat pattern",
        ],
        "https://support.nabucasa.com/hc/en-us/articles/25162566451485",
      ],
      [
        "yellow-cm4",
        [
          "Unplug every USB device",
          "blinks fast while it writes",
          "start over and choose Used before, or not sure",
          "When only the red LED is on",
          "remove the USB flash drive",
          "connect power again",
        ],
        "https://support.nabucasa.com/hc/en-us/articles/25484982657309",
      ],
      [
        "yellow-cm4-rpiboot",
        [
          "Disconnect the USB-C cable",
          "JP1 back to UART",
          "starts Home Assistant OS from the eMMC",
        ],
        "https://support.nabucasa.com/hc/en-us/articles/25484982657309",
      ],
      [
        "yellow-cm5",
        [
          "Disconnect the USB-C cable",
          "JP1 back to UART",
          "starts Home Assistant OS from the eMMC",
        ],
        "https://support.nabucasa.com/hc/en-us/articles/25485061432093",
      ],
      [
        "blue",
        ["boot mode toggle back to MMC", "put the eMMC module back"],
        "https://www.home-assistant.io/installation/odroid/",
      ],
    ] as const) {
      it(`gives the ${id} its own next steps`, async () => {
        select(id, "Unused");
        wizardState.setSelection("driveEjected", true);
        const el = await fixture(
          html`<ha-hardware-success-view></ha-hardware-success-view>`
        );
        const success = el.shadowRoot!.querySelector("install-success")!;
        await success.updateComplete;
        expect(success.formatWarning).to.equal(true);
        expect(success.ejected).to.equal(true);
        const content = text(success.shadowRoot!);
        for (const part of expected) {
          expect(content).to.contain(part);
        }
        // Next follows the device from there, so no step says to select it
        expect(content).not.to.contain("select Next");
        expect(content).not.to.contain("eject");
        expect(content).not.to.contain(":8123");
        expect(
          success.shadowRoot!.querySelector<HTMLAnchorElement>(
            ".next-steps-footer a"
          )!.href
        ).to.equal(guide);
        // Only devices with a pinned installer get one written
        const installer = !!findHaHardware(id)!.installer;
        // The Green's is the recovery tool its Before you start step names
        expect(
          content.includes(
            "The recovery tool has been written to your microSD card"
          )
        ).to.equal(id === "green");
        expect(content.includes("The installer has been written")).to.equal(
          installer && id !== "green"
        );
        expect(content.includes("Home Assistant OS has been written")).to.equal(
          !installer
        );
        // An installer erases the device only once it starts from the drive,
        // so there is still time for a backup, offered as a step 0. A new
        // compute module has nothing on it to back up.
        const backup = installer && id !== "yellow-cm4";
        const first = success.shadowRoot!.querySelector(".step-text")!;
        expect(
          success.shadowRoot!.querySelector(".step-item.optional .badge")
            ?.textContent
        ).to.equal(backup ? "0" : undefined);
        expect(
          first.textContent!.includes("If you haven't yet, create a backup")
        ).to.equal(backup);
        if (backup) {
          expect(first.querySelector("a")!.href).to.equal(
            "https://www.home-assistant.io/common-tasks/general/backups/"
          );
        }
      });
    }

    it("shows steps that fit any device when none was selected", async () => {
      // The name and board of the device picked before stay behind
      select("blue", "Home Assistant Blue");
      wizardState.setSelection("haHardware", undefined);
      const el = await fixture(
        html`<ha-hardware-success-view></ha-hardware-success-view>`
      );
      const generic = el.shadowRoot!.querySelector("success-view")!;
      await generic.updateComplete;
      const success = generic.shadowRoot!.querySelector("install-success")!;
      await success.updateComplete;
      const content = text(success.shadowRoot!);
      expect(content).to.contain("Insert the written storage into your device");
      for (const device of ["Green", "Yellow", "Blue"]) {
        expect(content).not.to.contain(device);
      }
      expect(
        success.shadowRoot!.querySelector<HTMLAnchorElement>(
          ".next-steps-footer a"
        )!.href
      ).to.equal("https://www.home-assistant.io/installation/");
    });
  });
});
