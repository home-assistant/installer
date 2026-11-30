import { installerError } from "../../utils/installer-error.js";
import { localize } from "../../localization/localize.js";
import { customElement } from "lit/decorators.js";
import { wizardState } from "../../state/wizard-state.js";
import { proxmoxCreateVm, proxmoxGetVmStatus } from "../../api/commands.js";
import type {
  FlashProgress,
  FlashStage,
  ProxmoxSession,
  ProxmoxVmConfig,
  ProxmoxVmResult,
} from "../../api/types.js";
import { proxmoxVmConfig } from "../../state/vm-defaults.js";
import { throwIfCancelled } from "../../utils/polling.js";
import {
  SESSION_EXPIRED,
  forgetProxmoxSession,
  needsReconnect,
} from "./proxmox-session.js";
import {
  fixedOnConfigure,
  refusedBeforeCreating,
} from "./proxmox-validation.js";
import { VmProgressView } from "../vm-progress-view.js";

/** The stages `proxmoxCreateVm` reports, in order */
const BACKEND_STAGES = [
  "downloading",
  "extracting",
  "uploading",
  "creating_vm",
  "starting_vm",
] as const satisfies readonly FlashStage[];

type BackendStage = (typeof BACKEND_STAGES)[number];

function isBackendStage(stage: FlashStage): stage is BackendStage {
  return (BACKEND_STAGES as readonly FlashStage[]).includes(stage);
}

/** A missing session, answered like an expired one: by logging in again */
const NO_SESSION = {
  code: SESSION_EXPIRED,
  message: "",
  retryable: false,
  details: {},
};

/**
 * A VM that is still stopped when the install resumes on it. Waiting cannot
 * fix that, starting it in Proxmox can, and trying again then finds it.
 */
function vmNotRunning(vm_id: number) {
  return {
    code: "proxmox_action_required",
    message: localize("views.proxmox.proxmox_progress_view.vm_not_running", {
      vm_id,
    }),
    retryable: true,
    details: {},
  };
}

/**
 * Whether a failed VM status request cannot succeed by asking again.
 *
 * An expired session or a missing permission fails every poll the same way,
 * and waiting out the timeout would hide it behind "no IP address". Errors
 * without a structured code are still treated as "not ready yet".
 */
function needsUserAction(error: unknown): boolean {
  const { code, retryable } = installerError(error);
  if (code === "unknown") return false;
  return !retryable || code === "proxmox_action_required";
}

@customElement("proxmox-progress-view")
export class ProxmoxProgressView extends VmProgressView<BackendStage> {
  protected readonly _flow = "proxmox";

  protected readonly _stages = BACKEND_STAGES;

  /** Past these, the VM exists, and the install runs to the end */
  protected readonly _stoppableStages: readonly BackendStage[] = [
    "downloading",
    "extracting",
    "uploading",
  ];

  protected readonly _measurableStages: readonly BackendStage[] = [
    "downloading",
    "extracting",
    "uploading",
  ];

  protected _stoppedMessage(): string {
    return localize(
      "views.proxmox.proxmox_progress_view.stopped_nothing_created"
    );
  }

  protected _startFailure() {
    if (this._wizardState.selections.proxmoxSession) return undefined;

    return {
      error: NO_SESSION,
      message: localize(
        "views.proxmox.proxmox_progress_view.no_proxmox_session_available"
      ),
    };
  }

