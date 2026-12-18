import { localize, localizeContent } from "../../localization/localize.js";
import { LitElement, html, css, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { renderExternalLink } from "../../utils/external-link.js";
import { linkStyles } from "../../utils/link-styles.js";
import { getPlatform } from "../../utils/platform.js";
import { RPIBOOT_RELEASES_URL, RPIBOOT_URL } from "../../utils/urls.js";
import type { HaHardwareId } from "../../state/ha-hardware.js";

/**
 * How to make the storage of a Nabu Casa device show up as a drive on this
 * computer, shown above the drive list.
 */
@customElement("ha-hardware-connect-instructions")
export class HaHardwareConnectInstructions extends LitElement {
  static styles = [
    linkStyles,
    css`
      :host {
        display: block;
        width: 100%;
        max-width: var(--ha-content-width);
        margin-bottom: 1.5rem;
      }

      .instructions {
        padding: 1rem 1.25rem;
        background-color: var(--ha-card-background);
        border: 1px solid var(--ha-border-color);
        border-radius: var(--ha-card-border-radius);
        font-size: 0.875rem;
        line-height: 1.5;
        color: var(--ha-text-color);
      }

      h3 {
        font-size: 1rem;
        font-weight: 500;
        margin: 0 0 0.5rem 0;
      }

      h4 {
        font-size: 0.875rem;
        font-weight: 500;
        margin: 0.75rem 0 0.25rem 0;
      }

      p {
        margin: 0;
      }

      ol {
        margin: 0;
        padding-inline-start: 1.25rem;
      }

      li + li {
        margin-top: 0.25rem;
      }

      :host([standalone]) .instructions {
        font-size: 1rem;
        line-height: 1.6;
        padding: 1.25rem 1.5rem;
      }

      :host([standalone]) li + li {
        margin-top: 0.75rem;
      }

      :host([standalone]) h3 {
        display: none;
      }

      code {
        font-family: var(--ha-font-family-code);
        font-size: 0.8125rem;
        overflow-wrap: anywhere;
      }
    `,
  ];

  @property({ attribute: false })
  hardware?: HaHardwareId;

  /** On a step of its own, under the step's heading: larger, without a title */
  @property({ type: Boolean, reflect: true })
  standalone = false;

  render(): TemplateResult | typeof nothing {
    switch (this.hardware) {
      case "green":
        return this._renderBox(
          localize("views.ha_hardware.connect_instructions.green_title"),
          html`<p>
            ${localize("views.ha_hardware.connect_instructions.green_insert")}
          </p>`
        );
      case "yellow-cm4":
        return this._renderBox(
          localize("views.ha_hardware.connect_instructions.yellow_cm4_title"),
          html`<p>
            ${localize(
              "views.ha_hardware.connect_instructions.yellow_cm4_insert"
            )}
          </p>`
        );
      // rpiboot shows the eMMC of either module the same way
      case "yellow-cm4-rpiboot":
      case "yellow-cm5":
        return this._renderBox(
          localize("views.ha_hardware.connect_instructions.yellow_cm5_title"),
          this._renderYellowRpiboot()
        );
      case "blue":
        return this._renderBox(
          localize("views.ha_hardware.connect_instructions.blue_title"),
          this._renderBlue()
        );
      // Listing every device makes a new one fail the build until it has steps
      case undefined:
        return nothing;
    }
  }

  private _renderBox(title: string, content: TemplateResult) {
    return html`
      <section class="instructions" aria-label=${title}>
        <h3>${title}</h3>
        ${content}
      </section>
    `;
  }

  private _renderYellowRpiboot() {
    const [rpiboot, drivePrompt] = this._rpibootPlatformSteps();
    return html`
      <ol>
        <li>
          ${localize(
            "views.ha_hardware.connect_instructions.yellow_cm5_open_case"
          )}
        </li>
        <li>
          ${localize("views.ha_hardware.connect_instructions.yellow_cm5_jp1")}
        </li>
        <li>
          ${localize("views.ha_hardware.connect_instructions.yellow_cm5_usb")}
        </li>
        <li>
          ${localize(
            "views.ha_hardware.connect_instructions.yellow_cm5_recovery"
          )}
        </li>
        <li>${rpiboot}</li>
        <li>
          ${localizeContent(
            "views.ha_hardware.connect_instructions.yellow_cm5_drive",
            { driveName: html`<code>RPi-MSD</code>` }
          )}
          ${drivePrompt}
        </li>
      </ol>
    `;
  }

  // How to run rpiboot, and what the OS asks when the drive shows up.
  private _rpibootPlatformSteps() {
    const rpiboot = renderExternalLink(RPIBOOT_URL, "rpiboot");
    const command = html`<code>sudo ./rpiboot -d mass-storage-gadget64</code>`;
    const shortcut = html`<code>rpiboot - Mass Storage Gadget</code>`;
    switch (getPlatform()) {
      case "macos":
        return [
          localizeContent(
            "views.ha_hardware.connect_instructions.yellow_cm5_rpiboot_macos",
            { rpiboot, command }
          ),
          localize(
            "views.ha_hardware.connect_instructions.yellow_cm5_drive_prompt_macos"
          ),
        ];
      case "windows":
        return [
          html`${localizeContent(
            "views.ha_hardware.connect_instructions.yellow_cm5_rpiboot_windows",
            {
              // Windows takes the installer from a release, not the source
              rpiboot: renderExternalLink(RPIBOOT_RELEASES_URL, "rpiboot"),
              shortcut,
            }
          )}
          ${localize(
            "views.ha_hardware.connect_instructions.yellow_cm5_rpiboot_windows_driver"
          )}`,
          localize(
            "views.ha_hardware.connect_instructions.yellow_cm5_drive_prompt_windows"
          ),
        ];
      default:
        return [
          localizeContent(
            "views.ha_hardware.connect_instructions.yellow_cm5_rpiboot_linux",
            { rpiboot, command }
          ),
          nothing,
        ];
    }
  }

  private _renderBlue() {
    return html`
      <h4>
        ${localize("views.ha_hardware.connect_instructions.blue_adapter_title")}
      </h4>
      <p>${localize("views.ha_hardware.connect_instructions.blue_adapter")}</p>
      <h4>
        ${localize(
          "views.ha_hardware.connect_instructions.blue_petitboot_title"
        )}
      </h4>
      <ol>
        <li>
          ${localize("views.ha_hardware.connect_instructions.blue_open_case")}
        </li>
        <li>
          ${localize("views.ha_hardware.connect_instructions.blue_boot_mode")}
        </li>
        <li>
          ${localize("views.ha_hardware.connect_instructions.blue_connect")}
          ${localize("views.ha_hardware.connect_instructions.blue_keyboard")}
        </li>
        <li>
          ${localizeContent("views.ha_hardware.connect_instructions.blue_ums", {
            command: html`<code>ums /dev/mmcblk0</code>`,
            driveName: html`<code>Linux File-Stor Gadget</code>`,
          })}
        </li>
      </ol>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "ha-hardware-connect-instructions": HaHardwareConnectInstructions;
  }
}
