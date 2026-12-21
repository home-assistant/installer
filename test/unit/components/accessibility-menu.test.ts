import { expect, fixture, html, oneEvent, waitUntil } from "@open-wc/testing";
import type WaButton from "@home-assistant/webawesome/dist/components/button/button.js";
import type WaRadioGroup from "@home-assistant/webawesome/dist/components/radio-group/radio-group.js";
import "../../../src/components/accessibility-menu.js";
import type { AccessibilityMenu } from "../../../src/components/accessibility-menu.js";
import { setTextSize, textSize } from "../../../src/utils/text-size.js";
import { setTheme, theme } from "../../../src/utils/theme.js";
import { contrast } from "../helpers/contrast.js";

async function renderMenu() {
  const menu = await fixture<AccessibilityMenu>(
    html`<accessibility-menu></accessibility-menu>`
  );
  const root = menu.shadowRoot!;
  const headerMenu = root.querySelector("header-menu")!;
  return {
    menu,
    panel: headerMenu.shadowRoot!.querySelector<HTMLElement>("[popover]")!,
    // Only the open panel holds its controls, laid out and taking the focus
    open: async () => {
      const opened = oneEvent(headerMenu, "header-menu-opened");
      headerMenu.shadowRoot!.querySelector("button")!.click();
      await opened;
    },
    themes: root.querySelector<WaRadioGroup>("wa-radio-group")!,
    smaller: root.querySelector<WaButton>(".smaller")!,
    larger: root.querySelector<WaButton>(".larger")!,
    size: () => root.querySelector(".stepper span")!.textContent,
  };
}

describe("accessibility-menu", () => {
  afterEach(() => {
    setTextSize(1);
    setTheme("system");
    localStorage.removeItem("hai:text-size");
    localStorage.removeItem("hai:theme");
    document.documentElement.style.removeProperty("--wa-border-radius-pill");
  });

  it("opens from a button named Accessibility", async () => {
    const { menu } = await renderMenu();

    expect(menu.shadowRoot!.querySelector("header-menu")!.label).to.equal(
      "Accessibility"
    );
  });

  it("offers the themes, at the current one", async () => {
    const { themes } = await renderMenu();

    expect(themes.label).to.equal("Theme");
    expect(themes.value).to.equal("system");
    expect(
      Array.from(themes.querySelectorAll("wa-radio"), (radio) =>
        radio.textContent!.trim()
      )
    ).to.deep.equal(["Match system", "Light", "Dark"]);
  });

  it("offers the themes side by side, in one pill", async () => {
    // As Web Awesome's theme sets it, which the tests don't load
    document.documentElement.style.setProperty(
      "--wa-border-radius-pill",
      "9999px"
    );
    const { themes, open } = await renderMenu();
    await open();
    const radios = Array.from(themes.querySelectorAll("wa-radio"));

    expect(themes.orientation).to.equal("horizontal");
    for (const radio of radios) expect(radio.appearance).to.equal("button");
    const tops = radios.map((radio) => radio.getBoundingClientRect().top);
    expect(new Set(tops).size).to.equal(1);
    const first = getComputedStyle(radios[0]!);
    const last = getComputedStyle(radios[radios.length - 1]!);
    const height = radios[0]!.getBoundingClientRect().height;
    expect(parseFloat(first.borderStartStartRadius)).to.be.at.least(height / 2);
    expect(parseFloat(first.borderStartEndRadius)).to.equal(0);
    expect(parseFloat(last.borderEndEndRadius)).to.be.at.least(height / 2);
    expect(parseFloat(last.borderEndStartRadius)).to.equal(0);
  });

  it("fills the theme chosen, its name readable on both fills", async () => {
    const { themes, panel, open } = await renderMenu();
    await open();

    for (const scheme of ["light", "dark"] as const) {
      setTheme(scheme);
      for (const radio of themes.querySelectorAll("wa-radio")) {
        const style = getComputedStyle(radio);
        expect(
          contrast(
            style.color,
            style.backgroundColor,
            getComputedStyle(panel).backgroundColor
          ),
          `${scheme} ${radio.value}`
        ).to.be.at.least(4.5);
      }
    }
    const [system, light] = themes.querySelectorAll("wa-radio");
    expect(getComputedStyle(system!).backgroundColor).not.to.equal(
      getComputedStyle(light!).backgroundColor
    );
  });

  it("shows the theme chosen", async () => {
    const { themes } = await renderMenu();

    themes.value = "dark";
    themes.dispatchEvent(new Event("change", { bubbles: true }));

    expect(theme()).to.equal("dark");
    expect(document.documentElement.classList.contains("wa-dark")).to.be.true;
  });

  it("shows the text size between smaller and larger", async () => {
    const { smaller, larger, size } = await renderMenu();

    expect(size()).to.equal("100%");
    expect(smaller.accessibleLabel).to.equal("Smaller text");
    expect(larger.accessibleLabel).to.equal("Larger text");
    expect(smaller.disabled).to.be.true;
    expect(larger.disabled).to.be.false;
  });

  it("steps through the sizes", async () => {
    const { menu, smaller, larger, size } = await renderMenu();

    larger.click();
    await menu.updateComplete;
    expect(textSize()).to.equal(1.2);
    expect(size()).to.equal("120%");
    expect(smaller.disabled).to.be.false;

    smaller.click();
    await menu.updateComplete;
    expect(textSize()).to.equal(1);
  });

  it("keeps the focus in the panel at the end of the range", async () => {
    setTextSize(1.8);
    const { menu, smaller, larger, size, open } = await renderMenu();
    await open();

    larger.focus();
    larger.click();

    await waitUntil(() => menu.shadowRoot!.activeElement === smaller);
    expect(textSize()).to.equal(2);
    expect(size()).to.equal("200%");
    expect(larger.disabled).to.be.true;
  });

  it("follows the size the zoom keys choose", async () => {
    const { menu, size } = await renderMenu();

    setTextSize(1.4);
    await menu.updateComplete;

    expect(size()).to.equal("140%");
  });
});
