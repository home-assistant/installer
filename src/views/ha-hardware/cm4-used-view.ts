import { localize } from "../../localization/localize.js";
import { LitElement, html } from "lit";
import { customElement } from "lit/decorators.js";
import {
  ViewAccessibility,
  reducedMotionStyles,
} from "../../utils/view-accessibility.js";
import { optionCardStyles } from "../../utils/option-card-styles.js";
import type { YellowModuleId } from "../../state/ha-hardware.js";
import { goToNextStep } from "../../components/wizard-next.js";
import "../../components/option-card.js";
import type { OptionCard } from "../../components/option-card.js";
import { renderStepHeading, stepStyles } from "../../utils/step-styles.js";
import { selectYellowModule } from "./module-selection-view.js";

/**
 * Asks whether the Yellow's CM4 was used before. A CM4 starts the USB
 * installer only while nothing is on its eMMC; anything else is written over
 * USB-C, which works either way, so not knowing counts as used.
 */
@customElement("ha-hardware-cm4-used-view")
export class HaHardwareCm4UsedView extends LitElement {
  protected readonly _accessibility = new ViewAccessibility(this);
  static styles = [stepStyles, reducedMotionStyles, optionCardStyles];

  render() {
    return html`
      ${renderStepHeading(
        localize("views.ha_hardware.cm4_used_view.title"),
        localize("views.ha_hardware.cm4_used_view.subtitle")
      )}

      <div
        class="options"
        role="group"
        aria-label=${localize("views.ha_hardware.cm4_used_view.title")}
      >
        <option-card
          heading=${localize("views.ha_hardware.cm4_used_view.new")}
          description=${localize(
            "views.ha_hardware.cm4_used_view.new_description"
          )}
          icon="chip"
          .value=${"yellow-cm4"}
          @click=${this._onPick}
        ></option-card>
        <option-card
          heading=${localize("views.ha_hardware.cm4_used_view.used")}
          description=${localize(
            "views.ha_hardware.cm4_used_view.used_description"
          )}
          icon="chip"
          .value=${"yellow-cm4-rpiboot"}
          @click=${this._onPick}
        ></option-card>
      </div>
    `;
  }

  private _onPick(e: Event) {
    const id = (e.currentTarget as OptionCard).value as YellowModuleId;
    if (selectYellowModule(id)) goToNextStep(this);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "ha-hardware-cm4-used-view": HaHardwareCm4UsedView;
  }
}
