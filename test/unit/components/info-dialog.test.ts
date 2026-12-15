import { expect, fixture, html, oneEvent } from "@open-wc/testing";
import "../../../src/components/info-dialog.js";
import type { InfoDialog } from "../../../src/components/info-dialog.js";

describe("info-dialog", () => {
  it("is hidden when open is false", async () => {
    const el = await fixture<InfoDialog>(html`<info-dialog></info-dialog>`);

    expect(el.hasAttribute("open")).to.be.false;
    expect(window.getComputedStyle(el).display).to.equal("none");
  });

  it("is visible when open is true", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open></info-dialog>
    `);

    expect(el.hasAttribute("open")).to.be.true;
    expect(window.getComputedStyle(el).display).to.not.equal("none");
  });

  it("renders with custom title", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open heading="Test Title"></info-dialog>
    `);

    const title = el.shadowRoot!.querySelector(".dialog-title");
    expect(title).to.exist;
    expect(title!.textContent).to.contain("Test Title");
  });

  it("renders with custom message", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open message="Test message content"></info-dialog>
    `);

    const message = el.shadowRoot!.querySelector(".dialog-message");
    expect(message).to.exist;
    expect(message!.textContent).to.equal("Test message content");
  });

  it("renders info icon", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open></info-dialog>
    `);

    const icon = el.shadowRoot!.querySelector(".info-icon");
    expect(icon).to.exist;
    expect(icon!.querySelector("svg")).to.exist;
  });

  it("puts a footer-start link in the footer, before the buttons", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open secondary-label="Go back">
        <a slot="footer-start" href="https://example.com/">Learn more</a>
      </info-dialog>
    `);

    const slot = el.shadowRoot!.querySelector<HTMLSlotElement>(
      'slot[name="footer-start"]'
    )!;
    expect(slot.getAttribute("slot")).to.equal("footer");
    expect(slot.assignedElements()[0].textContent).to.equal("Learn more");
    // The buttons follow it, together
    const footer = [...el.shadowRoot!.querySelectorAll('[slot="footer"]')];
    expect(footer).to.deep.equal([
      slot,
      el.shadowRoot!.querySelector(".actions"),
    ]);
    expect(footer[1]!.querySelectorAll("wa-button")).to.have.length(2);
  });

  it("renders primary button with default label", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open></info-dialog>
    `);

    const primaryButton = el.shadowRoot!.querySelector(
      "wa-button[variant='brand']"
    );
    expect(primaryButton).to.exist;
    expect(primaryButton!.textContent!.trim()).to.equal("OK");
  });

  it("renders primary button with custom label", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open primary-label="Got it"></info-dialog>
    `);

    const primaryButton = el.shadowRoot!.querySelector(
      "wa-button[variant='brand']"
    );
    expect(primaryButton!.textContent!.trim()).to.equal("Got it");
  });

  it("renders a danger primary button when asked to", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open primary-variant="danger"></info-dialog>
    `);

    expect(el.shadowRoot!.querySelector("wa-button[variant='brand']")).to.be
      .null;
    expect(el.shadowRoot!.querySelector("wa-button[variant='danger']")).to
      .exist;
  });

  it("makes the secondary button stand out when asked to", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog
        open
        primary-label="Reinstall"
        secondary-label="Go back"
        emphasis="secondary"
      ></info-dialog>
    `);

    const [secondary, primary] = el.shadowRoot!.querySelectorAll("wa-button");
    expect(secondary.textContent!.trim()).to.equal("Go back");
    expect(secondary.getAttribute("variant")).to.equal("brand");
    expect(secondary.getAttribute("appearance")).to.equal("accent");
    expect(primary.textContent!.trim()).to.equal("Reinstall");
    expect(primary.getAttribute("variant")).to.equal("neutral");
    expect(primary.getAttribute("appearance")).to.equal("outlined");
  });

  it("warns in its title when the primary action can't be undone", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open primary-variant="danger"></info-dialog>
    `);

    const title = el.shadowRoot!.querySelector(".dialog-title")!;
    expect(title.classList.contains("warning")).to.be.true;
    expect(title.querySelector(".warning-icon")).to.exist;
    expect(title.querySelector(".info-icon")).to.be.null;
  });

  it("informs in its title otherwise", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open></info-dialog>
    `);

    const title = el.shadowRoot!.querySelector(".dialog-title")!;
    expect(title.classList.contains("warning")).to.be.false;
    expect(title.querySelector(".warning-icon")).to.be.null;
  });

  it("does not render secondary button by default", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open></info-dialog>
    `);

    const secondaryButton = el.shadowRoot!.querySelector(
      "wa-button[appearance='outlined']"
    );
    expect(secondaryButton).to.be.null;
  });

  it("renders secondary button when label is provided", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open secondary-label="Cancel"></info-dialog>
    `);

    const secondaryButton = el.shadowRoot!.querySelector(
      "wa-button[appearance='outlined']"
    );
    expect(secondaryButton).to.exist;
    expect(secondaryButton!.textContent!.trim()).to.equal("Cancel");
  });

  it("offers a second way to go on when given a label for it", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog
        open
        secondary-label="Go back"
        alternative-label="Reinstall"
        primary-label="Install"
      ></info-dialog>
    `);
    const buttons = [...el.shadowRoot!.querySelectorAll("wa-button")];
    expect(buttons.map((button) => button.textContent!.trim())).to.deep.equal([
      "Go back",
      "Reinstall",
      "Install",
    ]);
    const events: string[] = [];
    for (const type of [
      "dialog-primary",
      "dialog-alternative",
      "dialog-secondary",
    ]) {
      el.addEventListener(type, () => events.push(type));
    }
    buttons[1].click();
    expect(events).to.deep.equal(["dialog-alternative"]);
    expect(el.open).to.equal(false);
  });

  it("dispatches dialog-primary event when primary button is clicked", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open></info-dialog>
    `);

    const primaryButton = el.shadowRoot!.querySelector(
      "wa-button[variant='brand']"
    ) as HTMLButtonElement;

    setTimeout(() => primaryButton.click());
    const event = await oneEvent(el, "dialog-primary");
    expect(event).to.exist;
  });

  it("dispatches dialog-secondary event when secondary button is clicked", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open secondary-label="Cancel"></info-dialog>
    `);

    const secondaryButton = el.shadowRoot!.querySelector(
      "wa-button[appearance='outlined']"
    ) as HTMLButtonElement;

    setTimeout(() => secondaryButton.click());
    const event = await oneEvent(el, "dialog-secondary");
    expect(event).to.exist;
  });

  it("closes dialog when primary button is clicked", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open></info-dialog>
    `);

    const primaryButton = el.shadowRoot!.querySelector(
      "wa-button[variant='brand']"
    ) as HTMLButtonElement;

    expect(el.open).to.be.true;
    primaryButton.click();
    await el.updateComplete;
    expect(el.open).to.be.false;
  });

  it("closes dialog when secondary button is clicked", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open secondary-label="Cancel"></info-dialog>
    `);

    const secondaryButton = el.shadowRoot!.querySelector(
      "wa-button[appearance='outlined']"
    ) as HTMLButtonElement;

    expect(el.open).to.be.true;
    secondaryButton.click();
    await el.updateComplete;
    expect(el.open).to.be.false;
  });

  it("dispatches dialog-secondary when dismissed (escape/backdrop/close)", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open></info-dialog>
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

  it("does not also fire dialog-secondary when the primary action is used", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open></info-dialog>
    `);

    let secondaryFired = false;
    el.addEventListener("dialog-secondary", () => (secondaryFired = true));

    const primaryButton = el.shadowRoot!.querySelector(
      "wa-button[variant='brand']"
    ) as HTMLElement;
    primaryButton.click();
    await el.updateComplete;

    // Primary already closed the dialog, so no hide completion is a dismissal,
    // however many arrive. Real Escape/backdrop dismissal is covered in E2E.
    const dialog = el.shadowRoot!.querySelector("wa-dialog")!;
    const afterHide = () =>
      dialog.dispatchEvent(
        new CustomEvent("wa-after-hide", { bubbles: true, composed: true })
      );
    afterHide();
    afterHide();

    expect(secondaryFired).to.be.false;
    expect(el.open).to.be.false;
  });

  it("fires dialog-secondary exactly once when the secondary action is used", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open secondary-label="Go back"></info-dialog>
    `);

    let secondaryCount = 0;
    el.addEventListener("dialog-secondary", () => (secondaryCount += 1));

    const secondaryButton = el.shadowRoot!.querySelector(
      "wa-button[appearance='outlined']"
    ) as HTMLElement;
    secondaryButton.click();
    await el.updateComplete;

    // Secondary and dismissal share an event, so the hide completion that
    // follows the button must not report a second one.
    const dialog = el.shadowRoot!.querySelector("wa-dialog")!;
    const afterHide = () =>
      dialog.dispatchEvent(
        new CustomEvent("wa-after-hide", { bubbles: true, composed: true })
      );
    afterHide();
    afterHide();

    expect(secondaryCount).to.equal(1);
  });

  it("reports the primary action once, however often it is clicked", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open secondary-label="Go back"></info-dialog>
    `);

    const events: string[] = [];
    el.addEventListener("dialog-primary", () => events.push("primary"));
    el.addEventListener("dialog-secondary", () => events.push("secondary"));
    const [secondary, primary] = el.shadowRoot!.querySelectorAll("wa-button");
    primary.click();
    primary.click();
    secondary.click();

    expect(events).to.deep.equal(["primary"]);
  });

  it("reports the secondary action once, however often it is clicked", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open secondary-label="Go back"></info-dialog>
    `);

    const events: string[] = [];
    el.addEventListener("dialog-primary", () => events.push("primary"));
    el.addEventListener("dialog-secondary", () => events.push("secondary"));
    const [secondary, primary] = el.shadowRoot!.querySelectorAll("wa-button");
    secondary.click();
    secondary.click();
    primary.click();

    expect(events).to.deep.equal(["secondary"]);
  });

  it("stays silent when a consumer closes it programmatically", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open></info-dialog>
    `);

    let secondaryFired = false;
    el.addEventListener("dialog-secondary", () => (secondaryFired = true));

    // Closing through the public `open` property is not a user dismissal,
    // so it must not report one even though it still completes a hide.
    el.open = false;
    await el.updateComplete;
    el.shadowRoot!.querySelector("wa-dialog")!.dispatchEvent(
      new CustomEvent("wa-after-hide", { bubbles: true, composed: true })
    );

    expect(secondaryFired).to.be.false;
  });

  it("ignores wa-after-hide bubbling from nested slotted content", async () => {
    const el = await fixture<InfoDialog>(
      html`<info-dialog open></info-dialog>`
    );

    let secondaryFired = false;
    el.addEventListener("dialog-secondary", () => (secondaryFired = true));

    // A nested Web Awesome overlay in the body would re-dispatch wa-after-hide,
    // which bubbles/composes up to our handler. It must be ignored (not
    // AT_TARGET), leaving the info dialog open.
    const waDialog = el.shadowRoot!.querySelector("wa-dialog")!;
    const nested = document.createElement("div");
    waDialog.appendChild(nested);
    await el.updateComplete;
    nested.dispatchEvent(
      new CustomEvent("wa-after-hide", { bubbles: true, composed: true })
    );

    expect(secondaryFired).to.be.false;
    expect(el.open).to.be.true;
  });

  it("renders slotted content", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open>
        <div id="test-content">Extra content</div>
      </info-dialog>
    `);

    const slot = el.shadowRoot!.querySelector("slot");
    expect(slot).to.exist;
  });

  it("has correct dialog structure", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open message="Something happened"></info-dialog>
    `);

    expect(el.shadowRoot!.querySelector("wa-dialog")).to.exist;
    expect(el.shadowRoot!.querySelector(".dialog-title")).to.exist;
    expect(el.shadowRoot!.querySelector(".dialog-message")).to.exist;
    expect(el.shadowRoot!.querySelector("wa-button[variant='brand']")).to.exist;
  });

  it("renders no message paragraph without a message", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open></info-dialog>
    `);

    expect(el.shadowRoot!.querySelector(".dialog-message")).to.not.exist;
  });

  it("stores heading property", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog heading="Custom Title"></info-dialog>
    `);

    expect(el.heading).to.equal("Custom Title");
    // A native title would show a tooltip anywhere over the dialog
    expect(el.hasAttribute("title")).to.be.false;
  });

  it("stores message property", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog message="Custom message"></info-dialog>
    `);

    expect(el.message).to.equal("Custom message");
  });

  it("stores primaryLabel property", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog primary-label="Confirm"></info-dialog>
    `);

    expect(el.primaryLabel).to.equal("Confirm");
  });

  it("stores secondaryLabel property", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog secondary-label="Dismiss"></info-dialog>
    `);

    expect(el.secondaryLabel).to.equal("Dismiss");
  });

  it("stores open property", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open></info-dialog>
    `);

    expect(el.open).to.be.true;
  });

  it("can toggle open state", async () => {
    const el = await fixture<InfoDialog>(html` <info-dialog></info-dialog> `);

    expect(el.open).to.be.false;
    expect(el.hasAttribute("open")).to.be.false;

    el.open = true;
    await el.updateComplete;

    expect(el.open).to.be.true;
    expect(el.hasAttribute("open")).to.be.true;
  });

  it("events bubble and are composed", async () => {
    const el = await fixture<InfoDialog>(html`
      <info-dialog open></info-dialog>
    `);

    const primaryButton = el.shadowRoot!.querySelector(
      "wa-button[variant='brand']"
    ) as HTMLButtonElement;

    setTimeout(() => primaryButton.click());
    const event = await oneEvent(el, "dialog-primary");
    expect(event.bubbles).to.be.true;
    expect(event.composed).to.be.true;
  });
});
