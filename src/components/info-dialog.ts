import { localize } from "../localization/localize.js";
import { css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import "@home-assistant/webawesome/dist/components/button/button.js";
import { DialogBase } from "./dialog-base.js";

/**
 * Informational dialog built on DialogBase.
 *
 * Toggle `open`, set `heading` / `message` / `primaryLabel` / `secondaryLabel` /
 * `primaryVariant` / `emphasis`, and listen for `dialog-primary` /
 * `dialog-secondary`. With an `alternativeLabel`, a second way to go on sits
 * next to the primary one and reports `dialog-alternative`.
 * Escape, backdrop click, and the header close button all map to
 * `dialog-secondary` (dismiss).
 *
 * @slot - The body, below the message.
 * @slot footer-start - A link at the start of the footer, such as one to read
 *   more elsewhere. It stays apart from the buttons, at the end.
 */
@customElement("info-dialog")
export class InfoDialog extends DialogBase {
  static styles = [
    DialogBase.styles,
    css`
      /* Takes the room the buttons leave, so it keeps to the start even on
         a line of its own */
      ::slotted([slot="footer-start"]) {
        flex-grow: 1;
        display: flex;
        align-items: center;
      }

      /* The buttons stay together at the end. Where they don't fit beside
         the footer-start link, they go below it as one row. */
      .actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: end;
        gap: var(--wa-space-xs);
        margin-inline-start: auto;
      }
    `,
  ];

  @property({ type: String })
  heading = "";

  @property({ type: String })
  message = "";

  @property({ type: String, attribute: "primary-label" })
  primaryLabel = localize("components.info_dialog.ok");

  @property({ type: String, attribute: "secondary-label" })
  secondaryLabel = "";

  /** Another way to go on, for a dialog that asks which of two applies. */
  @property({ type: String, attribute: "alternative-label" })
  alternativeLabel = "";

  /**
   * "danger" when the primary button does something that can't be undone.
   * The title then warns, as the erase dialog's does.
   */
  @property({ type: String, attribute: "primary-variant" })
  primaryVariant: "brand" | "danger" = "brand";

  /**
   * Which button stands out. "secondary" when most people should not take the
   * primary action. Dismissing still means secondary either way.
   */
  @property({ type: String })
  emphasis: "primary" | "secondary" = "primary";

  protected renderContent() {
    const secondaryStandsOut = this.emphasis === "secondary";

    return html`
      ${this.renderTitle(
        this.heading,
        this.primaryVariant === "danger" ? "warning" : "info"
      )}
      ${
        this.message
          ? html`<p class="dialog-message">${this.message}</p>`
          : nothing
      }
      <slot></slot>
      <slot name="footer-start" slot="footer"></slot>
      <div slot="footer" class="actions">
        ${
          this.secondaryLabel
            ? html`
                <wa-button
                  pill
                  variant=${secondaryStandsOut ? "brand" : "neutral"}
                  appearance=${secondaryStandsOut ? "accent" : "outlined"}
                  @click=${this._onSecondary}
                >
                  ${this.secondaryLabel}
                </wa-button>
              `
            : ""
        }
        ${
          this.alternativeLabel
            ? html`
                <wa-button
                  pill
                  variant=${secondaryStandsOut ? "neutral" : "brand"}
                  appearance="outlined"
                  @click=${this._onAlternative}
                >
                  ${this.alternativeLabel}
                </wa-button>
              `
            : ""
        }
        <wa-button
          pill
          variant=${secondaryStandsOut ? "neutral" : this.primaryVariant}
          appearance=${secondaryStandsOut ? "outlined" : "accent"}
          @click=${this._onPrimary}
        >
          ${this.primaryLabel}
        </wa-button>
      </div>
    `;
  }

  private _onSecondary() {
    this.choose("dialog-secondary");
  }

  private _onAlternative() {
    this.choose("dialog-alternative");
  }

  private _onPrimary() {
    this.choose("dialog-primary");
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "info-dialog": InfoDialog;
  }
}
