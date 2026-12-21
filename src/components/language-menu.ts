import { LitElement, css, html, nothing } from "lit";
import { customElement, query, queryAll, state } from "lit/decorators.js";
import type WaInput from "@home-assistant/webawesome/dist/components/input/input.js";
import "@home-assistant/webawesome/dist/components/input/input.js";
import { getLanguage, localize } from "../localization/localize.js";
import {
  chooseLanguage,
  shippedLanguages,
  shownLanguage,
} from "../localization/initialize.js";
import { mdiCheck, mdiMagnify, mdiTranslate } from "../utils/icons.js";
import type { HeaderMenu } from "./header-menu.js";
import "./ha-svg-icon.js";
import "./header-menu.js";

/** Longer lists than this get a search field */
const LANGUAGES_WITHOUT_SEARCH = 10;

// The name of `tag` in `language`, capitalized as in a menu
function languageName(tag: string, language = tag): string {
  const name =
    new Intl.DisplayNames([language], { type: "language" }).of(tag) ?? tag;
  return name.charAt(0).toLocaleUpperCase(language) + name.slice(1);
}

// Without case or accents, so "francais" finds Français
const searchable = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

interface Language {
  tag: string;
  /** In its own words, like Deutsch */
  name: string;
  /** In the language shown, like German, when that differs */
  translated?: string;
}

/**
 * The languages the installer ships, like the language picker of Home
 * Assistant's onboarding: the button shows the language shown, and opens a
 * list with a search, each language in its own words and in the language
 * shown. Choosing one closes the list.
 */
@customElement("language-menu")
export class LanguageMenu extends LitElement {
  @state()
  private _search = "";

  /** The language whose row is in the tab order, after the last arrow key */
  @state()
  private _current?: string;

  @query("header-menu")
  private _menu!: HeaderMenu;

  @query("wa-input")
  private _searchField?: WaInput;

  @queryAll('[role="option"]')
  private _optionList!: NodeListOf<HTMLElement>;

  static styles = css`
    header-menu {
      --header-menu-padding: 0.5rem;
    }

    /* As wide as the longest names, so the panel keeps its width while the
       search narrows the list */
    .picker {
      display: flex;
      flex-direction: column;
      width: 16rem;
    }

    wa-input {
      margin-bottom: 0.5rem;
    }

    /* A long list scrolls under the search, which stays in sight */
    [role="listbox"] {
      display: flex;
      flex-direction: column;
      gap: 2px;
      max-height: min(20rem, 60vh);
      overflow-y: auto;
    }

    [role="option"] {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.5rem 0.75rem;
      border-radius: var(--wa-border-radius-m);
      cursor: pointer;
    }

    [role="option"]:hover,
    [role="option"].first-match {
      background: var(--ha-hover-fill);
    }

    [role="option"]:focus-visible {
      outline: var(--wa-focus-ring);
      outline-offset: calc(-1 * var(--wa-focus-ring-width));
    }

    [role="option"][aria-selected="true"] {
      background: color-mix(in srgb, var(--ha-primary-color) 12%, transparent);
    }

    .names {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-width: 0;
    }

    /* Readable on a row's hover and picked fills too, not only on the
       panel, unlike --ha-secondary-text-color */
    .translated {
      font-size: var(--wa-font-size-s);
      color: var(--ha-control-secondary-text-color);
    }

    .check {
      --mdc-icon-size: 1.25rem;
      flex-shrink: 0;
      color: var(--ha-primary-color);
    }

    .none {
      margin: 0;
      padding: 0.5rem 0.75rem;
      color: var(--ha-secondary-text-color);
    }
  `;

