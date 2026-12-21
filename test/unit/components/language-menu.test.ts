import { expect, fixture, html, oneEvent, waitUntil } from "@open-wc/testing";
import type WaInput from "@home-assistant/webawesome/dist/components/input/input.js";
import type { HeaderMenu } from "../../../src/components/header-menu.js";
import type { LanguageMenu } from "../../../src/components/language-menu.js";
import {
  getLanguage,
  setLanguage,
} from "../../../src/localization/localize.js";
import { setTheme } from "../../../src/utils/theme.js";
import { contrast } from "../helpers/contrast.js";

// More languages than the menu lists without a search. They stand in for
// Vite's import.meta.glob, so they have to be in place before the menu loads.
const TAGS = ["de", "fr", "nl", "pl", "es", "it", "pt", "sv", "da", "nb", "fi"];

const press = (target: Element, key: string, isComposing = false) =>
  target.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      isComposing,
      bubbles: true,
      composed: true,
    })
  );

async function renderMenu() {
  const menu = await fixture<LanguageMenu>(
    html`<language-menu></language-menu>`
  );
  const root = menu.shadowRoot!;
  const headerMenu = root.querySelector<HeaderMenu>("header-menu")!;
  await headerMenu.updateComplete;
  const button = headerMenu.shadowRoot!.querySelector("button")!;
  const search = root.querySelector<WaInput>("wa-input")!;
  const options = () =>
    Array.from(root.querySelectorAll<HTMLElement>('[role="option"]'));
  const focused = () => root.activeElement;
  return {
    menu,
    headerMenu,
    button,
    search,
    listbox: root.querySelector<HTMLElement>('[role="listbox"]')!,
    options,
    focused,
    // Each language as listed: in its own words
    listed: () =>
      options().map((option) =>
        option.querySelector("[lang]")!.textContent!.trim()
      ),
    option: (name: string) =>
      options().find(
        (option) => option.querySelector("[lang]")!.textContent === name
      )!,
    open: async () => {
      const opened = oneEvent(headerMenu, "header-menu-opened");
      button.click();
      await opened;
      // In the panel, not on the button the panel opened from
      await waitUntil(
        () => focused() !== null && focused() !== headerMenu,
        "The panel didn't take the focus"
      );
    },
    find: async (text: string) => {
      search.value = text;
      search.dispatchEvent(new Event("input", { bubbles: true }));
      await menu.updateComplete;
    },
  };
}

