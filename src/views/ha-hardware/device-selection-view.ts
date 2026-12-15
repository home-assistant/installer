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
import { renderExternalLink } from "../../utils/external-link.js";
import {
  BACKUP_GUIDE_URL,
  BLUE_PRODUCT_URL,
  GREEN_PRODUCT_URL,
  YELLOW_PRODUCT_URL,
} from "../../utils/urls.js";
import { mdiOpenInNew } from "../../utils/icons.js";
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
import "../../components/ha-svg-icon.js";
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

      /* A link, as it goes elsewhere, but as easy to hit as the buttons */
      .product-link {
        display: inline-flex;
        align-items: center;
        gap: 0.25rem;
        min-height: 44px;
        font-size: 0.9375rem;
        font-weight: 500;
      }

      .product-link ha-svg-icon {
        flex-shrink: 0;
        --mdc-icon-size: 18px;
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
    const hardware = HA_HARDWARE.find(
      ({ deviceId }) => deviceId === this._catalog.selected
    );
    if (!hardware) return nothing;
    // A Yellow kit may come without a compute module, so nothing is on it yet.
    // The others are ready to use, so going back is what most people want.
    // A module that was used before is prepared differently from a new one, so
    // the Yellow's dialog offers both and the answer picks the way.
    const yellow = hardware.deviceId === YELLOW_DEVICE_ID;
    const host = renderAnnouncedName();
    const backup = renderExternalLink(
      BACKUP_GUIDE_URL,
      localize("views.ha_hardware.device_selection_view.backup_guide")
    );
    return html`
      <info-dialog
        ?open=${!!this._confirmReinstall}
        heading=${
          yellow
            ? localize(
                "views.ha_hardware.device_selection_view.yellow_may_be_ready"
              )
            : hardware.id === "blue"
              ? localize("views.ha_hardware.device_selection_view.blue_ready")
              : localize("views.ha_hardware.device_selection_view.green_ready")
        }
        primary-label=${
          yellow
            ? localize("common.install")
            : localize("views.ha_hardware.device_selection_view.reinstall")
        }
        alternative-label=${
          yellow
            ? localize("views.ha_hardware.device_selection_view.reinstall")
            : ""
        }
        secondary-label=${
          // The Yellow's has two ways to go on already; its close button and
          // Escape still go back
          yellow ? "" : localize("common.go_back")
        }
        emphasis=${yellow ? "primary" : "secondary"}
        @dialog-primary=${yellow ? this._onNewModule : this._onReinstallConfirmed}
        @dialog-alternative=${this._onUsedModule}
        @dialog-secondary=${this._onReinstallDeclined}
      >
        ${
          yellow
            ? html`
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
              `
            : html`
                <p class="reinstall-message">
                  <strong>
                    ${localize(
                      "views.ha_hardware.device_selection_view.just_got_it"
                    )}
                  </strong>
                  ${localizeContent(
                    "views.ha_hardware.device_selection_view.just_got_it_steps",
                    { host }
                  )}
                </p>
                <p class="reinstall-note">
                  <strong>
                    ${localize(
                      "views.ha_hardware.device_selection_view.starting_over"
                    )}
                  </strong>
                  ${localize(
                    "views.ha_hardware.device_selection_view.starting_over_steps"
                  )}
                  ${backup}
                </p>
              `
        }
        ${this._renderProductLink(hardware)}
      </info-dialog>
    `;
  }

  /** The device's page on home-assistant.io, at the start of the footer */
  private _renderProductLink(hardware: HaHardware) {
    const [url, label] =
      hardware.deviceId === YELLOW_DEVICE_ID
        ? [
            YELLOW_PRODUCT_URL,
            localize(
              "views.ha_hardware.device_selection_view.learn_more_yellow"
            ),
          ]
        : hardware.id === "blue"
          ? [
              BLUE_PRODUCT_URL,
              localize(
                "views.ha_hardware.device_selection_view.learn_more_blue"
              ),
            ]
          : [
              GREEN_PRODUCT_URL,
              localize(
                "views.ha_hardware.device_selection_view.learn_more_green"
              ),
            ];
    return html`<span slot="footer-start"
      >${renderExternalLink(
        url,
        html`${label}<ha-svg-icon .path=${mdiOpenInNew}></ha-svg-icon>`,
        { className: "product-link" }
      )}</span
    >`;
  }

  /**
   * Official hardware ships with Home Assistant installed, so before going on
   * ask whether the user really wants to reinstall. Resolves true to go on.
   */
  confirmReinstall(): Promise<boolean> {
    this._answerReinstall(false);
    return new Promise((resolve) => {
      this._confirmReinstall = resolve;
    });
  }

  private _onReinstallConfirmed() {
    this._answerReinstall(true);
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
