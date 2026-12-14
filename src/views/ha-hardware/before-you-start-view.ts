import { localize, localizeContent } from "../../localization/localize.js";
import { LitElement, html, css, nothing } from "lit";
import { customElement } from "lit/decorators.js";
import { ViewAccessibility } from "../../utils/view-accessibility.js";
import { WizardStateController } from "../../state/wizard-state-controller.js";
import { renderExternalLink } from "../../utils/external-link.js";
import { linkStyles } from "../../utils/link-styles.js";
import { sectionLabelStyles } from "../../utils/section-label-styles.js";
import {
  BACKUP_GUIDE_URL,
  GREEN_RESET_GUIDE_URL,
  YELLOW_CM4_KIT_GUIDE_URL,
} from "../../utils/urls.js";
import { mdiInformation } from "../../utils/icons.js";
import { renderIcon } from "../../utils/render-icon.js";
import { renderAnnouncedName } from "../../utils/device-access.js";
import { HOME_ASSISTANT_PORT } from "../../utils/external-url.js";
import type { HaHardwareId } from "../../state/ha-hardware.js";
import { renderStepHeading, stepStyles } from "../../utils/step-styles.js";

/** What one device's install needs, and what it erases. */
interface BeforeYouStart {
  /** It ships with Home Assistant, the first thing to know */
  subtitle?: string;
  /** So say when reinstalling is worth it; localized content for Lit */
  note?: unknown;
  requirements: string[];
  /** For a new kit, where its guide shows seating the module first */
  newKit?: unknown;
  howItWorks: string;
  /** Back up first, with a link to how; localized content for Lit */
  backUp?: unknown;
}

/**
 * Before anything is connected: why reinstall at all, what to have at hand,
 * and what the install erases. Official hardware ships with Home Assistant,
 * so this is where the user decides it is worth it.
 */
@customElement("ha-hardware-before-you-start-view")
export class HaHardwareBeforeYouStartView extends LitElement {
  protected readonly _accessibility = new ViewAccessibility(this);
  private readonly _wizard = new WizardStateController(this);

  static styles = [
    stepStyles,
    linkStyles,
    sectionLabelStyles,
    css`
      .content {
        display: flex;
        flex-direction: column;
        gap: 1.5rem;
        width: 100%;
        max-width: var(--ha-content-width);
        color: var(--ha-text-color);
        line-height: 1.6;
      }

      section {
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
      }

      p,
      ul {
        margin: 0;
      }

      /* Information, not a warning: tinted with the theme's primary color
         and marked with the info icon the reinstall dialog uses, where the
         orange of a notice would read as a warning */
      .note {
        display: flex;
        align-items: flex-start;
        gap: 0.75rem;
        padding: 1rem;
        background-color: color-mix(
          in srgb,
          var(--ha-primary-color) 8%,
          transparent
        );
        border: 1px solid
          color-mix(in srgb, var(--ha-primary-color) 30%, transparent);
        border-radius: var(--ha-small-border-radius);
        font-size: 0.875rem;
        line-height: 1.5;
      }

      .note svg {
        flex-shrink: 0;
        width: 1.25rem;
        /* One line of text tall, so it lines up with the first line */
        height: 1.3125rem;
        fill: var(--ha-primary-color);
      }

      ul {
        padding-inline-start: 1.25rem;
      }
    `,
  ];

  render() {
    const hardware = this._wizard.state.selections.haHardware;
    const content = hardware && this._content(hardware);
    // The step only shows for hardware it has content for
    if (!hardware || !content) return nothing;
    const title = localize("views.ha_hardware.before_you_start_view.title");
    return html`
      ${
        content.subtitle
          ? renderStepHeading(title, content.subtitle)
          : html`<h2>${title}</h2>`
      }
      <div class="content">
        ${
          content.note
            ? html`<div class="note">
                ${renderIcon(mdiInformation)}
                <p>${content.note}</p>
              </div>`
            : nothing
        }

        <section>
          <h3 class="section-label">
            ${localize("views.ha_hardware.before_you_start_view.requirements")}
          </h3>
          <ul>
            ${content.requirements.map((item) => html`<li>${item}</li>`)}
          </ul>
        </section>

        ${content.newKit ? html`<p>${content.newKit}</p>` : nothing}

        <section>
          <h3 class="section-label">
            ${localize("views.ha_hardware.before_you_start_view.how_it_works")}
          </h3>
          <p>${content.howItWorks}</p>
          <p>${content.backUp}</p>
        </section>
      </div>
    `;
  }

