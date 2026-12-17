import { localize } from "../localization/localize.js";
import { LitElement, html, css, nothing } from "lit";
import { customElement, query, state } from "lit/decorators.js";

// Import views
import "../views/welcome-view.js";
import "../views/connection-check-view.js";
import "../views/path-selection-view.js";
import "../views/other-options-view.js";
import { enabledImportStorageList } from "../views/proxmox/proxmox-success-view.js";

// Import components
import type { WizardShell } from "./wizard-shell.js";
import "./wizard-shell.js";
import {
  wizardStep,
  type InstallDetour,
  type InstallStep,
  type WizardStepDefinition,
  type WizardStepView,
} from "./wizard-steps.js";
import type { ConfirmDialog } from "./confirm-dialog.js";
import "./confirm-dialog.js";
import "./info-dialog.js";

// Import state
import {
  wizardState,
  type WizardFlow,
  type WizardSelections,
  type WizardState,
} from "../state/wizard-state.js";
import { WizardStateController } from "../state/wizard-state-controller.js";
import { decodeResumeState, type ResumeState } from "../state/resume-state.js";
import { writesInstaller } from "../state/ha-hardware.js";
import { installerUpdate } from "../state/installer-update.js";
import {
  closeApp,
  listBlockDevices,
  onCloseBlocked,
  quitAnyway,
  takeResumeState,
} from "../api/index.js";
import {
  clearDriveSelection,
  findDrive,
  readDriveSelection,
} from "../utils/drive-selection.js";
import { driveDescription } from "../utils/drive-volumes.js";
import { logFrontendError } from "../utils/diagnostics.js";
import { fireEvent, type HAIEvent } from "../utils/fire-event.js";
import { homeAssistantUrl } from "../utils/external-url.js";

export type ViewName =
  | "welcome"
  | "path-selection"
  | "other-options"
  | "connection-check"
  | "wizard";

