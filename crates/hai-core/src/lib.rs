//! hai-core - Core library for Home Assistant Installer
//!
//! This library provides the shared business logic for the Home Assistant
//! Installer, including device enumeration, image downloading, disk writing,
//! and VM provisioning for Proxmox and UTM.
//!
//! The library is designed to be frontend-agnostic, supporting both the
//! Tauri desktop application and potential TUI implementations.

// The backend traits use `async fn`. They are only ever used through the
// concrete `Backend`/`BackendMock` types (static dispatch, never `dyn`), so the
// returned futures' `Send`-ness is inferred at each call site. The missing
// `Send` bound the lint warns about therefore cannot bite us.
#![allow(async_fn_in_trait)]

mod discovery;
pub mod disk;
pub mod download;
pub mod error;
pub mod haos_config;
pub mod hardware_installer;
pub mod host;
pub mod keep_awake;
pub mod manifest;
pub mod message;
pub mod types;

#[cfg(feature = "live-usb")]
pub mod live_usb;

#[cfg(feature = "mock")]
pub mod mock;

#[cfg(feature = "proxmox")]
pub mod proxmox;

#[cfg(feature = "utm")]
pub mod utm;

pub use error::{BusyReason, Error, Result};
pub use message::Message;
#[cfg(feature = "mock")]
pub use mock::BackendMock;
pub use types::*;

// For the `message!` macro, so its users don't need serde_json themselves
#[doc(hidden)]
pub use serde_json;

/// The app's bundle identifier, as in `tauri.conf.json`. Tauri files logs and
/// app data under it, and so does the download cache.
pub const APP_IDENTIFIER: &str = "io.home-assistant.installer";

use std::path::{Path, PathBuf};

// ===========================================================================
// Backend traits
// ===========================================================================
//
// One trait per backend concern. They describe the surface the application
// uses from hai-core, so that a frontend can be wired to `BackendMock` instead
// of `Backend` without touching the domain modules.

/// Release metadata and image download.
pub trait ReleaseSource {
    /// Check that the Home Assistant version service can be reached.
    async fn check_connection(&self) -> Result<()>;

    /// Fetch the device manifest (list of supported boards).
    async fn get_device_manifest(&self) -> Result<DeviceManifest>;

    /// Fetch the full images of the release stable.json currently lists for `board`.
    async fn get_latest_haos_release_for_board(&self, board: &str) -> Result<HaosRelease>;

    /// Download an image to `dest_path`, verifying its trusted compressed-asset digest.
    async fn download_image<P: ProgressCallback>(
        &self,
        image: &HaosImage,
        dest_path: &Path,
        progress_callback: &P,
    ) -> Result<()>;

    /// Extract a `.xz` archive to `dest_path`, reporting progress.
    async fn extract_xz<P: ProgressCallback>(
        &self,
        archive_path: &Path,
        dest_path: &Path,
        progress_callback: &P,
    ) -> Result<()>;

    /// Folder for everything the installer downloads. hai-desktop empties it at
    /// startup and on exit, so nothing in it outlives a session.
    fn cache_dir(&self) -> Result<PathBuf>;
}

/// Block-device enumeration and raw image writing.
///
/// On Linux, enumeration excludes read-only disks and disks backing system
/// mounts, active swap, or active storage. The writer repeats these checks before
/// unmounting and opening the device. Callers must choose an eligible target
/// and capture its identity; real writers re-check that identity, including a
/// known hardware serial, before writing.
pub trait DeviceBackend {
    /// Check process privileges before listing drives, without opening one.
    /// Defaults to success for backends that authorize access during `write_image`.
    fn check_write_privileges(&self) -> Result<()> {
        Ok(())
    }

    /// List block devices, subject to platform-specific filtering.
    async fn list_devices(&self) -> Result<Vec<BlockDevice>>;

    /// `list_devices`, with the serials of the attached drives it leaves
    /// out, such as read-only ones: a drive that moved can't be told from one
    /// of these. Both come from one scan, so a drive can't change state in
    /// between. Defaults to none left out, for backends that list every drive.
    async fn scan_drives(&self) -> Result<(Vec<BlockDevice>, Vec<String>)> {
        Ok((self.list_devices().await?, Vec::new()))
    }

    /// Write an image to the device with this id, reporting progress, and
    /// eject it. Whether it was ejected; if not, the user has to.
    ///
    /// Re-checks the expected identity. Platform safety checks do not replace
    /// caller validation of removability.
    async fn write_image<P: ProgressCallback>(
        &self,
        image: &disk::Image,
        device_id: &str,
        expected: &ExpectedDevice,
        verify: bool,
        progress_callback: &P,
    ) -> Result<bool>;
}

/// Proxmox VE provisioning.
pub trait ProxmoxBackend {
    /// Inspect the certificate without sending credentials. A returned fingerprint
    /// requires explicit user confirmation; None indicates ordinary platform trust.
    /// Backends without certificate inspection fail closed before authentication.
    async fn certificate_fingerprint(&self, _server_url: &str) -> Result<Option<String>> {
        Err(Error::ProxmoxApi(
            "Certificate inspection is not supported by this backend".to_string(),
        ))
    }

    /// Authenticate and verify the server meets the minimum version.
    async fn authenticate(&self, credentials: &ProxmoxCredentials) -> Result<ProxmoxSession>;

    /// List cluster nodes.
    async fn list_nodes(&self, session: &ProxmoxSession) -> Result<Vec<ProxmoxNode>>;

    /// List the node's bridges, including eligible SDN VNets.
    async fn list_bridges(
        &self,
        session: &ProxmoxSession,
        node: &str,
    ) -> Result<Vec<ProxmoxBridge>>;

