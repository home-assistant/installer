import { localize, localizeContent } from "../../localization/localize.js";
import { LitElement, html, css } from "lit";
import { customElement } from "lit/decorators.js";
import { ViewAccessibility } from "../../utils/view-accessibility.js";
import { WizardStateController } from "../../state/wizard-state-controller.js";
import { renderExternalLink } from "../../utils/external-link.js";
import { linkStyles } from "../../utils/link-styles.js";
import { sectionLabelStyles } from "../../utils/section-label-styles.js";
import {
  BACKUP_GUIDE_URL,
  YELLOW_CM4_KIT_GUIDE_URL,
  YELLOW_CM5_KIT_GUIDE_URL,
} from "../../utils/urls.js";
import { renderStepHeading, stepStyles } from "../../utils/step-styles.js";
import "../../components/inline-notice.js";
import "./connect-instructions.js";

/**
 * Setting up the board so this computer sees its storage, a step of its own
 * where that takes more than plugging in a drive. It opens the case, so the
 * step first says so, then what it needs, then how, in one place.
 */
@customElement("ha-hardware-connect-view")
export class HaHardwareConnectView extends LitElement {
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

      ul {
        padding-inline-start: 1.25rem;
      }

      ha-hardware-connect-instructions {
        margin-bottom: 0;
      }
    `,
  ];

  render() {
    const hardware = this._wizard.state.selections.haHardware;
    const cm5 = hardware === "yellow-cm5";
    return html`
      ${renderStepHeading(
        localize("views.ha_hardware.connect_view.title"),
        localize("views.ha_hardware.connect_view.subtitle")
      )}
      <div class="content">
        <inline-notice>
          <p>
            ${
              cm5
                ? localize("views.ha_hardware.connect_view.cm5_warning")
                : localize("views.ha_hardware.connect_view.cm4_warning")
            }
          </p>
        </inline-notice>

        <section>
          <h3 class="section-label">
            ${localize("views.ha_hardware.connect_view.requirements")}
          </h3>
          <ul>
            <li>${localize("views.ha_hardware.connect_view.cable")}</li>
            <li>${localize("views.ha_hardware.connect_view.port")}</li>
          </ul>
        </section>

        <p>
          ${localizeContent("views.ha_hardware.connect_view.back_up", {
            link: renderExternalLink(
              BACKUP_GUIDE_URL,
              localize("views.ha_hardware.connect_view.backup_guide")
            ),
          })}
        </p>

        <p>
          ${
            // A new kit has its module and heat sink to seat first, which
            // Nabu Casa's guide for it shows; its later steps are these
            cm5
              ? localizeContent("views.ha_hardware.connect_view.cm5_new_kit", {
                  guide: renderExternalLink(
                    YELLOW_CM5_KIT_GUIDE_URL,
                    localize("views.ha_hardware.connect_view.kit_guide")
                  ),
                })
              : localizeContent("views.ha_hardware.connect_view.cm4_new_kit", {
                  guide: renderExternalLink(
                    YELLOW_CM4_KIT_GUIDE_URL,
                    localize("views.ha_hardware.connect_view.kit_guide")
                  ),
                })
          }
        </p>

        <ha-hardware-connect-instructions
          .hardware=${hardware}
          standalone
        ></ha-hardware-connect-instructions>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "ha-hardware-connect-view": HaHardwareConnectView;
  }
}