describe("language-menu", () => {
  before(async () => {
    Object.assign(globalThis, {
      translations: () =>
        Object.fromEntries(
          TAGS.map((tag) => [`./${tag}.json`, async () => ({})])
        ),
    });
    await import("../../../src/components/language-menu.js");
  });

  afterEach(() => {
    setLanguage("en");
    document.documentElement.lang = "";
    setTheme("system");
    localStorage.removeItem("hai:theme");
  });

  it("shows the language shown on its button, in its own words", async () => {
    setLanguage("de-AT");
    const { headerMenu, button } = await renderMenu();

    expect(headerMenu.label).to.equal("Language");
    expect(headerMenu.value).to.equal("Deutsch");
    expect(button.querySelector("span")!.lang).to.equal("de");
  });

  it("lists each language by its own name, at the one shown", async () => {
    const { listbox, listed, options } = await renderMenu();

    expect(listbox.getAttribute("aria-label")).to.equal("Language");
    expect(listed()).to.deep.equal([
      "Dansk",
      "Deutsch",
      "English",
      "Español",
      "Français",
      "Italiano",
      "Nederlands",
      "Norsk bokmål",
      "Polski",
      "Português",
      "Suomi",
      "Svenska",
    ]);
    expect(
      options()
        .filter((option) => option.getAttribute("aria-selected") === "true")
        .map((option) => option.dataset.tag)
    ).to.deep.equal(["en"]);
  });

  it("names each other language in the language shown too", async () => {
    const { option } = await renderMenu();

    expect(
      option("Deutsch").querySelector(".translated")!.textContent
    ).to.equal("German");
    expect(option("English").querySelector(".translated")).to.be.null;
  });

  it("finds a language by its own name, without accents", async () => {
    const { search, listed, find } = await renderMenu();

    expect(search.accessibleLabel).to.equal("Search languages");
    await find("francais");

    expect(listed()).to.deep.equal(["Français"]);
  });

  it("finds a language by its name in the language shown", async () => {
    const { listed, find } = await renderMenu();

    await find("German");

    expect(listed()).to.deep.equal(["Deutsch"]);
  });

  it("finds a language by its English name, whatever the language shown", async () => {
    setLanguage("nl");
    const { listed, find } = await renderMenu();

    await find("Finnish");

    expect(listed()).to.deep.equal(["Suomi"]);
  });

  it("says when no language matches", async () => {
    const { menu, listed, find } = await renderMenu();

    await find("Klingon");

    expect(listed()).to.deep.equal([]);
    const status = menu.shadowRoot!.querySelector('[role="status"]')!;
    expect(status.textContent!.trim()).to.equal("No language matches");
  });

  it("opens at an empty search, with the focus in it", async () => {
    const { search, open, find, focused, headerMenu } = await renderMenu();
    await open();
    await find("Deu");
    headerMenu.close();

    await open();

    expect(search.value).to.equal("");
    expect(focused()).to.equal(search);
  });

  it("goes down from the search to the language shown, and through the list", async () => {
    const { search, open, option, focused } = await renderMenu();
    await open();

    press(search, "ArrowDown");
    expect(focused()).to.equal(option("English"));
    press(option("English"), "ArrowDown");
    expect(focused()).to.equal(option("Español"));
    press(option("Español"), "Home");
    expect(focused()).to.equal(option("Dansk"));
    press(option("Dansk"), "ArrowUp");
    expect(focused()).to.equal(search);
  });

  it("picks the first match with Enter in the search", async () => {
    const { search, open, find, button, headerMenu } = await renderMenu();
    await open();
    await find("suo");

    press(search, "Enter");
    await new Promise((resolve) => setTimeout(resolve));

    expect(getLanguage()).to.equal("fi");
    const panel = headerMenu.shadowRoot!.querySelector("[popover]")!;
    expect(panel.matches(":popover-open")).to.be.false;
    // Back on the button, which shows the language now shown
    expect(headerMenu.shadowRoot!.activeElement).to.equal(button);
    await headerMenu.updateComplete;
    expect(headerMenu.value).to.equal("Suomi");
  });

  it("leaves Down and Enter to an input method while it composes", async () => {
    const { search, open, find, focused, headerMenu } = await renderMenu();
    await open();
    await find("suo");

    press(search, "ArrowDown", true);
    press(search, "Enter", true);
    // WebKit's Enter that commits a word comes after the composition ends,
    // marked only by its keyCode, which the constructor doesn't take
    const commit = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      composed: true,
    });
    Object.defineProperty(commit, "keyCode", { value: 229 });
    search.dispatchEvent(commit);
    await new Promise((resolve) => setTimeout(resolve));

    // Not to.equal: a failure would print both elements, which hangs the runner
    expect(focused() === search, "The focus left the search").to.be.true;
    expect(getLanguage()).to.equal("en");
    const panel = headerMenu.shadowRoot!.querySelector("[popover]")!;
    expect(panel.matches(":popover-open")).to.be.true;
  });

  it("keeps the names in the language shown readable on a picked out row", async () => {
    const { open, find, option, headerMenu } = await renderMenu();
    await open();
    // The first match is picked out, like a row under the pointer
    await find("German");
    const row = option("Deutsch");
    const translated = row.querySelector(".translated")!;
    const panel = headerMenu.shadowRoot!.querySelector("[popover]")!;

    for (const scheme of ["light", "dark"] as const) {
      setTheme(scheme);
      expect(
        contrast(
          getComputedStyle(translated).color,
          getComputedStyle(row).backgroundColor,
          getComputedStyle(panel).backgroundColor
        ),
        scheme
      ).to.be.at.least(4.5);
    }
  });

  it("shows the app in the language chosen", async () => {
    const { open, option } = await renderMenu();
    await open();

    option("Suomi").click();
    await new Promise((resolve) => setTimeout(resolve));

    expect(getLanguage()).to.equal("fi");
    expect(document.documentElement.lang).to.equal("fi");
  });

  it("goes back to the language shown, chosen while another loads", async () => {
    const { open, option } = await renderMenu();
    await open();

    // Another choice before Finnish shows, as when its catalog loads slowly
    option("Suomi").click();
    option("English").click();

    await waitUntil(
      () => document.documentElement.lang === "en",
      "Finnish replaced the later choice"
    );
    expect(getLanguage()).to.equal("en");
  });
});