    /// List storage available on a node, including its enabled content types.
    async fn list_storage(
        &self,
        session: &ProxmoxSession,
        node: &str,
    ) -> Result<Vec<ProxmoxStorage>>;

    /// Enable import on an active directory storage after explicit user consent.
    /// Returns true if changed, false if already enabled. Requires configuration
    /// read access and Datastore.Allocate on /storage to change it. The setting
    /// is cluster-wide and remains enabled; installation never calls this helper.
    async fn enable_storage_import(
        &self,
        _session: &ProxmoxSession,
        _node: &str,
        _storage: &str,
    ) -> Result<bool> {
        Err(Error::ProxmoxApi(
            "This backend does not support enabling storage import".to_string(),
        ))
    }

    /// Get the next free VM id.
    async fn get_next_vm_id(&self, session: &ProxmoxSession) -> Result<u32>;

    /// Get a VM's run status and, while it runs, its IP address.
    /// Backends without status queries report an error, so the install
    /// never treats a VM it cannot see as ready.
    async fn vm_status(
        &self,
        _session: &ProxmoxSession,
        _node: &str,
        _vm_id: u32,
    ) -> Result<VmStatusInfo> {
        Err(Error::ProxmoxApi(
            "VM status is not supported by this backend".to_string(),
        ))
    }

    /// Run the checks `create_vm` starts with, without changing anything.
    /// Backends without them leave every check to `create_vm`.
    async fn check_vm_config(
        &self,
        _session: &ProxmoxSession,
        _config: &ProxmoxVmConfig,
    ) -> Result<()> {
        Ok(())
    }

    /// Create and start a Home Assistant VM.
    async fn create_vm<P: ProgressCallback>(
        &self,
        session: &ProxmoxSession,
        config: &ProxmoxVmConfig,
        progress_callback: &P,
    ) -> Result<ProxmoxVmResult>;
}

/// UTM provisioning (macOS).
pub trait UtmBackend {
    /// Check whether UTM is installed and report its status.
    async fn check_utm_status(&self) -> Result<UtmStatus>;

    /// Whether macOS lets the installer control UTM. Asking for the first
    /// time shows the Automation prompt, and opens UTM.
    fn check_automation(&self) -> Result<()>;

    /// Refuse a VM name UTM already has, with [`Error::UtmVmNameTaken`].
    /// UTM would only refuse it once the image is downloaded and copied.
    fn check_vm_name(&self, name: &str) -> Result<()>;

    /// Create a Home Assistant VM in UTM, reporting progress.
    async fn create_vm<P: ProgressCallback>(
        &self,
        config: &UtmVmConfig,
        progress_callback: &P,
    ) -> Result<UtmVmResult>;

    /// Start a UTM VM.
    fn start_vm(&self, vm_id: &str) -> Result<()>;

    /// Get the status of a UTM VM.
    fn vm_status(&self, vm_id: &str) -> Result<VmStatusInfo>;
}

/// Host system queries and Home Assistant reachability checks.
pub trait HostBackend {
    /// Host CPU/memory info for VM sizing limits.
    fn system_info(&self) -> Result<SystemInfo>;

    /// Whether the Home Assistant webserver is reachable at `ip`.
    async fn check_ha_ready(&self, ip: &str) -> bool;

    /// Whether Home Assistant has finished starting up at `ip`.
    async fn check_ha_updated(&self, ip: &str) -> bool;

    /// What Supervisor reports while it installs Core at `ip`, or `None`
    /// without a full answer from a landing page there.
    async fn ha_setup_status(&self, ip: &str) -> Option<HaSetupStatus>;

    /// Whether Home Assistant at `ip` is onboarded, or `None` without an
    /// answer that tells.
    async fn ha_onboarded(&self, ip: &str) -> Option<bool>;

    /// The Home Assistants that announce themselves on the local network,
    /// as far as they answer within a few seconds.
    async fn find_home_assistants(&self) -> Result<Vec<HaAnnouncement>>;
}

/// hai-core's production backend.
///
/// Implements the backend traits by delegating to the domain modules. Each
/// `impl` lives in the module it forwards to: `ReleaseSource` in [`download`],
/// `DeviceBackend` in [`disk`], `ProxmoxBackend` in [`proxmox`], `UtmBackend`
/// in [`utm`] and `HostBackend` in [`host`].
#[derive(Debug, Clone, Copy, Default)]
pub struct Backend;

/// Trait for receiving progress updates during long-running operations.
///
/// This trait abstracts the progress reporting mechanism, allowing hai-core
/// to work with different frontends (Tauri desktop, TUI, etc.) without
/// coupling to any specific implementation.
///
/// # Example
///
/// ```ignore
/// use hai_core::{FlashProgress, ProgressCallback};
///
/// struct MyProgressHandler;
///
/// impl ProgressCallback for MyProgressHandler {
///     fn on_progress(&self, progress: FlashProgress) {
///         println!("Progress: {}%", progress.progress);
///     }
/// }
/// ```
pub trait ProgressCallback: Send + Sync {
    /// Called when progress is updated during an operation.
    ///
    /// Implementations should handle this method being called frequently
    /// during long-running operations like downloads and disk writes.
    fn on_progress(&self, progress: FlashProgress);

    /// Whether the user asked to stop. Long operations check this between
    /// steps and at every progress update, then stop with `Error::Cancelled`.
    fn is_cancelled(&self) -> bool {
        false
    }
}

/// A no-op progress callback for use when progress reporting is not needed.
#[derive(Debug, Clone, Copy, Default)]
pub struct NoOpProgress;

impl ProgressCallback for NoOpProgress {
    fn on_progress(&self, _progress: FlashProgress) {
        // Intentionally empty - used when progress is not needed
    }
}