  // Hidden while English is the only language
  render() {
    const languages = shippedLanguages();
    if (languages.length < 2) return nothing;
    const shown = shownLanguage();
    const found = this._found(languages);
    // Enter in the search picks the first match, so it looks picked out
    const firstMatch = this._search ? found[0]?.tag : undefined;
    // One row is in the tab order: the last one an arrow key reached, else
    // the language shown, else the first
    const tabStop = [this._current, shown, found[0]?.tag].find((tag) =>
      found.some((language) => language.tag === tag)
    );
    return html`<header-menu
      label=${localize("components.language_menu.language")}
      .icon=${mdiTranslate}
      .value=${languageName(shown)}
      value-lang=${shown}
      @header-menu-opened=${this._onOpened}
    >
      <div class="picker">
        ${
          languages.length > LANGUAGES_WITHOUT_SEARCH
            ? html`<wa-input
                type="search"
                size="s"
                accessible-label=${localize("components.language_menu.search")}
                placeholder=${localize("components.language_menu.search")}
                with-clear
                .value=${this._search}
                @input=${this._onSearch}
                @keydown=${this._onSearchKeyDown}
              >
                <ha-svg-icon slot="start" .path=${mdiMagnify}></ha-svg-icon>
              </wa-input>`
            : nothing
        }
        <div
          role="listbox"
          aria-label=${localize("components.language_menu.language")}
          @click=${this._onListClick}
          @keydown=${this._onListKeyDown}
        >
          ${found.map(
            ({ tag, name, translated }) =>
              html`<div
                role="option"
                class=${tag === firstMatch ? "first-match" : ""}
                data-tag=${tag}
                aria-selected=${tag === shown ? "true" : "false"}
                tabindex=${tag === tabStop ? "0" : "-1"}
              >
                <span class="names">
                  <span lang=${tag}>${name}</span>
                  ${
                    translated
                      ? html`<span class="translated">${translated}</span>`
                      : nothing
                  }
                </span>
                ${
                  tag === shown
                    ? html`<ha-svg-icon
                        class="check"
                        .path=${mdiCheck}
                      ></ha-svg-icon>`
                    : nothing
                }
              </div>`
          )}
        </div>
        <div role="status">
          ${
            found.length
              ? nothing
              : html`<p class="none">
                  ${localize("components.language_menu.no_match")}
                </p>`
          }
        </div>
      </div>
    </header-menu>`;
  }

  // Found by its own name, by its name in the language shown, or in English
  private _found(languages: string[]): Language[] {
    const search = searchable(this._search);
    return languages
      .map((tag) => {
        const name = languageName(tag);
        const translated = languageName(tag, getLanguage());
        return {
          tag,
          name,
          translated: translated === name ? undefined : translated,
          words: [name, translated, languageName(tag, "en")],
        };
      })
      .filter(({ words }) =>
        words.some((word) => searchable(word).includes(search))
      )
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ tag, name, translated }) => ({ tag, name, translated }));
  }

  private get _options(): HTMLElement[] {
    return Array.from(this._optionList);
  }

  // Each time from the top: the search is empty, and the focus is in it, or
  // on the language shown when there is no search
  private async _onOpened() {
    this._search = "";
    this._current = undefined;
    await this.updateComplete;
    const shown = this._options.find(
      (option) => option.getAttribute("aria-selected") === "true"
    );
    shown?.scrollIntoView({ block: "nearest" });
    (this._searchField ?? shown)?.focus();
  }

  private _onSearch(event: Event) {
    this._search = (event.target as WaInput).value ?? "";
    this._current = undefined;
  }

  // Down goes into the list: to the first match, or before a search to the
  // language shown. Enter picks the first match. While an input method
  // composes, like for Chinese or Japanese, both keys are its own. WebKit
  // ends the composition before the keydown of the Enter that commits it,
  // which only its keyCode of 229 marks.
  private _onSearchKeyDown(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229) return;
    const options = this._options;
    const [first] = options;
    const into = this._search
      ? first
      : options.find((option) => option.tabIndex === 0);
    if (event.key === "ArrowDown" && into) {
      event.preventDefault();
      this._focus(into);
    } else if (event.key === "Enter" && this._search && first) {
      event.preventDefault();
      this._choose(first.dataset.tag!);
    }
  }

  private _onListClick(event: Event) {
    const option = (event.target as Element).closest<HTMLElement>(
      '[role="option"]'
    );
    if (option) this._choose(option.dataset.tag!);
  }

  // The arrow keys, Home and End move through the list, and up from the
  // first row goes back to the search. Enter or Space picks.
  private _onListKeyDown(event: KeyboardEvent) {
    const options = this._options;
    const option = event.target as HTMLElement;
    const at = options.indexOf(option);
    if (at < 0) return;
    const to = {
      ArrowDown: Math.min(at + 1, options.length - 1),
      ArrowUp: at - 1,
      Home: 0,
      End: options.length - 1,
    }[event.key];
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      this._choose(option.dataset.tag!);
    } else if (to !== undefined) {
      event.preventDefault();
      const next = options[to];
      if (next) this._focus(next);
      else this._searchField?.focus();
    }
  }

  private _focus(option: HTMLElement) {
    this._current = option.dataset.tag;
    option.focus();
  }

  private _choose(tag: string) {
    this._menu.close();
    void chooseLanguage(tag);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "language-menu": LanguageMenu;
  }
}
