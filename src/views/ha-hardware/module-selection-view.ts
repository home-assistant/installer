import { localize } from "../../localization/localize.js";
import { LitElement, html } from "lit";
import {
  ViewAccessibility,
  reducedMotionStyles,
} from "../../utils/view-accessibility.js";
import { optionCardStyles } from "../../utils/option-card-styles.js";
import { customElement } from "lit/decorators.js";
import { wizardState } from "../../state/wizard-state.js";
import { clearDriveSelection } from "../../utils/drive-selection.js";
import {
  haHardwareName,
  isYellowCm4,
  type YellowModuleId,
} from "../../state/ha-hardware.js";
import { goToNextStep } from "../../components/wizard-next.js";
import "../../components/option-card.js";
import type { OptionCard } from "../../components/option-card.js";
import { renderStepHeading, stepStyles } from "../../utils/step-styles.js";

/**
 * Picks the compute module in a Yellow, after the device step. Each module is
 * prepared differently, so this decides the hardware, its board and its
 * drive; for a CM4, the next step asks whether it was used before.
 */
@customElement("ha-hardware-module-selection-view")
export class HaHardwareModuleSelectionView extends LitElement {
  protected readonly _accessibility = new ViewAccessibility(this);
  static styles = [stepStyles, reducedMotionStyles, optionCardStyles];

  connectedCallback() {
    super.connectedCallback();
    const { haHardware } = wizardState.getState().selections;
    const module = this._modules().find(({ id }) => id === haHardware);
    if (module) {
      // The device step reloads the catalog, which may have changed its storage
      wizardState.setSelection("deviceConfig", module.config);
    } else if (haHardware) {
      // The catalog no longer offers the module picked before
      wizardState.setSelections({
        haHardware: undefined,
        deviceConfig: undefined,
      });
      clearDriveSelection();
    }
  }

  render() {
    return html`
      ${renderStepHeading(
        localize(
          "views.ha_hardware.module_selection_view.select_your_compute_module"
        ),
        localize(
          "views.ha_hardware.module_selection_view.yellow_compute_module_hint"
        )
      )}

      <div
        class="options"
        role="group"
        aria-label=${localize(
          "views.ha_hardware.module_selection_view.compute_module"
        )}
      >
        ${this._cards().map(
          (card) => html`
            <option-card
              heading=${
                card === "cm4"
                  ? localize("views.ha_hardware.module_selection_view.cm4")
                  : localize("views.ha_hardware.module_selection_view.cm5")
              }
              description=${
                card === "cm4"
                  ? localize(
                      "views.ha_hardware.module_selection_view.cm4_description"
                    )
                  : localize(
                      "views.ha_hardware.module_selection_view.cm5_description"
                    )
              }
              icon="chip"
              .value=${card}
              @click=${this._onPickModule}
            ></option-card>
          `
        )}
      </div>
    `;
  }

  /** The modules the catalog has, in either of their ways to be written. */
  private _modules() {
    return wizardState.getState().selections.yellowModules ?? [];
  }

  /** One card per module: whether a CM4 was used is asked on the next step. */
  private _cards(): ("cm4" | "cm5")[] {
    const ids = this._modules().map(({ id }) => id);
    return [
      ...(ids.some((id) => isYellowCm4(id)) ? (["cm4"] as const) : []),
      ...(ids.includes("yellow-cm5") ? (["cm5"] as const) : []),
    ];
  }

  private _onPickModule(e: Event) {
    const card = (e.currentTarget as OptionCard).value;
    const ids = this._modules().map(({ id }) => id);
    const { haHardware } = wizardState.getState().selections;
    let id: YellowModuleId | undefined;
    if (card === "cm5") {
      id = "yellow-cm5";
    } else if (
      isYellowCm4(haHardware) &&
      ids.includes(haHardware as YellowModuleId)
    ) {
      // Back from the next step, keep its answer
      id = haHardware as YellowModuleId;
    } else {
      // Until the next step says it is new, take the way that works for any
      id = ids.includes("yellow-cm4-rpiboot")
        ? "yellow-cm4-rpiboot"
        : "yellow-cm4";
    }
    if (selectYellowModule(id)) goToNextStep(this);
  }
}

/**
 * Makes `id` the Yellow's module, with its name and storage config from the
 * catalog. A new CM4 is installed from a USB drive and the others on their
 * eMMC, so a change of way clears the drive. False if the catalog lacks it.
 */
export function selectYellowModule(id: YellowModuleId): boolean {
  const { yellowModules, haHardware } = wizardState.getState().selections;
  const module = yellowModules?.find((module) => module.id === id);
  if (!module) return false;
  wizardState.setSelections({
    haHardware: module.id,
    deviceName: haHardwareName(module.id),
    deviceConfig: module.config,
  });
  if (haHardware !== module.id) clearDriveSelection();
  return true;
}

declare global {
  interface HTMLElementTagNameMap {
    "ha-hardware-module-selection-view": HaHardwareModuleSelectionView;
  }
}