  private _content(hardware: HaHardwareId): BeforeYouStart | undefined {
    switch (hardware) {
      case "green":
        return {
          subtitle: localize(
            "views.ha_hardware.before_you_start_view.green_subtitle"
          ),
          // A new one only needs plugging in, the likelier case. A used one
          // can often be reset with its button, which needs no microSD card.
          // Nabu Casa's article says which Home Assistant OS that needs.
          note: localizeContent(
            "views.ha_hardware.before_you_start_view.green_note",
            {
              // A boxed Green may still run the Home Assistant OS it shipped
              // with, which only answers on its port
              host: renderAnnouncedName(HOME_ASSISTANT_PORT),
              link: renderExternalLink(
                GREEN_RESET_GUIDE_URL,
                localize(
                  "views.ha_hardware.before_you_start_view.green_reset_guide"
                )
              ),
            }
          ),
          requirements: [
            localize("views.ha_hardware.before_you_start_view.green_card"),
            localize("views.ha_hardware.before_you_start_view.green_reader"),
          ],
          howItWorks: localize(
            "views.ha_hardware.before_you_start_view.green_how_it_works"
          ),
          backUp: localizeContent(
            "views.ha_hardware.before_you_start_view.green_back_up",
            { link: this._backupLink() }
          ),
        };
      case "yellow-cm4":
        // The step before just asked whether this one was used before, so
        // only what the install takes is left to say
        return {
          requirements: [
            localize(
              "views.ha_hardware.before_you_start_view.yellow_cm4_drive"
            ),
            localize("views.ha_hardware.before_you_start_view.yellow_cm4_port"),
          ],
          newKit: localizeContent(
            "views.ha_hardware.before_you_start_view.yellow_cm4_new_kit",
            {
              guide: renderExternalLink(
                YELLOW_CM4_KIT_GUIDE_URL,
                localize("views.ha_hardware.before_you_start_view.kit_guide")
              ),
            }
          ),
          howItWorks: localize(
            "views.ha_hardware.before_you_start_view.yellow_cm4_how_it_works"
          ),
          backUp: localizeContent(
            "views.ha_hardware.before_you_start_view.yellow_cm4_back_up",
            { link: this._backupLink() }
          ),
        };
      case "blue":
        return {
          subtitle: localize(
            "views.ha_hardware.before_you_start_view.blue_subtitle"
          ),
          // A new one only needs plugging in, the likelier case
          note: localizeContent(
            "views.ha_hardware.before_you_start_view.blue_note",
            // A Blue was last sold long ago, so it may still run the Home
            // Assistant OS it shipped with, which only answers on its port
            { host: renderAnnouncedName(HOME_ASSISTANT_PORT) }
          ),
          requirements: [
            localize("views.ha_hardware.before_you_start_view.blue_hex_key"),
            localize("views.ha_hardware.before_you_start_view.blue_connection"),
          ],
          howItWorks: localize(
            "views.ha_hardware.before_you_start_view.blue_how_it_works"
          ),
          backUp: localizeContent(
            "views.ha_hardware.before_you_start_view.blue_back_up",
            { link: this._backupLink() }
          ),
        };
      default:
        // A module written with rpiboot says this on its Connect step
        return undefined;
    }
  }

  private _backupLink() {
    return renderExternalLink(
      BACKUP_GUIDE_URL,
      localize("views.ha_hardware.before_you_start_view.backup_guide")
    );
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "ha-hardware-before-you-start-view": HaHardwareBeforeYouStartView;
  }
}
