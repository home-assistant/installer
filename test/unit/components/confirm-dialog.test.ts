import { expect, fixture, html, oneEvent } from "@open-wc/testing";
import "../../../src/components/confirm-dialog.js";
import type { ConfirmDialog } from "../../../src/components/confirm-dialog.js";

describe("confirm-dialog", () => {
  it("is hidden when open is false", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog></confirm-dialog>
    `);

    expect(el.hasAttribute("open")).to.be.false;
    expect(window.getComputedStyle(el).display).to.equal("none");
  });

  it("is visible when open is true", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    expect(el.hasAttribute("open")).to.be.true;
    expect(window.getComputedStyle(el).display).to.not.equal("none");
  });

  it("renders dialog with title", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    const title = el.shadowRoot!.querySelector(".dialog-title");
    expect(title).to.exist;
    expect(title!.textContent).to.contain("Erase drive and install?");
  });

  it("renders dialog with warning icon", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    const icon = el.shadowRoot!.querySelector(".warning-icon");
    expect(icon).to.exist;
    // Decorative: the title says what it asks
    expect(icon!.getAttribute("aria-hidden")).to.equal("true");
  });

  it("renders dialog with drive name in message", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open drive-name="My USB Drive"></confirm-dialog>
    `);

    const driveName = el.shadowRoot!.querySelector(".drive-name");
    expect(driveName).to.exist;
    expect(driveName!.textContent).to.equal("My USB Drive");
  });

  describe("target device details", () => {
    const labels = (el: ConfirmDialog) =>
      [...el.shadowRoot!.querySelectorAll(".detail-label")].map((label) =>
        label.textContent!.trim()
      );

    it("shows the path, model and size of the drive to be erased", async () => {
      const el = await fixture<ConfirmDialog>(html`
        <confirm-dialog
          open
          drive-path="/dev/sdb"
          drive-model="SanDisk Ultra"
          drive-size="32000000000"
        ></confirm-dialog>
      `);

      expect(labels(el)).to.deep.equal(["Device", "Model", "Size"]);
      const details = el.shadowRoot!.querySelector(".drive-details")!;
      expect(details.textContent).to.contain("/dev/sdb");
      expect(details.textContent).to.contain("SanDisk Ultra");
      expect(details.textContent).to.contain("32 GB");
    });

    it("names the drive to be erased by its volumes, as its card does", async () => {
      const el = await fixture<ConfirmDialog>(html`
        <confirm-dialog
          open
          drive-name="Flash Disk"
          drive-path="/dev/disk5"
          drive-model="Flash Disk"
          .driveVolumes=${["Robi", "Backup"]}
        ></confirm-dialog>
      `);

      const message = el.shadowRoot!.querySelector(".dialog-message")!;
      expect(message.textContent!.replace(/\s+/g, " ")).to.contain(
        "All data on Robi and Backup will be permanently erased"
      );
      expect(labels(el)).to.deep.equal(["Device", "Model"]);
      expect(
        el.shadowRoot!.querySelector(".drive-details")!.textContent
      ).to.contain("Flash Disk");
    });

    it("leaves out an unknown size", async () => {
      const el = await fixture<ConfirmDialog>(html`
        <confirm-dialog open drive-path="/dev/sdb"></confirm-dialog>
      `);

      expect(labels(el)).to.deep.equal(["Device"]);
    });
  });

  it("renders cancel button", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    const cancelButton = el.shadowRoot!.querySelector(
      "wa-button[appearance='outlined']"
    );
    expect(cancelButton).to.exist;
    expect(cancelButton!.textContent!.trim()).to.equal("Cancel");
  });

  it("renders confirm button", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    const confirmButton = el.shadowRoot!.querySelector(
      "wa-button[variant='danger']"
    );
    expect(confirmButton).to.exist;
    expect(confirmButton!.textContent!.trim()).to.equal("Erase and install");
  });

  it("creates rather than installs when the drive gets an installer", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open .installer=${true}></confirm-dialog>
    `);

    const confirmButton = el.shadowRoot!.querySelector(
      "wa-button[variant='danger']"
    );
    expect(confirmButton!.textContent!.trim()).to.equal("Erase and create");
    expect(el.shadowRoot!.textContent).to.contain("Erase drive and create?");
  });

  it("dispatches dialog-secondary event when cancel button is clicked", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    const cancelButton = el.shadowRoot!.querySelector(
      "wa-button[appearance='outlined']"
    ) as HTMLButtonElement;

    setTimeout(() => cancelButton.click());
    const event = await oneEvent(el, "dialog-secondary");
    expect(event).to.exist;
  });

  it("dispatches dialog-primary event when confirm button is clicked", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    const confirmButton = el.shadowRoot!.querySelector(
      "wa-button[variant='danger']"
    ) as HTMLButtonElement;

    setTimeout(() => confirmButton.click());
    const event = await oneEvent(el, "dialog-primary");
    expect(event).to.exist;
  });

  it("does not confirm twice while the dialog closes", async () => {
    const el = await fixture<ConfirmDialog>(
      html`<confirm-dialog open></confirm-dialog>`
    );
    let confirms = 0;
    el.addEventListener("dialog-primary", () => confirms++);
    const button = el.shadowRoot!.querySelector<HTMLElement>(
      "wa-button[variant='danger']"
    )!;
    button.click();
    button.click();
    expect(confirms).to.equal(1);
  });

  it("does not cancel twice while the dialog closes", async () => {
    const el = await fixture<ConfirmDialog>(
      html`<confirm-dialog open></confirm-dialog>`
    );
    let cancels = 0;
    el.addEventListener("dialog-secondary", () => cancels++);
    const button = el.shadowRoot!.querySelector<HTMLElement>(
      "wa-button[appearance='outlined']"
    )!;
    button.click();
    button.click();
    expect(cancels).to.equal(1);
  });

  it("closes dialog when cancel button is clicked", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    const cancelButton = el.shadowRoot!.querySelector(
      "wa-button[appearance='outlined']"
    ) as HTMLButtonElement;

    expect(el.open).to.be.true;
    cancelButton.click();
    await el.updateComplete;
    expect(el.open).to.be.false;
  });

  it("closes dialog when confirm button is clicked", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    const confirmButton = el.shadowRoot!.querySelector(
      "wa-button[variant='danger']"
    ) as HTMLButtonElement;

    expect(el.open).to.be.true;
    confirmButton.click();
    await el.updateComplete;
    expect(el.open).to.be.false;
  });

  it("dispatches dialog-secondary when dismissed (escape/backdrop/close)", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    const dialog = el.shadowRoot!.querySelector("wa-dialog")!;

    setTimeout(() =>
      dialog.dispatchEvent(
        new CustomEvent("wa-after-hide", { bubbles: true, composed: true })
      )
    );
    const event = await oneEvent(el, "dialog-secondary");
    expect(event).to.exist;
    expect(el.open).to.be.false;
  });

  it("does not also fire dialog-secondary when confirmed", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    let cancelFired = false;
    el.addEventListener("dialog-secondary", () => (cancelFired = true));

    const confirmButton = el.shadowRoot!.querySelector(
      "wa-button[variant='danger']"
    ) as HTMLElement;
    confirmButton.click();
    await el.updateComplete;

    // Confirm already closed the dialog, so no hide completion is a dismissal,
    // however many arrive. Real Escape/backdrop dismissal is covered in E2E.
    const dialog = el.shadowRoot!.querySelector("wa-dialog")!;
    const afterHide = () =>
      dialog.dispatchEvent(
        new CustomEvent("wa-after-hide", { bubbles: true, composed: true })
      );
    afterHide();
    afterHide();

    expect(cancelFired).to.be.false;
    expect(el.open).to.be.false;
  });

  it("fires dialog-secondary exactly once when cancelled", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    let cancelCount = 0;
    el.addEventListener("dialog-secondary", () => (cancelCount += 1));

    const cancelButton = el.shadowRoot!.querySelector(
      "wa-button[appearance='outlined']"
    ) as HTMLElement;
    cancelButton.click();
    await el.updateComplete;

    // Cancel and dismissal share an event, so the hide completion that follows
    // the button must not report a second one.
    const dialog = el.shadowRoot!.querySelector("wa-dialog")!;
    const afterHide = () =>
      dialog.dispatchEvent(
        new CustomEvent("wa-after-hide", { bubbles: true, composed: true })
      );
    afterHide();
    afterHide();

    expect(cancelCount).to.equal(1);
  });

  it("stays silent when a consumer closes it programmatically", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    let cancelFired = false;
    el.addEventListener("dialog-secondary", () => (cancelFired = true));

    // Closing through the public `open` property is not a user dismissal,
    // so it must not report one even though it still completes a hide.
    el.open = false;
    await el.updateComplete;
    el.shadowRoot!.querySelector("wa-dialog")!.dispatchEvent(
      new CustomEvent("wa-after-hide", { bubbles: true, composed: true })
    );

    expect(cancelFired).to.be.false;
  });

  it("has correct dialog structure", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    expect(el.shadowRoot!.querySelector("wa-dialog")).to.exist;
    expect(el.shadowRoot!.querySelector(".dialog-title")).to.exist;
    expect(el.shadowRoot!.querySelector(".dialog-message")).to.exist;
    expect(
      el.shadowRoot!.querySelectorAll("wa-button[slot='footer']").length
    ).to.equal(2);
  });

  it("stores driveName property", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog drive-name="Test Drive"></confirm-dialog>
    `);

    expect(el.driveName).to.equal("Test Drive");
  });

  it("stores open property", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    expect(el.open).to.be.true;
  });

  it("can toggle open state", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog></confirm-dialog>
    `);

    expect(el.open).to.be.false;
    expect(el.hasAttribute("open")).to.be.false;

    el.open = true;
    await el.updateComplete;

    expect(el.open).to.be.true;
    expect(el.hasAttribute("open")).to.be.true;
  });

  it("event bubbles and is composed", async () => {
    const el = await fixture<ConfirmDialog>(html`
      <confirm-dialog open></confirm-dialog>
    `);

    const confirmButton = el.shadowRoot!.querySelector(
      "wa-button[variant='danger']"
    ) as HTMLButtonElement;

    setTimeout(() => confirmButton.click());
    const event = await oneEvent(el, "dialog-primary");
    expect(event.bubbles).to.be.true;
    expect(event.composed).to.be.true;
  });

  describe("password note", () => {
    const setUserAgent = (value: string) => {
      Object.defineProperty(window.navigator, "userAgent", {
        value,
        configurable: true,
      });
    };

    // The stub shadows the prototype getter; deleting it restores the real UA.
    afterEach(() => {
      delete (window.navigator as { userAgent?: string }).userAgent;
    });

    const cases: Array<{ label: string; userAgent: string; shown: boolean }> = [
      {
        label: "macOS",
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
        shown: true,
      },
      {
        label: "Linux",
        userAgent:
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)",
        shown: true,
      },
      // Windows has no in-flow prompt: the app must already run elevated.
      {
        label: "Windows",
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Edg/130.0.0.0",
        shown: false,
      },
    ];

    for (const { label, userAgent, shown } of cases) {
      it(`${shown ? "shows" : "hides"} the note on ${label}`, async () => {
        setUserAgent(userAgent);
        const el = await fixture<ConfirmDialog>(html`
          <confirm-dialog open></confirm-dialog>
        `);

        const note = el.shadowRoot!.querySelector(".password-note");
        if (shown) {
          expect(note).to.exist;
          expect(note!.textContent).to.contain("prompted for your password");
        } else {
          expect(note).to.not.exist;
        }
      });
    }
  });
});
