import { localize, localizeContent } from "../../localization/localize.js";
import { linkStyles } from "../../utils/link-styles.js";
import { LitElement, html, css, nothing } from "lit";
import {
  ViewAccessibility,
  reducedMotionStyles,
} from "../../utils/view-accessibility.js";
import { customElement, state } from "lit/decorators.js";
import type { HaosConfig } from "../../api/index.js";
import { wizardState } from "../../state/wizard-state.js";
import { renderAnnouncedName } from "../../utils/device-access.js";
import { HOME_ASSISTANT_PORT } from "../../utils/external-url.js";
import { renderExternalLink } from "../../utils/external-link.js";
import { BACKUP_GUIDE_URL } from "../../utils/urls.js";
import {
  HA_HARDWARE,
  YELLOW_DEVICE_ID,
  haDeviceName,
  installerConfig,
  isYellow,
  type HaHardware,
} from "./hardware.js";
import "../../components/device-card.js";
import "../../components/info-dialog.js";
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
    linkStyles,
    deviceGridStyles,
    css`
      .reinstall-message,
      .reinstall-note {
        margin: 0;
        font-size: 0.9375rem;
        line-height: 1.6;
        color: var(--ha-text-color);
      }

      .reinstall-note {
        margin-top: 1rem;
      }
    `,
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
          // Only the Yellow's dialog asks, each time it opens
          ...(!yellow && { yellowReinstall: undefined }),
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
        yellowReinstall: undefined,
      },
      // Back from the module step, the catalog may offer other modules now
      refresh: ({ hardware }) => {
        if (hardware.deviceId === YELLOW_DEVICE_ID) {
          wizardState.setSelection("yellowModules", this._yellowModules());
        }
      },
    }
  );

  /** Settles the open reinstall question; unset while none is asked. */
  @state()
  private _confirmReinstall?: (confirmed: boolean) => void;

  disconnectedCallback() {
    super.disconnectedCallback();
    this._answerReinstall(false);
  }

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

          ${this._renderReinstallDialog()}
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

  private _renderReinstallDialog() {
    // Only the Yellow asks: a Yellow kit may come without a compute module,
    // so nothing is on it yet, and a module that was used before is prepared
    // differently from a new one. Its answer picks the way.
    if (this._catalog.selected !== YELLOW_DEVICE_ID) return nothing;
    // A Yellow that came with its module may still run the Home Assistant OS
    // it shipped with, which only answers on its port
    const host = renderAnnouncedName(HOME_ASSISTANT_PORT);
    const backup = renderExternalLink(
      BACKUP_GUIDE_URL,
      localize("views.ha_hardware.device_selection_view.backup_guide")
    );
    return html`
      <info-dialog
        ?open=${!!this._confirmReinstall}
        heading=${localize(
          "views.ha_hardware.device_selection_view.yellow_may_be_ready"
        )}
        primary-label=${localize("common.install")}
        alternative-label=${localize(
          "views.ha_hardware.device_selection_view.reinstall"
        )}
        emphasis="primary"
        @dialog-primary=${this._onNewModule}
        @dialog-alternative=${this._onUsedModule}
        @dialog-secondary=${this._onReinstallDeclined}
      >
        <p class="reinstall-message">
          ${localizeContent(
            "views.ha_hardware.device_selection_view.yellow_comes_installed",
            { host }
          )}
        </p>
        <p class="reinstall-note">
          <strong>
            ${localize(
              "views.ha_hardware.device_selection_view.yellow_new_module"
            )}
          </strong>
          ${localize(
            "views.ha_hardware.device_selection_view.yellow_new_module_steps"
          )}
        </p>
        <p class="reinstall-note">
          <strong>
            ${localize(
              "views.ha_hardware.device_selection_view.yellow_used_module"
            )}
          </strong>
          ${localize(
            "views.ha_hardware.device_selection_view.yellow_used_module_steps"
          )}
          ${backup}
        </p>
      </info-dialog>
    `;
  }

  /**
   * A Yellow may have Home Assistant installed already, and its compute
   * module is prepared one way when new and another when used, so ask
   * before going on. The other devices go on to the step that says what
   * reinstalling takes. Resolves true to go on.
   */
  confirmReinstall(): Promise<boolean> {
    this._answerReinstall(false);
    if (this._catalog.selected !== YELLOW_DEVICE_ID) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      this._confirmReinstall = resolve;
    });
  }

  /** The Yellow's compute module was never used, so it installs from USB. */
  private _onNewModule() {
    wizardState.setSelection("yellowReinstall", false);
    this._answerReinstall(true);
  }

  /** The Yellow's compute module has something on it, so rpiboot writes it. */
  private _onUsedModule() {
    wizardState.setSelection("yellowReinstall", true);
    this._answerReinstall(true);
  }

  private _onReinstallDeclined() {
    this._answerReinstall(false);
  }

  private _answerReinstall(confirmed: boolean) {
    const resolve = this._confirmReinstall;
    this._confirmReinstall = undefined;
    resolve?.(confirmed);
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
