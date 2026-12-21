import { LitElement, css, html, nothing } from "lit";
import { customElement, property, query, state } from "lit/decorators.js";
import { ifDefined } from "lit/directives/if-defined.js";
import { styleMap } from "lit/directives/style-map.js";
import { fireEvent } from "../utils/fire-event.js";
import { mdiMenuDown } from "../utils/icons.js";
import { windowZoom } from "../utils/text-size.js";
import "./ha-svg-icon.js";

/** Where the open panel sits, in CSS pixels at the zoom it opened at */
interface Place {
  top: number;
  end: number;
  zoom: number;
}

/**
 * An icon button at the end of a header, and the panel it opens below it.
 * Given a value, like the language shown, the button shows it beside the
 * icon, with an arrow down like a menu's. Changing the text size zooms the window, but not the open panel: it keeps
 * its place and size on screen, so − and + stay under the pointer. It opens
 * at the new size next time.
 */
@customElement("header-menu")
export class HeaderMenu extends LitElement {
  /** Names the button and its panel */
  @property() label = "";

  @property() icon = "";

  /** What the menu is set to, shown on the button beside the icon */
  @property() value = "";

  /** The language `value` is written in, when not the page's */
  @property({ attribute: "value-lang" }) valueLang?: string;

  @state()
  private _place?: Place;

  /** Undoes the zoom since the panel opened */
  @state()
  private _scale = 1;

  @query("button")
  private _button!: HTMLButtonElement;

  @query("[popover]")
  private _panel!: HTMLElement;

  // A zoom resizes the window as CSS sees it, in the frame it shows in, so
  // the panel makes up for it in that same frame
  private readonly _onResize = () => {
    if (this._place) this._scale = this._place.zoom / windowZoom();
  };

  static styles = css`
    /* As high as a button with text, like Back beside it on the screens
       after the welcome screen. So every header is as high, and the button
       stays in its place from one screen to the next. Round without a
       value. */
    button {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.25rem;
      box-sizing: border-box;
      height: var(--wa-form-control-height);
      min-width: var(--wa-form-control-height);
      padding: 0;
      border: none;
      border-radius: var(--wa-border-radius-pill);
      background: none;
      font: inherit;
      font-weight: var(--wa-font-weight-action);
      color: var(--ha-secondary-text-color);
      white-space: nowrap;
      cursor: pointer;
    }

    button.with-value {
      padding-inline: 0.75rem 0.375rem;
    }

    /* The arrow sits close to the value, like a select's */
    .caret {
      margin-inline-start: -0.125rem;
    }

    button:hover,
    button:has(+ :popover-open) {
      background: var(--ha-hover-fill);
      color: var(--ha-text-color);
    }

    button:focus-visible {
      outline: var(--wa-focus-ring);
      outline-offset: var(--wa-focus-ring-offset);
    }

    [popover] {
      inset: auto;
      margin: 0;
      padding: 0;
      overflow-y: auto;
      border: 1px solid var(--ha-border-color);
      border-radius: var(--wa-border-radius-l);
      background: var(--ha-card-background);
      box-shadow: var(--wa-shadow-l);
      color: var(--ha-text-color);
      text-align: start;
    }

    /* A menu that lists rows, edge to edge, makes it thinner */
    .body {
      display: flex;
      flex-direction: column;
      gap: 1.25rem;
      min-width: 12rem;
      padding: var(--header-menu-padding, 1rem 1.25rem);
    }
  `;

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener("resize", this._onResize);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener("resize", this._onResize);
  }

  render() {
    const place = this._place;
    const scale = this._scale;
    const top = place ? place.top * scale : 0;
    return html`
      <button
        class=${this.value ? "with-value" : ""}
        popovertarget="panel"
        title=${this.label}
      >
        <ha-svg-icon .path=${this.icon}></ha-svg-icon>
        ${
          this.value
            ? html`<span lang=${ifDefined(this.valueLang)}>${this.value}</span>
                <ha-svg-icon class="caret" .path=${mdiMenuDown}></ha-svg-icon>`
            : nothing
        }
      </button>
      <div
        id="panel"
        popover
        role="dialog"
        aria-label=${this.label}
        style=${styleMap(
          place
            ? {
                top: `${top}px`,
                insetInlineEnd: `${place.end * scale}px`,
                maxHeight: `calc(100vh - ${top}px - 0.5rem)`,
              }
            : {}
        )}
        @beforetoggle=${this._onBeforeToggle}
        @toggle=${this._onToggle}
      >
        <div class="body" style=${styleMap({ zoom: String(scale) })}>
          ${
            place
              ? html`<slot></slot>`
              : // Closed, it holds no controls, also for tools that read the
                // page without following slots, like Playwright in WebKit
                nothing
          }
        </div>
      </div>
    `;
  }

  /** Closes the panel, and the focus goes back to the button */
  close() {
    this._panel.hidePopover();
  }

  // Whether the focus is on the button or on what the panel holds. Not
  // :focus-within, which Chrome doesn't match here for what is slotted in.
  private _hasFocus(): boolean {
    let focused = document.activeElement;
    while (focused) {
      if (this.contains(focused)) return true;
      focused = focused.shadowRoot?.activeElement ?? null;
    }
    return false;
  }

  private async _onToggle(event: ToggleEvent) {
    if (event.newState !== "open") return;
    // Its controls are in place once it has rendered open
    await this.updateComplete;
    fireEvent(this, "header-menu-opened");
  }

  private _onBeforeToggle(event: ToggleEvent) {
    this._scale = 1;
    if (event.newState !== "open") {
      this._place = undefined;
      // A closing popover gives the focus back to its button only from its
      // own tree, and the controls are slotted in: so after Escape, or
      // after choosing, the focus would be on nothing
      if (this._hasFocus()) this._button.focus();
      return;
    }
    const button = this._button.getBoundingClientRect();
    const rtl = getComputedStyle(this).direction === "rtl";
    this._place = {
      top: button.bottom + 4,
      end: rtl
        ? button.left
        : document.documentElement.clientWidth - button.right,
      zoom: windowZoom(),
    };
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "header-menu": HeaderMenu;
  }

  interface HAIEvents {
    /** The panel opened, with what it holds in place */
    "header-menu-opened": undefined;
  }
}