@customElement("app-shell")
export class AppShell extends LitElement {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100vh;
      background-color: var(--ha-background-color);
      position: relative;
    }

    :host > * {
      flex: 1;
    }
  `;

  @state()
  private _currentView: ViewName = "welcome";

  private readonly _wizard = new WizardStateController(this);

  private get _wizardState(): WizardState {
    return this._wizard.state;
  }

  @state()
  private _showConfirmDialog = false;

  /** The install of the step on screen failed, or was stopped */
  @state()
  private _installError = false;

  @state()
  private _installRetryable = false;

  /** The failed install needs a new Proxmox login before it can go on */
  @state()
  private _installReconnect = false;

  /** Choosing differently, like another drive, can fix the failed install */
  @state()
  private _installChangeChoice = false;

  // What the running `beforeNext` of a step started from: the flow, or the
  // selections. Leaving the flow (or changing a choice) replaces it, so a run
  // left behind holds up nothing.
  @state()
  private _pendingNext?: unknown;

  // The selections the drive check before erasing started from. Back,
  // Cancel or another choice replaces them, so a check left behind holds up
  // nothing on the step shown next.
  @state()
  private _verifyingDrive?: WizardSelections;

  @state()
  private _showStopDialog = false;

  /** What the open "Stop the installation?" says a stop leaves behind */
  @state()
  private _stopMessage = "";

  /** Asks before leaving an install that can no longer stop */
  @state()
  private _showLeaveDialog = false;

  /** Whether the running install can still stop; until it says, it can */
  @state()
  private _installStoppable = true;

  /** Whether the running install can be left to finish on its own */
  @state()
  private _installLeavable = false;

  @state()
  private _showQuitDialog = false;

  /** Closing was held back while the installer updates itself */
  @state()
  private _showUpdateQuitDialog = false;

  private _stopUpdateListener?: () => void;

  @query("wizard-shell")
  private _wizardShell?: WizardShell;

  @query("confirm-dialog")
  private _confirmDialog?: ConfirmDialog;

  private _stopCloseListener?: Promise<() => void>;
  private _pendingFlow?: WizardFlow;
  /** Where the flow opens once the connection check passes, after a restart */
  private _pendingResume?: ResumeState;

  connectedCallback() {
    super.connectedCallback();
    void this._resumeAfterRestart();
    // A failed install ends the wait the update dialog tells about
    this._stopUpdateListener = installerUpdate.subscribe(() => {
      if (!installerUpdate.applying) this._showUpdateQuitDialog = false;
    });
    // The backend holds back closing the app while an installation runs, or
    // while the installer updates itself
    this._stopCloseListener = onCloseBlocked((reason) => {
      // Closing now would break the installer, so it only says why it stays
      if (reason === "update") {
        this._showUpdateQuitDialog = true;
        return;
      }
      // One question at a time: quitting is the bigger one
      this._showStopDialog = false;
      this._showLeaveDialog = false;
      this._showQuitDialog = true;
    }).catch((error: unknown) => {
      logFrontendError(error);
      return () => {};
    });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    void this._stopCloseListener?.then((stop) => stop());
    this._stopUpdateListener?.();
  }

  render() {
    const selections = this._wizardState.selections;
    const address = homeAssistantUrl(selections.ipAddress);
    // Leaving skips the success view, which reminds of the Import this flow
    // enabled
    const importStorages = enabledImportStorageList(selections);

    return html`
      ${this._renderView()}
      <confirm-dialog
        ?open=${this._showConfirmDialog}
        .driveName=${selections.driveName || ""}
        .drivePath=${selections.drive || ""}
        .driveModel=${driveDescription(
          selections.driveName,
          selections.driveVendor,
          selections.driveModel,
          selections.driveVolumes
        )}
        .driveVolumes=${selections.driveVolumes ?? []}
        .driveSize=${selections.driveSize}
        .installer=${writesInstaller(selections.deviceConfig?.board)}
        @dialog-primary=${this._onDialogConfirm}
        @dialog-secondary=${this._onDialogCancel}
      ></confirm-dialog>
      <info-dialog
        class="stop-dialog"
        ?open=${this._showStopDialog}
        .heading=${localize("components.app_shell.stop_installation_title")}
        .message=${this._stopMessage}
        .primaryLabel=${localize("components.app_shell.stop_installation")}
        .secondaryLabel=${localize("components.app_shell.keep_installing")}
        primary-variant="danger"
        @dialog-primary=${this._onStopInstallation}
        @dialog-secondary=${this._onKeepInstalling}
      ></info-dialog>
      <info-dialog
        class="leave-dialog"
        ?open=${this._showLeaveDialog}
        .heading=${localize("components.app_shell.leave_installation_title")}
        .message=${
          importStorages
            ? localize(
                "components.app_shell.leave_installation_import_message",
                {
                  address,
                  storages: importStorages,
                }
              )
            : localize("components.app_shell.leave_installation_message", {
                address,
              })
        }
        .primaryLabel=${localize("components.app_shell.leave_installation")}
        .secondaryLabel=${localize("components.app_shell.keep_waiting")}
        @dialog-primary=${this._onLeaveInstallation}
        @dialog-secondary=${this._onKeepWaiting}
      ></info-dialog>
      <info-dialog
        class="quit-dialog"
        ?open=${this._showQuitDialog}
        .heading=${localize("components.app_shell.quit_while_installing_title")}
        .message=${localize(
          "components.app_shell.quit_while_installing_message"
        )}
        .primaryLabel=${localize("components.app_shell.quit_anyway")}
        .secondaryLabel=${localize("components.app_shell.keep_installing")}
        primary-variant="danger"
        @dialog-primary=${this._onQuitAnyway}
        @dialog-secondary=${this._onKeepInstallingOnQuit}
      ></info-dialog>
      <info-dialog
        class="update-quit-dialog"
        ?open=${this._showUpdateQuitDialog}
        .heading=${localize("components.app_shell.quit_while_updating_title")}
        .message=${localize("components.app_shell.quit_while_updating_message")}
        .primaryLabel=${localize("components.app_shell.keep_updating")}
        @dialog-primary=${this._onKeepUpdating}
        @dialog-secondary=${this._onKeepUpdating}
      ></info-dialog>
    `;
  }

  private _renderView() {
    switch (this._currentView) {
      case "connection-check":
        return html`<connection-check-view
          role="main"
          @connection-ready=${this._onConnectionReady}
          @connection-back=${this._onConnectionBack}
        ></connection-check-view>`;
      case "welcome":
        return html`<welcome-view
          @navigate=${this._onNavigate}
        ></welcome-view>`;
      case "path-selection":
        return html`<path-selection-view
          role="main"
          @navigate=${this._onNavigate}
          @select-path=${this._onSelectPath}
        ></path-selection-view>`;
      case "other-options":
        return html`<other-options-view
          role="main"
          @navigate=${this._onNavigate}
        ></other-options-view>`;
      case "wizard":
        return this._renderWizard();
      default:
        return html`<welcome-view
          @navigate=${this._onNavigate}
        ></welcome-view>`;
    }
  }

  private _renderWizard() {
    const step = this._step;
    const install = step?.install;
    const nextDisabled = !this._isReady(step);
    const nextLabel = this._getNextLabel(step);
    // What Next waits for. It says so and keeps the focus: disabled, it
    // would drop the focus to the page
    const busy = this._isBusy(step)
      ? step?.beforeNext?.label?.()
      : this._isVerifyingDrive
        ? localize("components.app_shell.checking_drive")
        : undefined;

    // A running install keeps only Cancel, while it can stop or be left.
    // Once a VM runs, waiting for Home Assistant can take an hour, and
    // leaving no longer leaves anything half done.
    const running = this._installRunning;
    const hideFooter =
      running && !this._installStoppable && !this._installLeavable;

    // Back from an install only once it failed or was stopped, where a choice
    // can still change, or after a failure another choice fixes. The flow
    // ends on its last step.
    const last = wizardState.isLastStep;
    const hideBack =
      last ||
      !!step?.noBack ||
      (!!install &&
        (running || !(install.backAfterError || this._installChangeChoice)));

    const hideNext =
      running ||
      !!step?.pickToContinue ||
      (!!install && this._installError && this._installStuck(install));

    return html`
      <wizard-shell
        .flowTitle=${this._flowTitle(this._wizardState.currentFlow)}
        .nextDisabled=${nextDisabled}
        .nextBusy=${!!busy}
        .nextLabel=${busy ?? nextLabel}
        .hideFooter=${hideFooter}
        .hideBack=${hideBack}
        .hideNext=${hideNext}
        .cancelLabel=${
          last
            ? localize("components.app_shell.start_over")
            : localize("common.cancel")
        }
        @wizard-cancel=${this._onWizardCancel}
        @wizard-back=${this._onWizardBack}
        @wizard-exit=${this._exitFlow}
        @wizard-next=${this._onWizardNext}
        @install-stoppable=${this._onInstallStoppable}
        @install-leavable=${this._onInstallLeavable}
        @install-complete=${this._onInstallComplete}
        @install-error=${this._onInstallError}
      >
        ${step?.render() ?? nothing}
      </wizard-shell>
    `;
  }

  private _flowTitle(flow: WizardFlow | null): string {
    if (!flow) return "";
    const titles: Record<WizardFlow, string> = {
      sbc: localize("common.raspberry_pi_other_boards"),
      minipc: localize("common.generic_mini_pc"),
      "ha-hardware": localize("common.home_assistant_hardware"),
      proxmox: localize("common.proxmox_server"),
      vm: localize("common.virtual_machine"),
    };
    return titles[flow];
  }

  private _getNextLabel(step: WizardStepDefinition | undefined): string {
    if (step?.install && this._installError) {
      return (
        this._installDetour(step.install)?.label ?? localize("common.try_again")
      );
    }
    if (wizardState.isLastStep) {
      return localize("components.app_shell.close");
    }
    return (
      step?.nextLabel?.(this._wizardState.selections) ?? localize("common.next")
    );
  }

  private _isReady(step: WizardStepDefinition | undefined): boolean {
    return step?.ready?.(wizardState.getState().selections) ?? true;
  }

  /** What a `beforeNext` run of `step` started now would be held by. */
  private _pendingToken(step: WizardStepDefinition): unknown {
    return step.beforeNext?.until === "flow"
      ? wizardState.flowGeneration
      : wizardState.getState().selections;
  }

  private _isBusy(step: WizardStepDefinition | undefined): boolean {
    return (
      !!step?.beforeNext &&
      this._pendingNext !== undefined &&
      this._pendingNext === this._pendingToken(step)
    );
  }

  /** Whether the drive check of the step on screen is running */
  private get _isVerifyingDrive(): boolean {
    return (
      this._verifyingDrive !== undefined &&
      this._verifyingDrive === wizardState.getState().selections
    );
  }

  /** The definition of the step on screen. */
  private get _step(): WizardStepDefinition | undefined {
    return wizardStep(
      this._wizardState.currentFlow,
      wizardState.currentStep?.id,
      this._wizardState.selections
    );
  }

  /** The view of the current step, the wizard shell's only child. */
  private get _stepView(): WizardStepView | null {
    return (this._wizardShell?.firstElementChild ??
      null) as WizardStepView | null;
  }

  private _onNavigate(e: HAIEvent<"navigate">) {
    this._currentView = e.detail.view;
  }

  /**
   * After a restart as administrator, open the flow where it was, past the
   * connection check, instead of on the welcome screen.
   */
  private async _resumeAfterRestart() {
    // Failing to ask only means starting on the welcome screen
    const text = await takeResumeState().catch(() => null);
    const resume = text ? decodeResumeState(text) : null;
    // The user may have moved on while the answer came
    if (!resume || this._currentView !== "welcome") return;
    this._resetErrorState();
    this._pendingFlow = resume.flow;
    this._pendingResume = resume;
    this._currentView = "connection-check";
  }

  private _onSelectPath(e: HAIEvent<"select-path">) {
    this._resetErrorState();
    this._pendingFlow = e.detail.path;
    this._pendingResume = undefined;
    this._currentView = "connection-check";
  }

  private _onConnectionReady() {
    if (this._currentView !== "connection-check" || !this._pendingFlow) return;
    const resume = this._pendingResume;
    if (resume) {
      wizardState.resumeFlow(resume.flow, resume.selections, resume.step);
    } else {
      wizardState.startFlow(this._pendingFlow);
    }
    this._pendingFlow = undefined;
    this._pendingResume = undefined;
    this._currentView = "wizard";
  }

  private _onConnectionBack() {
    this._pendingFlow = undefined;
    this._pendingResume = undefined;
    this._currentView = "path-selection";
  }

  private _onWizardCancel() {
    // Once the flow is done, the same button starts over
    if (wizardState.isLastStep) {
      this._startOver();
      return;
    }

    // A running install is stopped or left first, never just dropped
    if (this._installRunning) {
      if (this._installStoppable) {
        this._stopMessage =
          this._step?.install?.stopMessage(this._wizardState.selections) ?? "";
        this._showStopDialog = true;
      } else if (this._installLeavable) {
        this._showLeaveDialog = true;
      }
      // Otherwise Cancel showed, but the install moved on past where it can
      // stop, like to creating the VM
      return;
    }

    this._exitFlow();
  }

  /**
   * Back from a failed or stopped install leaves its error behind. Install
   * on the confirmation then checks the drive and asks before erasing it
   * again.
   */
  private _onWizardBack() {
    this._resetErrorState();
  }

  /**
   * Back on the first step, Cancel and leaving a running VM return to where
   * the flow was picked. The welcome screen has nothing new by then.
   */
  private _exitFlow() {
    this._resetErrorState();
    wizardState.reset();
    this._currentView = "path-selection";
  }

  private _startOver() {
    this._resetErrorState();
    wizardState.reset();
    this._currentView = "welcome";
  }

  private _close() {
    closeApp().catch(logFrontendError);
  }

  /** Stale flags would show "Try again", or no Cancel, over the next install. */
  private _resetErrorState() {
    this._installStoppable = true;
    this._installLeavable = false;
    this._installError = false;
    this._installRetryable = false;
    this._installReconnect = false;
    this._installChangeChoice = false;
  }

  /** Whether the step on screen runs an install that has not failed. */
  private get _installRunning(): boolean {
    return !!this._step?.install && !this._installError;
  }

  /**
   * Where Next leads from the failed `install` instead of trying it again:
   * to log in again, or to the choice that failed it, like the drive. A
   * failure no choice fixes, like an unexpected response, leads nowhere.
   */
  private _installDetour(install: InstallStep): InstallDetour | undefined {
    if (this._installReconnect) return install.reconnect?.();
    if (this._installRetryable || !this._installChangeChoice) return undefined;
    return install.changeChoice?.(this._wizardState.selections);
  }

  /** Whether the failed install can neither be tried again nor resumed. */
  private _installStuck(install: InstallStep): boolean {
    return !this._installRetryable && !this._installDetour(install);
  }

  private async _onWizardNext() {
    const step = this._step;

    if (step?.install && this._installError) {
      const detour = this._installDetour(step.install);
      if (detour) {
        // Log in again and carry on, or change the choice that failed. Next
        // turns into the Next of that step in the same place, which must not
        // take the rest of this double-click: it would go on with the choice
        // the user came back to change.
        const label = this._getNextLabel(step);
        this._resetErrorState();
        this._goToStep(detour.step);
        if (this._getNextLabel(this._step) !== label) {
          this._holdNextRepeatClicks();
        }
      } else if (this._installRetryable) {
        this._installError = false;
        this._stepView?.retry?.();
      }
      // Otherwise Next is hidden: there is nothing to try again
      return;
    }

    // Next takes no clicks while it isn't ready, and a step that goes on when
    // a card is picked has none, but the step must never proceed meanwhile
    if (!this._isReady(step)) return;
    if (step?.beforeNext) {
      // The same goes for while Next is busy, whatever triggered the event
      const view = this._stepView;
      if (!view || this._isBusy(step)) return;
      const token = this._pendingToken(step);
      this._pendingNext = token;
      try {
        // Stay on the step when it fails: the view shows why
        if (!(await step.beforeNext.run(view))) return;
      } finally {
        if (this._pendingNext === token) {
          this._pendingNext = undefined;
        }
      }
    }

    // Check the drive is still there, then ask before erasing it
    if (step?.erasesDrive?.(this._wizardState.selections)) {
      // Next is busy with this already, whatever else sent the event
      if (this._isVerifyingDrive) return;
      if (!(await this._verifySelectedDrive())) {
        return;
      }
      this._showConfirmDialog = true;
      return;
    }

    const skipTo = step?.skipTo?.(wizardState.getState().selections);
    const skipIndex = skipTo
      ? this._wizardState.steps.findIndex(({ id }) => id === skipTo)
      : -1;

    if (wizardState.isLastStep) {
      this._close();
      return;
    }

    // What Next does now, before it goes on: ordinary Next-to-Next steps
    // keep this label and a fast click must still advance every time, same
    // as Back. Only a transition that changes it (Skip turning into Close,
    // Next turning into Install, say) puts something else in the same
    // place, where the rest of the same double-click was meant for what it
    // was.
    const label = this._getNextLabel(step);
    if (skipIndex >= 0) {
      wizardState.goToStep(skipIndex);
    } else {
      wizardState.nextStep();
    }
    if (this._getNextLabel(this._step) !== label) {
      this._holdNextRepeatClicks();
    }
  }

  /** Next takes no further clicks of the same double-click for a moment, so
   *  it can't press whatever Next turned into in the same place */
  private _holdNextRepeatClicks() {
    if (this._stepView) fireEvent(this._stepView, "wizard-hold-next-repeat");
  }

  /**
   * Confirm the selected path still belongs to the same device; the OS can
   * hand it to another one. On failure, clear the selection and go back to
   * the drive step, which re-scans and explains why it was cleared.
   *
   * Resolves false without acting if the user navigated, cancelled or changed
   * the selection while the scan ran: the result no longer applies.
   */
  private async _verifySelectedDrive(): Promise<boolean> {
    const started = wizardState.getState();
    const selection = readDriveSelection(started.selections);
    let found = false;

    if (selection) {
      this._verifyingDrive = started.selections;
      try {
        found = !!findDrive(
          await listBlockDevices(),
          selection,
          started.selections.deviceConfig
        );
      } catch {
        // The scan failed, so the device cannot be confirmed. Treat that the
        // same as a device that is gone.
      } finally {
        if (this._verifyingDrive === started.selections) {
          this._verifyingDrive = undefined;
        }
      }
    }

    // Every navigation, cancel or selection change replaces these.
    const current = wizardState.getState();
    if (
      current.selections !== started.selections ||
      current.currentStepIndex !== started.currentStepIndex
    ) {
      return false;
    }

    if (!found) {
      // Have the user pick again, rather than let Next carry it back here
      clearDriveSelection();
      wizardState.setSelection("driveSelectionLost", true);
      this._goToStep("drive");
    }
    return found;
  }

  private _goToStep(id: string) {
    const index = this._wizardState.steps.findIndex((step) => step.id === id);
    if (index >= 0) {
      wizardState.goToStep(index);
    }
  }

  private _onKeepInstallingOnQuit() {
    this._showQuitDialog = false;
  }

  private _onKeepUpdating() {
    this._showUpdateQuitDialog = false;
  }

  private _onQuitAnyway() {
    this._showQuitDialog = false;
    void quitAnyway();
  }

  private _onDialogCancel() {
    this._showConfirmDialog = false;
  }

  private async _onDialogConfirm() {
    if (!this._showConfirmDialog) return;
    const confirmed = this._wizardState;
    const dialog = this._confirmDialog;
    if (!dialog) return;
    const closed = new Promise<void>((resolve) => {
      const onHide = (event: Event) => {
        if (
          event.composedPath()[0] !==
          dialog.shadowRoot?.querySelector("wa-dialog")
        )
          return;
        dialog.removeEventListener("wa-after-hide", onHide);
        resolve();
      };
      dialog.addEventListener("wa-after-hide", onHide);
    });
    this._showConfirmDialog = false;
    // The rest of the document is inert until the modal finishes closing.
    await closed;
    if (
      !this.isConnected ||
      this._wizardState.selections !== confirmed.selections ||
      this._wizardState.currentFlow !== confirmed.currentFlow ||
      this._wizardState.currentStepIndex !== confirmed.currentStepIndex
    )
      return;
    // The dialog can sit open for any length of time and the next step starts
    // writing immediately, so check the device one last time.
    if (!(await this._verifySelectedDrive())) {
      return;
    }
    // Proceed to flash step
    wizardState.nextStep();
  }

  private _onKeepInstalling() {
    this._showStopDialog = false;
  }

  private _onLeaveInstallation() {
    // Leaving detaches the progress view, which stops its waiting; the VM
    // and Home Assistant carry on
    this._showLeaveDialog = false;
    this._exitFlow();
  }

  private _onKeepWaiting() {
    this._showLeaveDialog = false;
  }

  private _onStopInstallation() {
    this._showStopDialog = false;
    // The install may have ended while the dialog was open. It does nothing
    // once it moved past where it can stop.
    if (this._installRunning) this._stepView?.stop?.();
  }

  private _onInstallStoppable(event: HAIEvent<"install-stoppable">) {
    this._installStoppable = event.detail.stoppable;
    // The install moved past where it can stop: there is nothing to ask
    if (!this._installStoppable && this._installRunning) {
      this._showStopDialog = false;
    }
  }

  private _onInstallLeavable(event: HAIEvent<"install-leavable">) {
    this._installLeavable = event.detail.leavable;
    if (!this._installLeavable) this._showLeaveDialog = false;
  }

  private _onInstallComplete() {
    // The install ended, so there is nothing left to stop, leave or quit,
    // whether or not the view said so first
    this._showStopDialog = false;
    this._showLeaveDialog = false;
    this._showQuitDialog = false;
    // The password is on the drive now; the success step needs only the name
    const wifi = this._wizardState.selections.wifi;
    if (wifi)
      wizardState.setSelection("wifi", { ssid: wifi.ssid, password: "" });
    wizardState.nextStep();
  }

  private _onInstallError(event: HAIEvent<"install-error">) {
    // The install ended, so there is nothing left to stop, leave or quit,
    // whether or not the view said so first
    this._showStopDialog = false;
    this._showLeaveDialog = false;
    this._showQuitDialog = false;
    this._installRetryable = event.detail?.retryable === true;
    this._installReconnect = event.detail?.reconnect === true;
    this._installChangeChoice = event.detail?.changeChoice === true;
    this._installError = true;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "app-shell": AppShell;
  }

  interface HAIEvents {
    navigate: { view: ViewName };
  }
}