  protected async _install(signal: AbortSignal) {
    const selections = this._wizardState.selections;
    const session = selections.proxmoxSession;
    // `_startFailure` holds back an install without one; one that goes
    // missing anyway is answered the same way, by logging in again
    if (!session) throw NO_SESSION;
    const config = proxmoxVmConfig(selections);

    // Skipped when an earlier attempt already created the VM: running it
    // again after a late failure would try to create a second VM with the
    // same id, which Proxmox rejects.
    let result = selections.proxmoxVmResult;
    // One kept from an earlier attempt may never have started, like when the
    // session expired as Proxmox was asked to start it. Its address never
    // comes then, so a stopped VM ends the wait with what to do about it.
    const resumed = !!result;
    if (!result) {
      result = await this._createVm(session, config, signal);
      throwIfCancelled(signal);
      wizardState.setSelection("proxmoxVmResult", result);
    }

    const { node, vm_id } = result;
    const app = "Proxmox";
    await this._waitForHomeAssistant(
      {
        address: async () => {
          const { status, ip_address } = await proxmoxGetVmStatus(
            session,
            node,
            vm_id
          );
          if (resumed && status === "stopped") throw vmNotRunning(vm_id);
          return ip_address;
        },
        stopOn: needsUserAction,
        messages: {
          noAddress: localize("common.vm.no_ip_address", { app }),
          notResponding: (ipAddress) =>
            localize("common.vm.not_responding", {
              address: ipAddress,
              app,
            }),
          notUpdated: (address) =>
            localize("common.vm.update_timeout", { address }),
        },
      },
      signal
    );
  }

  /** Create and start the VM, reporting the backend's progress */
  private async _createVm(
    session: ProxmoxSession,
    config: ProxmoxVmConfig,
    signal: AbortSignal
  ): Promise<ProxmoxVmResult> {
    const result = await this._runBackendStep((attempt) =>
      proxmoxCreateVm(
        session,
        config,
        (progress: FlashProgress) => {
          // Progress keeps arriving from the backend after a cancel; a
          // detached view must stop reporting on it
          if (signal.aborted) return;

          if (!isBackendStage(progress.stage)) {
            // A stage the backend gained without this view learning it
            console.warn(
              `Ignoring unknown Proxmox install stage: ${progress.stage}`
            );
            return;
          }

          this._showProgress(progress.stage, progress);
        },
        attempt
      )
    );
    // A stop that came too late: the VM exists, so the install goes on
    this._stopping = false;
    return result;
  }

  /**
   * Show an error and tell the shell whether a retry is safe, or whether
   * only logging in again can get past it.
   */
  protected _fail(error: unknown, message?: string) {
    // The backend reports starting the VM only once it's made in full. Keep
    // it, so reconnecting or trying again waits for Home Assistant on it,
    // instead of calling it half made or making a second one with its ID.
    const startFailed = this._stage === "starting_vm";
    const selections = wizardState.getState().selections;
    if (startFailed && !selections.proxmoxVmResult) {
      const { vm_id, node } = proxmoxVmConfig(selections);
      wizardState.setSelection("proxmoxVmResult", { vm_id, node });
    }
    // Once the user started it in Proxmox, trying again finds its address
    if (startFailed && !needsReconnect(error)) {
      error = { ...installerError(error), retryable: true };
    }

    const made = !!wizardState.getState().selections.proxmoxVmResult;
    // Reconnecting resumes a VM made in full, or starts one not made yet. A
    // VM that failed while being made may exist half way, unknown to the
    // installer: a new install would find its VM ID taken, or leave it
    // behind under another one.
    const halfMade = !this._atStoppableStage && !made;
    const reconnect = needsReconnect(error) && !halfMade;
    if (needsReconnect(error) && halfMade) {
      message = localize(
        "views.proxmox.proxmox_progress_view.connection_lost_while_creating"
      );
    }
    if (reconnect) forgetProxmoxSession();
    // The install checks the settings again before it makes the VM, and the
    // server may have changed since, like a VM ID taken during the download.
    // Trying again works once that is undone in Proxmox, and so does another
    // choice on the configure step while there is no VM yet.
    const refusal = installerError(error);
    const changeChoice =
      !made &&
      (this._atStoppableStage || refusedBeforeCreating(refusal)) &&
      fixedOnConfigure(refusal);
    super._fail(error, message, { reconnect, changeChoice });
  }

  protected _stageTitle(stage: BackendStage): string {
    return stage === "uploading"
      ? localize("views.proxmox.proxmox_progress_view.uploading")
      : super._stageTitle(stage);
  }

  protected _stageDescription(stage: BackendStage): string {
    return stage === "uploading"
      ? localize(
          "views.proxmox.proxmox_progress_view.uploading_image_to_proxmox"
        )
      : super._stageDescription(stage);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "proxmox-progress-view": ProxmoxProgressView;
  }
}
