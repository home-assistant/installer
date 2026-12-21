import { localize } from "../../localization/localize.js";
import { linkStyles } from "../../utils/link-styles.js";
import { LitElement, html } from "lit";
import {
  ViewAccessibility,
  reducedMotionStyles,
} from "../../utils/view-accessibility.js";
import { customElement } from "lit/decorators.js";
import type { HaosConfig } from "../../api/index.js";
import { wizardState } from "../../state/wizard-state.js";
import {
  HA_HARDWARE,
  YELLOW_DEVICE_ID,
  haDeviceName,
  installerConfig,
  isYellow,
  type HaHardware,
} from "./hardware.js";
import "../../components/device-card.js";
import { renderStepHeading, stepStyles } from "../../utils/step-styles.js";
import { loadStateStyles } from "../../utils/load-state.js";
import { DeviceCatalog, deviceGridStyles } from "../../utils/device-catalog.js";

/** A device on offer, with the storage config its write uses */
interface HardwareChoice {
  hardware: HaHardware;
  config: HaosConfig;
}

@customElement("ha-hardware-device-selection-view")
export class HaHardwareDeviceSelectionView extends LitElement {
  protected readonly _accessibility = new ViewAccessibility(this);
  static styles = [
    stepStyles,
    loadStateStyles,
    reducedMotionStyles,
    // Error messages from the catalog can carry links
    linkStyles,
    deviceGridStyles,
  ];

  /**
   * Selectable hardware, each with the storage config its write uses. Both
   * Yellows share one card; the next step picks the compute module.
   */
  private readonly _catalog: DeviceCatalog<HardwareChoice> = new DeviceCatalog(
    this,
    this._accessibility,
    {
      // The Green and Yellow get a pinned installer. The Blue runs regular
      // HAOS, so it is only offered while the catalog still lists its board.
      offer: (manifest) =>
        HA_HARDWARE.flatMap((hardware) => {
          const config = hardware.installer
            ? installerConfig(hardware.installer)
            : manifest.devices.find(
                (device) => device.haos.board === hardware.manifestBoard
              )?.haos;
          return config ? [{ hardware, config }] : [];
        }),
      id: ({ hardware }) => hardware.deviceId,
      selections: ({ hardware, config }) => {
        const yellow = hardware.deviceId === YELLOW_DEVICE_ID;
        // A compute module picked before still names the Yellow and its board
        const keepModule =
          yellow && isYellow(wizardState.getState().selections.haHardware);
        return {
          deviceImage: hardware.image,
          // The Yellow's compute module is picked on a step of its own
          yellowModules: yellow ? this._yellowModules() : undefined,
          ...(!keepModule && {
            haHardware: yellow ? undefined : hardware.id,
            deviceName: haDeviceName(hardware),
            deviceConfig: yellow ? undefined : config,
          }),
        };
      },
      // The hardware, and a Yellow's compute modules, go with the device
      dependents: {
        haHardware: undefined,
        yellowModules: undefined,
      },
      // Back from the module step, the catalog may offer other modules now
      refresh: ({ hardware }) => {
        if (hardware.deviceId === YELLOW_DEVICE_ID) {
          wizardState.setSelection("yellowModules", this._yellowModules());
        }
      },
    }
  );

  render() {
    return html`
      ${renderStepHeading(
        localize(
          "views.ha_hardware.device_selection_view.select_your_home_assistant_device"
        ),
        localize("views.ha_hardware.device_selection_view.subtitle")
      )}
      ${this._catalog.render(
        () => html`
          <div
            class="devices-grid"
            role="group"
            aria-label=${localize("common.home_assistant_hardware")}
          >
            ${this._cards().map(
              (choice) => html`
                <device-card
                  .value=${choice.hardware.deviceId}
                  .name=${haDeviceName(choice.hardware)}
                  .image=${choice.hardware.image}
                  @click=${this._catalog.onPick}
                ></device-card>
              `
            )}
          </div>
        `
      )}
    `;
  }

  /** One card per device, so the Yellow shows once whatever its module. */
  private _cards(): HardwareChoice[] {
    return this._catalog.devices.filter(
      ({ hardware }, index, all) =>
        all.findIndex(
          (other) => other.hardware.deviceId === hardware.deviceId
        ) === index
    );
  }

  /** The Yellow's compute modules, for the step that picks one. */
  private _yellowModules() {
    return this._catalog.devices.flatMap(({ hardware: { id }, config }) =>
      isYellow(id) ? [{ id, config }] : []
    );
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "ha-hardware-device-selection-view": HaHardwareDeviceSelectionView;
  }
}
