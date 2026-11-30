import { LitElement, css, html } from "lit";
import { customElement, query, state } from "lit/decorators.js";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { localize } from "../localization/localize.js";
import { openExternalUrl } from "../utils/external-url.js";
import {
  getDiagnostics,
  diagnosticText,
  reportUrl,
  type Diagnostics,
} from "../utils/diagnostics.js";
import { dialogStyles } from "../utils/dialog-styles.js";
import "@home-assistant/webawesome/dist/components/button/button.js";
import "@home-assistant/webawesome/dist/components/dialog/dialog.js";

@customElement("diagnostics-actions")
export class DiagnosticsActions extends LitElement {
  static styles = [
    dialogStyles,
    css`
      /* It sits in text: after "Installation help · " under an error, and in
         the welcome footer. So it looks like a link in that text (as in
         link-styles.ts), in its font and on its baseline, not like a button
         of its own. The welcome footer gives it its own quieter color. */
      .launcher {
        padding: 0;
        border: 0;
        background: none;
        font: inherit;
        color: var(--diagnostics-link-color, var(--ha-primary-color));
        text-decoration: underline;
        cursor: pointer;
      }
      .launcher:focus-visible {
        outline: 2px solid var(--wa-color-focus);
        outline-offset: 2px;
        border-radius: 2px;
      }
      /* The dialog would take the look of the text the launcher sits in,
         which differs between the welcome footer and an error */
      wa-dialog {
        text-align: start;
        font-size: 1rem;
        color: var(--ha-text-color);
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        margin-top: 1rem;
      }
      textarea {
        box-sizing: border-box;
        width: 100%;
        height: 12rem;
        font: 0.8125rem var(--ha-font-family-code);
        color: var(--ha-text-color);
        background: var(--ha-background-color);
        border: 1px solid var(--ha-border-color);
        border-radius: var(--wa-form-control-border-radius);
        padding: 0.5rem;
      }
      p {
        line-height: 1.5;
      }
      .version {
        font-size: 0.875rem;
      }
    `,
  ];

  @state() private _open = false;
  @state() private _version = "";
  @state() private _data?: Diagnostics;
  @state() private _status = "";
  @query("textarea") private _textarea?: HTMLTextAreaElement;

  // Load only when opened: this button sits under every error message, and
  // showing an error should not start native calls of its own
  private async _show() {
    this._open = true;
    this._data = undefined;
    void getVersion()
      .then((version) => {
        this._version ||= version;
      })
      .catch(() => {});
    this._status = localize(
      "components.diagnostics_actions.loading_diagnostics"
    );
    try {
      this._data = await getDiagnostics();
      this._version = this._data.version;
      this._status = "";
    } catch {
      this._status = localize(
        "components.diagnostics_actions.diagnostics_could_not_be_loaded"
      );
    }
  }

  private async _copy() {
    if (!this._data) return;
    try {
      await navigator.clipboard.writeText(diagnosticText(this._data));
      this._status = localize(
        "components.diagnostics_actions.diagnostics_copied"
      );
    } catch {
      this._status = localize(
        "components.diagnostics_actions.could_not_copy_diagnostics"
      );
      this._textarea?.select();
    }
  }

  private async _openLogs() {
    try {
      await invoke("open_logs_folder");
      this._status = localize(
        "components.diagnostics_actions.logs_folder_opened"
      );
    } catch {
      this._status = localize(
        "components.diagnostics_actions.could_not_open_the_logs_folder"
      );
    }
  }

  private async _report() {
    if (this._data) await openExternalUrl(reportUrl(this._data).url);
  }

  private _onAfterHide() {
    this._open = false;
  }

  render() {
    const report = this._data ? reportUrl(this._data) : undefined;
    return html`
      <button class="launcher" type="button" @click=${this._show}>
        ${localize("components.diagnostics_actions.report_a_problem")}
      </button>
      <wa-dialog
        class="wide"
        label=${localize("components.diagnostics_actions.report_a_problem")}
        .open=${this._open}
        @wa-after-hide=${this._onAfterHide}
      >
        <p class="version">
          ${
            this._version
              ? localize("components.diagnostics_actions.installer_version", {
                  version: this._version,
                })
              : localize("common.app_title")
          }
        </p>
        <p>
          ${localize("components.diagnostics_actions.github_issues_are_public")}
        </p>
        ${
          this._data
            ? html`<textarea
                dir="ltr"
                aria-label=${localize(
                  "components.diagnostics_actions.diagnostics"
                )}
                readonly
                .value=${diagnosticText(this._data)}
              ></textarea>`
            : ""
        }
        ${
          report?.shortened
            ? html`<p>
                ${localize(
                  "components.diagnostics_actions.the_report_contains_a_shortened_log"
                )}
              </p>`
            : ""
        }
        <p role="status">${this._status}</p>
        <div class="actions">
          <wa-button
            pill
            variant="brand"
            ?disabled=${!report}
            @click=${this._report}
            >${localize(
              "components.diagnostics_actions.report_a_problem"
            )}</wa-button
          >
          <wa-button
            pill
            appearance="outlined"
            ?disabled=${!this._data}
            @click=${this._copy}
            >${localize(
              "components.diagnostics_actions.copy_diagnostics"
            )}</wa-button
          >
          <wa-button pill appearance="outlined" @click=${this._openLogs}
            >${localize(
              "components.diagnostics_actions.open_logs_folder"
            )}</wa-button
          >
        </div>
      </wa-dialog>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "diagnostics-actions": DiagnosticsActions;
  }
}
