import { expect, fixtureSync, html } from "@open-wc/testing";
import { wizardState } from "../../../../src/state/wizard-state.js";
import "../../../../src/views/live-usb/live-usb-success-view.js";
import type { LiveUsbSuccessView } from "../../../../src/views/live-usb/live-usb-success-view.js";
import { mockTauriIpc, restoreTauriIpc, settle } from "../../tauri-ipc.js";
import { expectReadsLeftToRight } from "../../helpers/bidi.js";

describe("live-usb-success-view", () => {
  afterEach(() => {
    restoreTauriIpc();
    wizardState.reset();
  });

  it("wraps a long ISO path and keeps the show-in-folder row", async () => {
    wizardState.startFlow("minipc");
    wizardState.setSelection("liveMedia", "iso");
    wizardState.setSelection(
      "liveIsoPath",
      `/home/me/${"a-very-long-folder-name".repeat(12)}/stick.iso`
    );
    const wrapper = fixtureSync<HTMLDivElement>(
      html`<div style="width: 320px">
        <live-usb-success-view></live-usb-success-view>
      </div>`
    );
    const view = wrapper.querySelector("live-usb-success-view")!;
    await view.updateComplete;
    const layout = view.shadowRoot!.querySelector("install-success")!;
    await layout.updateComplete;

    // Where it was saved goes under the steps, in the success layout's slot
    const row = view.shadowRoot!.querySelector<HTMLElement>(
      "install-success > .saved-row"
    )!;
    expect(row.assignedSlot).to.exist;
    expect(row.scrollWidth).to.be.at.most(row.clientWidth);
    // From the view's sheet, not an inline style
    expect(row.hasAttribute("style")).to.be.false;
    expect(getComputedStyle(row).display).to.equal("flex");
  });

  it("shows where the ISO was saved as the selections change", async () => {
    wizardState.startFlow("minipc");
    wizardState.setSelection("liveMedia", "iso");
    wizardState.setSelection("liveIsoPath", "/home/me/haos.iso");
    const view = fixtureSync<LiveUsbSuccessView>(
      html`<live-usb-success-view></live-usb-success-view>`
    );
    await view.updateComplete;

    wizardState.setSelection("liveIsoPath", "/home/me/other.iso");
    await view.updateComplete;
    expect(
      view.shadowRoot!.querySelector(".saved-row bdi")!.textContent
    ).to.equal("/home/me/other.iso");
  });

  it("reads the ISO path left to right even when its folders are Hebrew", async () => {
    wizardState.startFlow("minipc");
    wizardState.setSelection("liveMedia", "iso");
    wizardState.setSelection("liveIsoPath", "/נתונים/haos.iso");
    const view = fixtureSync<LiveUsbSuccessView>(
      html`<live-usb-success-view></live-usb-success-view>`
    );
    await view.updateComplete;
    await view.shadowRoot!.querySelector("install-success")!.updateComplete;

    expectReadsLeftToRight(view.shadowRoot!.querySelector(".saved-row bdi")!);
  });

  it("warns not to format a written stick, not a saved ISO", async () => {
    for (const [media, warns] of [
      ["usb", true],
      ["iso", false],
    ] as const) {
      wizardState.startFlow("minipc");
      wizardState.setSelection("liveMedia", media);
      wizardState.setSelection("liveIsoPath", "/home/me/haos.iso");
      const view = fixtureSync<LiveUsbSuccessView>(
        html`<live-usb-success-view></live-usb-success-view>`
      );
      await view.updateComplete;

      expect(
        view.shadowRoot!.querySelector("install-success")!.formatWarning
      ).to.equal(warns);
      wizardState.reset();
    }
  });

  it("ends with restarting the computer, for a stick and an ISO alike", async () => {
    for (const media of ["usb", "iso"] as const) {
      wizardState.startFlow("minipc");
      wizardState.setSelection("liveMedia", media);
      wizardState.setSelection("liveIsoPath", "/home/me/haos.iso");
      const view = fixtureSync<LiveUsbSuccessView>(
        html`<live-usb-success-view></live-usb-success-view>`
      );
      await view.updateComplete;
      const layout = view.shadowRoot!.querySelector("install-success")!;
      await layout.updateComplete;

      const steps = [...layout.shadowRoot!.querySelectorAll(".step-text")].map(
        (step) => step.textContent!
      );
      // Next follows the computer from there, so no step says to select it
      expect(steps[steps.length - 1]).to.contain("restart");
      wizardState.reset();
    }
  });

  it("names the Wi-Fi network it joins after the restart", async () => {
    for (const media of ["usb", "iso"] as const) {
      wizardState.startFlow("minipc");
      wizardState.setSelections({
        installMethod: "usb-boot",
        liveMedia: media,
        // The password is cleared once the stick or ISO is made
        wifi: { ssid: "Home", password: "" },
      });
      const view = fixtureSync<LiveUsbSuccessView>(
        html`<live-usb-success-view></live-usb-success-view>`
      );
      await view.updateComplete;
      const layout = view.shadowRoot!.querySelector("install-success")!;
      await layout.updateComplete;

      const steps = [...layout.shadowRoot!.querySelectorAll(".step-text")].map(
        (step) => step.textContent!
      );
      expect(steps[steps.length - 1], media).to.contain(
        "joins the Wi-Fi network Home"
      );
      view.remove();
      wizardState.reset();
    }
  });

  it("says so when the folder can't be shown", async () => {
    wizardState.startFlow("minipc");
    wizardState.setSelection("liveMedia", "iso");
    wizardState.setSelection("liveIsoPath", "/home/me/haos.iso");
    const shown: unknown[] = [];
    mockTauriIpc((command, args) => {
      expect(command).to.equal("reveal_in_folder");
      shown.push(args);
      return Promise.reject("No file manager");
    });
    const view = fixtureSync<LiveUsbSuccessView>(
      html`<live-usb-success-view></live-usb-success-view>`
    );
    await view.updateComplete;
    const layout = view.shadowRoot!.querySelector("install-success")!;
    await layout.updateComplete;

    view
      .shadowRoot!.querySelector<HTMLElement>(".saved-row wa-button")!
      .click();
    await settle();
    await layout.updateComplete;

    expect(shown).to.deep.equal([{ path: "/home/me/haos.iso" }]);
    // Read out once, by taking the focus, like every other error
    const error = view.shadowRoot!.querySelector(
      ".saved-row [data-focus-alert]"
    );
    expect(error?.textContent).to.contain("The folder couldn't be opened.");
    expect(view.shadowRoot!.activeElement).to.equal(error);
    expect(view.shadowRoot!.querySelector('[role="alert"]')).to.not.exist;
  });
});
