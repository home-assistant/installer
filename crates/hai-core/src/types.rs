//! Type definitions for hai-core
//!
//! This module contains all the shared types used across the Home Assistant
//! Installer, including block device representations, flash progress,
//! and configuration types.

use serde::{Deserialize, Serialize};

#[cfg(test)]
mod bindings;

/// Represents a block device (SD card, USB drive, etc.)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct BlockDevice {
    /// Unique identifier (e.g., "/dev/sda" on Linux, "disk2" on macOS)
    pub id: String,
    /// Human-readable name
    pub name: String,
    /// Size in bytes
    pub size: u64,
    /// Device type
    pub device_type: DeviceType,
    /// Whether this is a removable device
    pub removable: bool,
    /// Model name if available
    pub model: Option<String>,
    /// Vendor name if available
    pub vendor: Option<String>,
    /// Hardware serial, when reported by the device (not a filesystem UUID).
    pub serial: Option<String>,
    /// Names of the drive's mounted volumes, as the file manager shows them
    /// (e.g. "T7 Shield"). Only to help the user recognize the drive: they
    /// change when it is reformatted, so they are not part of its identity.
    pub volumes: Vec<String>,
}

/// A drive as the drive step lists it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ListedDrive {
    #[serde(flatten)]
    pub device: BlockDevice,
    /// No other attached drive reports this drive's serial, counting those
    /// the list leaves out, such as read-only, offline or system disks, and
    /// none could be its twin with a serial not read yet. Only then may a
    /// write follow the drive to another path.
    pub serial_unique: bool,
}

/// An attached drive that the drive list leaves out, such as a read-only,
/// offline or system disk. It still counts when deciding whether a serial is
/// unique: a drive that moved can't be told from its twin.
#[derive(Debug, Clone, PartialEq)]
pub enum HiddenDrive {
    /// It reports this hardware serial.
    Serial(String),
    /// Its serial can't be read, maybe only for now, as with a drive just
    /// plugged in: it may be the twin of any drive of the same size, model
    /// and vendor.
    NoSerial {
        /// None when the system doesn't say, or says 0: any size then.
        size: Option<u64>,
        model: Option<String>,
        vendor: Option<String>,
    },
    /// It couldn't be inspected, so it may be the twin of any drive.
    Unknown,
}

/// Whether a drive without a readable serial may be the twin of another: the
/// same model and vendor, and the same size unless either size is unknown.
/// The systems report an unknown size as 0, so 0 is unknown too.
fn may_be_twin(
    (size, model, vendor): (Option<u64>, &Option<String>, &Option<String>),
    (other_size, other_model, other_vendor): (Option<u64>, &Option<String>, &Option<String>),
) -> bool {
    let known = |size: Option<u64>| size.filter(|&size| size > 0);
    let sizes_differ = matches!(
        (known(size), known(other_size)),
        (Some(a), Some(b)) if a != b
    );
    !sizes_differ && model == other_model && vendor == other_vendor
}

impl HiddenDrive {
    /// Whether this may be a drive that reports `serial`, with this size,
    /// model and vendor.
    fn may_share(
        &self,
        serial: &str,
        size: u64,
        model: &Option<String>,
        vendor: &Option<String>,
    ) -> bool {
        match self {
            Self::Serial(hidden) => hidden == serial,
            Self::NoSerial {
                size: hidden_size,
                model: hidden_model,
                vendor: hidden_vendor,
            } => may_be_twin(
                (*hidden_size, hidden_model, hidden_vendor),
                (Some(size), model, vendor),
            ),
            Self::Unknown => true,
        }
    }
}

/// Whether `serial` can tell a drive apart to follow it to another path.
/// Some card readers report `[` for every card they hold: it still tells one
/// reader from another at the same path, but not one card from another.
fn identifies(serial: &str) -> bool {
    serial.chars().any(|c| c.is_ascii_alphanumeric())
}

impl ListedDrive {
    /// `devices` with whether each one's serial is unique among them and
    /// `hidden`, the attached drives `devices` leaves out. A drive of the
    /// same size, model and vendor without a serial counts as a twin: its
    /// serial may only be unreadable for now, as with a drive just plugged
    /// in, and read by the time of the write.
    pub fn list(devices: Vec<BlockDevice>, hidden: &[HiddenDrive]) -> Vec<Self> {
        let unique: Vec<bool> = devices
            .iter()
            .map(|device| {
                device.serial.as_ref().is_some_and(|serial| {
                    identifies(serial)
                        && !hidden.iter().any(|drive| {
                            drive.may_share(serial, device.size, &device.model, &device.vendor)
                        })
                        && !devices.iter().any(|other| {
                            other.id != device.id
                                && (other.serial.as_ref() == Some(serial)
                                    || (other.serial.is_none()
                                        && may_be_twin(
                                            (Some(other.size), &other.model, &other.vendor),
                                            (Some(device.size), &device.model, &device.vendor),
                                        )))
                        })
                })
            })
            .collect();
        devices
            .into_iter()
            .zip(unique)
            .map(|(device, serial_unique)| Self {
                device,
                serial_unique,
            })
            .collect()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum DeviceType {
    SdCard,
    UsbDrive,
    Ssd,
    Hdd,
    Nvme,
    Unknown,
}

/// Progress event sent during flashing
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct FlashProgress {
    /// Current stage of the process
    pub stage: FlashStage,
    /// Progress percentage (0-100)
    pub progress: u8,
    /// Bytes processed so far
    pub bytes_processed: u64,
    /// Total bytes to process
    pub total_bytes: u64,
    /// Human-readable message
    pub message: String,
}

impl FlashProgress {
    /// Build a progress event, deriving the percentage from the byte counts.
    pub fn new(stage: FlashStage, bytes_processed: u64, total_bytes: u64, message: &str) -> Self {
        let progress = if total_bytes > 0 {
            ((u128::from(bytes_processed.min(total_bytes)) * 100) / u128::from(total_bytes)) as u8
        } else {
            0
        };
        Self {
            stage,
            progress,
            bytes_processed,
            total_bytes,
            message: message.to_string(),
        }
    }
}

/// Assert that `updates` go through `stages` in order, the way the progress
/// views expect from any backend: stages that move bytes count them from 0 to
/// 100%, the others report once at 0%.
#[cfg(test)]
pub(crate) fn assert_progress_shape(updates: &[FlashProgress], stages: &[FlashStage]) {
    let runs: Vec<_> = updates.chunk_by(|a, b| a.stage == b.stage).collect();
    let seen: Vec<_> = runs.iter().map(|run| run[0].stage.clone()).collect();
    assert_eq!(seen, stages);
    for run in runs {
        let (first, last) = (&run[0], &run[run.len() - 1]);
        match first.stage {
            FlashStage::Complete => assert!(run.iter().all(|u| u.progress == 100), "{run:?}"),
            FlashStage::Finalizing | FlashStage::CreatingVm | FlashStage::StartingVm => {
                assert_eq!(run.len(), 1, "{run:?}");
                assert_eq!(
                    (first.progress, first.bytes_processed, first.total_bytes),
                    (0, 0, 0)
                );
            }
            _ => {
                assert!(
                    run.windows(2)
                        .all(|pair| pair[0].progress <= pair[1].progress
                            && pair[0].bytes_processed <= pair[1].bytes_processed),
                    "{run:?}"
                );
                assert_eq!(first.progress, 0, "{run:?}");
                assert_ne!(last.total_bytes, 0, "{run:?}");
                assert_eq!(
                    (last.progress, last.bytes_processed),
                    (100, last.total_bytes)
                );
                assert!(run.iter().all(|u| u.bytes_processed <= u.total_bytes));
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum FlashStage {
    Downloading,
    Extracting,
    /// Writing the image to a disk
    Writing,
    /// Verifying the image written to a disk
    Verifying,
    /// Flushing a written disk before it is removed
    Finalizing,
    /// Uploading the image to a hypervisor's storage
    Uploading,
    /// Creating a VM from the uploaded image
    CreatingVm,
    /// Starting a newly created VM
    StartingVm,
    Complete,
    Error,
}

/// Device manifest for supported devices
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct DeviceManifest {
    /// Version of the manifest format
    pub version: u32,
    /// List of supported devices
    pub devices: Vec<Device>,
}

/// A supported device in the manifest
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Device {
    /// Unique device identifier
    pub id: String,
    /// Human-readable name
    pub name: String,
    /// Device category
    pub category: DeviceCategory,
    /// Image URL for the device photo
    pub image_url: Option<String>,
    /// HAOS image configuration
    pub haos: HaosConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum DeviceCategory {
    RaspberryPi,
    Odroid,
    Khadas,
    Asus,
    HomeAssistantHardware,
    GenericX86,
    GenericArm64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct HaosConfig {
    /// Board identifier for the HAOS image
    pub board: String,
    /// Minimum nominal target capacity in decimal bytes, with 5% reserved-space allowance.
    pub minimum_storage_bytes: u64,
    /// Recommended nominal target capacity in decimal bytes, with the same allowance.
    pub recommended_storage_bytes: u64,
}

impl HaosConfig {
    /// Actual reported capacity needed for the nominal minimum. Keep the 5%
    /// allowance in sync with reportedCapacityFloor in the frontend.
    pub fn minimum_reported_storage_bytes(&self) -> u64 {
        self.minimum_storage_bytes - self.minimum_storage_bytes / 20
    }
}

/// Flash request parameters
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct FlashRequest {
    /// Target device ID (block device path)
    pub device_id: String,
    /// Board identifier (e.g., "rpi5-64", "green")
    pub board: String,
    /// Whether to verify after writing
    pub verify: bool,
    /// What the device at `device_id` looked like when the user selected it
    pub expected_device: ExpectedDevice,
    /// Network for Home Assistant OS to join on first boot
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub wifi: Option<WifiConfig>,
}

/// A WPA2 network, written to the drive and never stored by the installer.
#[derive(Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WifiConfig {
    pub ssid: String,
    pub password: String,
}

// The password must not end up in a log through `{:?}`
impl std::fmt::Debug for WifiConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WifiConfig")
            .field("ssid", &self.ssid)
            .finish_non_exhaustive()
    }
}

/// Identity of the selected drive, re-checked right before writing.
///
/// `device_id` is a path the OS can reassign to another device, for example
/// while the image downloads. `None` means the field was unknown.
/// Request-only: serde accepts both omitted fields and explicit nulls.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(optional_fields = nullable))]
pub struct ExpectedDevice {
    pub size: Option<u64>,
    pub model: Option<String>,
    pub vendor: Option<String>,
    pub serial: Option<String>,
    /// No other attached drive reported `serial` when the user selected this
    /// one. A drive is followed to another path only then: a twin attached
    /// at the time could otherwise be taken for it once the selected drive
    /// is gone. Omitted means it wasn't, so the drive is never followed.
    #[serde(default)]
    pub serial_unique: bool,
}

impl ExpectedDevice {
    /// Whether `device` still looks like the selected drive. Every device
    /// reports a size, so an unknown expected size never matches.
    /// A serial is required only when it was known at selection time.
    pub fn matches(&self, device: &BlockDevice) -> bool {
        self.size == Some(device.size)
            && self.model == device.model
            && self.vendor == device.vendor
            && (self.serial.is_none() || self.serial == device.serial)
    }

    /// The selected drive among `devices`: the one at `device_id` while it
    /// still matches. Otherwise the system may have given the drive another
    /// path, as Windows does with its disk number when a USB drive resets
    /// during a long download; then it is the only other drive with the
    /// selected serial. Without a serial, with one that another drive also
    /// reported at selection time, or with several drives that report it now
    /// (whatever their size, model or vendor), a moved drive can't be told
    /// apart, so there is none. Nor while a drive of the selected size, model
    /// and vendor reports no serial, at the old path too: its serial may only
    /// be unreadable for now, so it may be the selected drive or its twin.
    /// `hidden` are the attached drives that `devices` leaves out, such as
    /// read-only ones: they count too.
    pub fn find<'a>(
        &self,
        devices: &'a [BlockDevice],
        device_id: &str,
        hidden: &[HiddenDrive],
    ) -> Option<&'a BlockDevice> {
        if let Some(device) = devices
            .iter()
            .find(|d| d.id == device_id && self.matches(d))
        {
            return Some(device);
        }
        let serial = self
            .serial
            .as_ref()
            .filter(|serial| self.serial_unique && identifies(serial))?;
        let size = self.size?;
        if hidden
            .iter()
            .any(|drive| drive.may_share(serial, size, &self.model, &self.vendor))
        {
            return None;
        }
        if devices.iter().any(|device| {
            device.serial.is_none()
                && may_be_twin(
                    (Some(device.size), &device.model, &device.vendor),
                    (Some(size), &self.model, &self.vendor),
                )
        }) {
            return None;
        }
        let mut same_serial = devices.iter().filter(|d| d.serial.as_ref() == Some(serial));
        match (same_serial.next(), same_serial.next()) {
            (Some(device), None) if device.id != device_id && self.matches(device) => Some(device),
            _ => None,
        }
    }
}

/// HAOS release information from GitHub
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct HaosRelease {
    /// Version string (e.g., "16.3")
    pub version: String,
    /// List of available images
    pub images: Vec<HaosImage>,
}

impl HaosRelease {
    /// The image for `board` in `format`; a release without one never gets it.
    pub fn require_image(&self, board: &str, format: ImageFormat) -> crate::Result<&HaosImage> {
        self.images
            .iter()
            .find(|img| img.board == board && img.format == format)
            .ok_or_else(|| {
                crate::Error::ReleaseUnusable(format!(
                    "{} has no {format:?} image for {board}",
                    self.version
                ))
            })
    }
}

/// Disk format of a HAOS image
///
/// A release can ship several formats for the same board (e.g. generic-aarch64
/// has both `.img.xz` and `.qcow2.xz`), so lookups must pick the format explicitly.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum ImageFormat {
    /// Raw disk image (`.img.xz`), written byte-for-byte to a drive
    #[default]
    Raw,
    /// QEMU disk image (`.qcow2.xz`), used for virtual machines
    Qcow2,
}

/// A single HAOS image file
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct HaosImage {
    /// Board name (e.g., "rpi5-64", "green", "generic-x86-64")
    pub board: String,
    /// Disk format of the image
    #[serde(default)]
    pub format: ImageFormat,
    /// Download URL
    pub download_url: String,
    /// File size in bytes
    pub size: u64,
    /// Verified SHA-256 of the compressed asset. Required for installation.
    #[serde(default)]
    pub digest: Option<String>,
}

/// GitHub release asset from API
#[derive(Debug, Clone, Deserialize)]
pub struct GitHubAsset {
    pub name: String,
    pub size: u64,
    pub browser_download_url: String,
}

/// GitHub release from API
#[derive(Debug, Clone, Deserialize)]
pub struct GitHubRelease {
    pub tag_name: String,
    pub assets: Vec<GitHubAsset>,
}

/// Result of a flash operation
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct FlashResult {
    /// Duration in seconds
    pub duration_secs: u64,
    /// Whether the drive was ejected; if not, the user has to before unplugging it
    pub ejected: bool,
}

/// Stable version info from version.home-assistant.io/stable.json
#[derive(Debug, Clone, Deserialize)]
pub struct StableVersionInfo {
    /// HAOS versions per board
    pub hassos: std::collections::HashMap<String, String>,
}

// ============================================================================
// Proxmox VE Types
// ============================================================================

/// Proxmox connection credentials
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProxmoxCredentials {
    /// Proxmox server URL (e.g., https://192.168.1.100:8006)
    pub server_url: String,
    /// Username (e.g., root@pam)
    pub username: String,
    /// Password
    pub password: String,
    /// Optional time-based one-time password from an authenticator app.
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub totp: Option<String>,
    /// Explicitly confirmed SHA-256 leaf certificate fingerprint, for this login only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub certificate_sha256: Option<String>,
}

/// Proxmox session (authentication result)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProxmoxSession {
    /// Server URL for the session
    pub server_url: String,
    /// Authentication ticket
    pub ticket: String,
    /// CSRF prevention token
    pub csrf_token: String,
    /// Certificate approved at login; enforce it for every request in this session.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub certificate_sha256: Option<String>,
}

/// Proxmox node information
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProxmoxNode {
    /// Node name
    pub name: String,
    /// Node status (online/offline)
    pub status: String,
    /// CPU usage as Proxmox reports it, a fraction from 0 to 1 (0.15 is 15%)
    pub cpu_usage: Option<f64>,
    /// Logical CPUs; Proxmox won't start a VM with more cores than this
    pub cpu_count: Option<u32>,
}

/// Proxmox storage information
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProxmoxStorage {
    /// Storage name
    pub name: String,
    /// Storage type (local, nfs, cifs, etc.)
    pub storage_type: String,
    /// Content types (images, rootdir, iso, etc.)
    pub content: Vec<String>,
    /// Available space in bytes
    pub available: u64,
    /// Whether storage is active
    pub active: bool,
}

/// A node-local Linux bridge, Open vSwitch bridge, or SDN VNet.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProxmoxBridge {
    pub name: String,
    pub network_type: String,
    /// Whether the reported bridge configuration supports guest VLAN tags.
    #[serde(default)]
    pub vlan_aware: bool,
    pub comments: Option<String>,
}

/// Configuration for creating a Proxmox VM
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProxmoxVmConfig {
    /// Target node name
    pub node: String,
    /// Target storage name
    pub storage: String,
    /// Network bridge or SDN VNet selected on the target node
    pub bridge: String,
    /// Optional guest VLAN tag (1..=4094); absent keeps the network untagged.
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub vlan_tag: Option<u16>,
    /// VM ID (e.g., 100)
    pub vm_id: u32,
    /// VM name
    pub name: String,
    /// Number of CPU cores
    pub cpu_cores: u32,
    /// Memory in MB
    pub memory_mb: u32,
    /// Disk size in GB
    pub disk_size_gb: u32,
}

/// Proxmox VM creation result
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProxmoxVmResult {
    /// The created VM ID
    pub vm_id: u32,
    /// Node where VM was created
    pub node: String,
}

// ============================================================================
// UTM Types (macOS)
// ============================================================================

/// Configuration for creating a UTM virtual machine
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UtmVmConfig {
    /// VM name
    pub name: String,
    /// Path to the HAOS qcow2 image file
    pub image_path: String,
    /// Number of CPU cores
    pub cpu_cores: u32,
    /// Memory in MB
    pub memory_mb: u32,
    /// Disk size in GB
    pub disk_size_gb: u32,
    /// Whether to start VM after creation
    pub auto_start: bool,
}

/// UTM VM creation result
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UtmVmResult {
    /// UTM's unique identifier, used for subsequent status and start commands
    pub id: String,
    /// The created VM name
    pub name: String,
    /// Path to the VM bundle
    pub path: Option<String>,
}

/// UTM application status
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UtmStatus {
    /// Whether UTM is installed
    pub installed: bool,
    /// UTM version if installed
    pub version: Option<String>,
    /// Path to UTM application
    pub path: Option<String>,
}

// ============================================================================
// Host / VM status types
// ============================================================================

/// Host system information (CPU cores and memory)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SystemInfo {
    /// Number of logical CPU cores.
    pub cpu_cores: usize,
    /// Total memory in megabytes.
    pub memory_mb: u64,
}

/// Status of a provisioned VM
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct VmStatusInfo {
    /// VM run status (e.g. "started", "unknown").
    pub status: String,
    /// The VM's IP address, if known.
    pub ip_address: Option<String>,
}

/// What Supervisor reports, through the Home Assistant OS landing page, while
/// it installs Home Assistant Core
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct HaSetupStatus {
    /// Progress (0-100) of the Core download, while Supervisor runs it.
    pub core_install_progress: Option<f64>,
    /// Progress (0-100) of Supervisor updating itself, which on a first boot
    /// usually comes before the Core download.
    pub supervisor_update_progress: Option<f64>,
    /// Problems that can hold up the install, most fundamental first.
    pub problems: Vec<HaSetupProblem>,
}

/// A problem Supervisor reports that can keep Home Assistant Core from installing
///
/// Declared most fundamental first: without internet, every download fails.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum HaSetupProblem {
    /// The host or Supervisor cannot reach the internet.
    NoInternet,
    /// The data disk is (almost) full.
    FreeSpace,
    /// The container registry limits the pulls.
    DockerRatelimit,
    /// Downloading an update of Supervisor or Core failed.
    UpdateFailed,
}

/// A Home Assistant that announces itself on the local network
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct HaAnnouncement {
    /// Tells it apart from the others: its `uuid`, or its service name when
    /// it announces none. A landing page announces a new one each time it
    /// starts.
    pub id: String,
    /// The name it announces, like "Home": its `location_name`, or its
    /// service name's own part without one. `None` when it announces neither.
    pub name: Option<String>,
    /// Where it answers: an IPv4 address, with the port unless that is 80.
    pub address: String,
    /// Where to open it in the browser: the `internal_url` it announces,
    /// which says whether it takes HTTPS and may name it, else `http://`
    /// and its address.
    pub url: String,
    /// Whether it is the page Home Assistant OS shows while it installs
    /// Home Assistant, rather than Home Assistant itself.
    pub landing_page: bool,
    /// Whether it is Home Assistant itself and answers that its onboarding is
    /// unfinished, as on a device started from a full image, which runs
    /// Home Assistant without showing a landing page first.
    pub needs_onboarding: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_expected_device_serial_fallback() {
        let device = BlockDevice {
            id: "/dev/sdb".into(),
            name: "USB Drive".into(),
            size: 32_000_000_000,
            device_type: DeviceType::UsbDrive,
            removable: true,
            model: Some("Ultra Fit".into()),
            vendor: Some("SanDisk".into()),
            serial: Some("STICK-A".into()),
            volumes: vec!["STICK".into()],
        };
        let expected = ExpectedDevice {
            size: Some(device.size),
            model: device.model.clone(),
            vendor: device.vendor.clone(),
            serial: None,
            serial_unique: false,
        };
        assert!(expected.matches(&device));
        assert!(expected.matches(&BlockDevice {
            serial: None,
            ..device.clone()
        }));
        // Formatting renames the volumes, but it is still the same drive
        assert!(expected.matches(&BlockDevice {
            volumes: vec!["hassos-boot".into()],
            ..device.clone()
        }));
        for changed in [
            BlockDevice {
                size: 1,
                ..device.clone()
            },
            BlockDevice {
                model: None,
                ..device.clone()
            },
            BlockDevice {
                vendor: None,
                ..device.clone()
            },
        ] {
            assert!(!expected.matches(&changed));
        }
        let known = ExpectedDevice {
            serial: device.serial.clone(),
            ..expected
        };
        assert!(known.matches(&device));
        for serial in [None, Some("STICK-B".into())] {
            assert!(!known.matches(&BlockDevice {
                serial,
                ..device.clone()
            }));
        }
    }

    fn stick(id: &str, serial: Option<&str>) -> BlockDevice {
        BlockDevice {
            id: id.into(),
            name: "USB Drive".into(),
            size: 1_000_204_886_016,
            device_type: DeviceType::UsbDrive,
            removable: true,
            model: Some("SNV3S500G".into()),
            vendor: Some("KINGSTON".into()),
            serial: serial.map(Into::into),
            volumes: Vec::new(),
        }
    }

    #[test]
    fn a_listed_serial_is_unique_only_when_no_other_drive_reports_it() {
        let flags = |devices: &[BlockDevice], hidden: &[HiddenDrive]| {
            ListedDrive::list(devices.to_vec(), hidden)
                .into_iter()
                .map(|d| (d.device.id, d.serial_unique))
                .collect::<Vec<_>>()
        };
        let a = stick("a", Some("SER-1"));
        let b = stick("b", Some("SER-2"));
        // Another kind of drive, which reports no serial
        let none = BlockDevice {
            model: Some("Other".into()),
            ..stick("c", None)
        };
        assert_eq!(
            flags(&[a.clone(), b.clone(), none.clone()], &[]),
            [("a".into(), true), ("b".into(), true), ("c".into(), false)]
        );
        // A twin with the same serial, whatever its size, model or vendor
        let twin = BlockDevice {
            id: "twin".into(),
            size: 1,
            model: None,
            vendor: None,
            ..a.clone()
        };
        assert_eq!(
            flags(&[a.clone(), b.clone(), twin], &[]),
            [
                ("a".into(), false),
                ("b".into(), true),
                ("twin".into(), false)
            ]
        );
        // A twin the list leaves out, such as a read-only or offline disk
        assert_eq!(
            flags(
                &[a.clone(), b.clone()],
                &[HiddenDrive::Serial("SER-1".into())]
            ),
            [("a".into(), false), ("b".into(), true)]
        );
        // One left out whose serial can't be read is a twin of any drive of
        // its size, model and vendor, and one that couldn't be inspected of
        // any drive at all
        let unread_hidden = |size| HiddenDrive::NoSerial {
            size,
            model: a.model.clone(),
            vendor: a.vendor.clone(),
        };
        assert_eq!(
            flags(std::slice::from_ref(&a), &[unread_hidden(Some(a.size))]),
            [("a".into(), false)]
        );
        assert_eq!(
            flags(std::slice::from_ref(&a), &[unread_hidden(Some(1))]),
            [("a".into(), true)]
        );
        // Without a known size it may be a twin of any size
        assert_eq!(
            flags(std::slice::from_ref(&a), &[unread_hidden(None)]),
            [("a".into(), false)]
        );
        // A serial that names no drive, as a card reader's `[`, is never
        // unique, however many drives report it
        assert_eq!(
            flags(&[stick("reader", Some("["))], &[]),
            [("reader".into(), false)]
        );
        assert_eq!(
            flags(std::slice::from_ref(&a), &[HiddenDrive::Unknown]),
            [("a".into(), false)]
        );
        // A look-alike whose serial isn't read yet may be a twin. One that
        // differs in size, model or vendor can't be.
        let unread = stick("unread", None);
        assert_eq!(
            flags(&[a.clone(), unread], &[]),
            [("a".into(), false), ("unread".into(), false)]
        );
        let other_size = BlockDevice {
            size: 1,
            ..stick("other", None)
        };
        assert_eq!(
            flags(&[a.clone(), other_size], &[]),
            [("a".into(), true), ("other".into(), false)]
        );
        // One whose size isn't reported, as 0, may be a twin of any size
        let unknown_size = BlockDevice {
            size: 0,
            ..stick("unsized", None)
        };
        assert_eq!(
            flags(&[a, unknown_size], &[]),
            [("a".into(), false), ("unsized".into(), false)]
        );
    }

    #[test]
    fn a_listed_drive_serializes_flat() {
        let listed = &ListedDrive::list(vec![stick("a", Some("SER-1"))], &[])[0];
        let json = serde_json::to_value(listed).unwrap();
        assert_eq!(json["id"], "a");
        assert_eq!(json["serial"], "SER-1");
        assert_eq!(json["serial_unique"], true);
    }

    /// Selected while no other attached drive reported its serial
    fn selected(device: &BlockDevice) -> ExpectedDevice {
        ExpectedDevice {
            size: Some(device.size),
            model: device.model.clone(),
            vendor: device.vendor.clone(),
            serial: device.serial.clone(),
            serial_unique: true,
        }
    }

    fn found<'a>(
        expected: &ExpectedDevice,
        devices: &'a [BlockDevice],
        id: &str,
    ) -> Option<&'a str> {
        expected
            .find(devices, id, &[])
            .map(|device| device.id.as_str())
    }

    #[test]
    fn finds_the_selected_drive_at_its_path() {
        let drive = stick(r"\\.\PhysicalDrive1", Some("SER-1"));
        let devices = [stick(r"\\.\PhysicalDrive2", Some("SER-1")), drive.clone()];
        // The path wins over a drive elsewhere that matches too
        assert_eq!(
            found(&selected(&drive), &devices, &drive.id),
            Some(r"\\.\PhysicalDrive1")
        );
    }

    #[test]
    fn finds_the_selected_drive_under_its_new_path() {
        let drive = stick(r"\\.\PhysicalDrive1", Some("SER-1"));
        let expected = selected(&drive);
        let moved = stick(r"\\.\PhysicalDrive2", Some("SER-1"));
        // Its old path is gone, or now holds another drive
        for devices in [
            vec![moved.clone()],
            vec![stick(r"\\.\PhysicalDrive1", Some("SER-9")), moved.clone()],
        ] {
            assert_eq!(
                found(&expected, &devices, &drive.id),
                Some(r"\\.\PhysicalDrive2")
            );
        }
    }

    #[test]
    fn never_follows_a_drive_whose_twin_was_attached_at_selection() {
        // Two identical drives with the same serial were attached when the
        // user picked one, so the frontend sent `serial_unique: false`
        let drive = stick(r"\\.\PhysicalDrive1", Some("SER-1"));
        let twin = stick(r"\\.\PhysicalDrive2", Some("SER-1"));
        let expected = ExpectedDevice {
            serial_unique: false,
            ..selected(&drive)
        };
        // The picked drive is gone and the twin is now the only match, which
        // looks exactly like the picked drive having moved
        assert_eq!(
            found(&expected, std::slice::from_ref(&twin), &drive.id),
            None
        );
        assert_eq!(
            found(&selected(&drive), std::slice::from_ref(&twin), &drive.id),
            Some(twin.id.as_str())
        );
        // While the picked drive is still at its path, it is found there
        assert_eq!(
            found(&expected, &[twin, drive.clone()], &drive.id),
            Some(drive.id.as_str())
        );
        // A request that doesn't say, from an older frontend, never follows
        let omitted: ExpectedDevice = serde_json::from_value(serde_json::json!({
            "size": drive.size,
            "model": drive.model,
            "vendor": drive.vendor,
            "serial": drive.serial,
        }))
        .unwrap();
        assert!(!omitted.serial_unique);
    }

    #[test]
    fn never_follows_a_drive_while_a_look_alike_reports_no_serial() {
        let drive = stick("/dev/sdb", Some("SER-1"));
        let expected = selected(&drive);
        let moved = stick("/dev/sdc", Some("SER-1"));
        assert_eq!(
            found(&expected, std::slice::from_ref(&moved), "/dev/sdb"),
            Some("/dev/sdc")
        );
        // A look-alike without a readable serial, elsewhere or at the old
        // path, may be the selected drive whose serial went unreadable, so
        // the one reporting the serial may be its twin
        for unread in ["/dev/sdb", "/dev/sdd"] {
            assert_eq!(
                found(&expected, &[moved.clone(), stick(unread, None)], "/dev/sdb"),
                None
            );
        }
        // Nor while its size isn't reported, as 0, at the old path too
        for unread in ["/dev/sdb", "/dev/sdd"] {
            let unsized_drive = BlockDevice {
                size: 0,
                ..stick(unread, None)
            };
            assert_eq!(
                found(&expected, &[moved.clone(), unsized_drive], "/dev/sdb"),
                None
            );
        }
        // One that differs in size, model or vendor is another drive
        let other_model = BlockDevice {
            model: Some("Other".into()),
            ..stick("/dev/sdd", None)
        };
        assert_eq!(
            found(&expected, &[moved.clone(), other_model], "/dev/sdb"),
            Some("/dev/sdc")
        );
        // The same for the drives the list leaves out
        let find_with = |hidden: HiddenDrive| {
            expected
                .find(std::slice::from_ref(&moved), "/dev/sdb", &[hidden])
                .map(|d| d.id.clone())
        };
        let unread_hidden = |size| HiddenDrive::NoSerial {
            size,
            model: drive.model.clone(),
            vendor: drive.vendor.clone(),
        };
        assert_eq!(find_with(unread_hidden(Some(drive.size))), None);
        assert_eq!(find_with(unread_hidden(None)), None);
        assert_eq!(find_with(HiddenDrive::Unknown), None);
        assert_eq!(find_with(unread_hidden(Some(1))), Some("/dev/sdc".into()));
    }

    #[test]
    fn follows_a_card_reader_only_at_its_path() {
        // A generic card reader reports `[` whichever card it holds
        let reader = stick("/dev/sdb", Some("["));
        let expected = selected(&reader);
        // At its path it is still told from another reader of the same kind
        assert_eq!(
            found(&expected, std::slice::from_ref(&reader), "/dev/sdb"),
            Some("/dev/sdb")
        );
        let other_reader = stick("/dev/sdb", Some("READER-B"));
        assert!(!expected.matches(&other_reader));
        // But a card in it can't be followed to another path by that serial
        assert_eq!(
            found(&expected, &[stick("/dev/sdc", Some("["))], "/dev/sdb"),
            None
        );
    }

    #[test]
    fn never_finds_a_drive_elsewhere_that_cant_be_told_apart() {
        let other = |id: &str, serial: Option<&str>| stick(id, serial);
        // No serial was known when it was selected: any stick of that model
        // and size could be the one
        let no_serial = stick("/dev/sdb", None);
        assert_eq!(
            found(
                &selected(&no_serial),
                &[other("/dev/sdc", None)],
                "/dev/sdb"
            ),
            None
        );
        assert_eq!(
            found(
                &selected(&no_serial),
                &[other("/dev/sdc", Some("SER-1"))],
                "/dev/sdb"
            ),
            None
        );

        let drive = stick("/dev/sdb", Some("SER-1"));
        let expected = selected(&drive);
        // Two drives elsewhere report the selected serial
        assert_eq!(
            found(
                &expected,
                &[
                    other("/dev/sdc", Some("SER-1")),
                    other("/dev/sdd", Some("SER-1"))
                ],
                "/dev/sdb"
            ),
            None
        );
        // A drive that reports the selected serial with another size, model or
        // vendor makes the serial ambiguous, wherever it is attached
        let lookalike = BlockDevice {
            size: 1,
            ..other("/dev/sdd", Some("SER-1"))
        };
        for devices in [
            vec![other("/dev/sdc", Some("SER-1")), lookalike.clone()],
            vec![lookalike.clone(), other("/dev/sdc", Some("SER-1"))],
            vec![
                BlockDevice {
                    size: 1,
                    ..other("/dev/sdb", Some("SER-1"))
                },
                other("/dev/sdc", Some("SER-1")),
            ],
        ] {
            assert_eq!(found(&expected, &devices, "/dev/sdb"), None);
        }
        // A drive the list leaves out, a read-only one for example, that
        // reports the selected serial makes it ambiguous as well
        assert!(expected
            .find(
                &[other("/dev/sdc", Some("SER-1"))],
                "/dev/sdb",
                &[HiddenDrive::Serial("SER-1".into())]
            )
            .is_none());
        assert_eq!(
            expected
                .find(
                    &[other("/dev/sdc", Some("SER-1"))],
                    "/dev/sdb",
                    &[HiddenDrive::Serial("SER-2".into())]
                )
                .map(|d| d.id.as_str()),
            Some("/dev/sdc")
        );
        // Another serial, size, model or vendor is another drive
        for changed in [
            other("/dev/sdc", Some("SER-2")),
            other("/dev/sdc", None),
            BlockDevice {
                size: 1,
                ..other("/dev/sdc", Some("SER-1"))
            },
            BlockDevice {
                model: None,
                ..other("/dev/sdc", Some("SER-1"))
            },
            BlockDevice {
                vendor: Some("Other".into()),
                ..other("/dev/sdc", Some("SER-1"))
            },
        ] {
            assert_eq!(found(&expected, &[changed], "/dev/sdb"), None);
        }
        assert_eq!(found(&expected, &[], "/dev/sdb"), None);
    }

    #[test]
    fn progress_shape_accepts_a_flash_ending_in_two_completes() {
        // The writer's `complete` carries the image size, `run_flash`'s none
        let size = 4096;
        let updates = [
            FlashProgress::new(FlashStage::Writing, 0, size, "Writing"),
            FlashProgress::new(FlashStage::Writing, size, size, "Written"),
            FlashProgress::new(FlashStage::Finalizing, 0, 0, "Ejecting"),
            FlashProgress::new(FlashStage::Complete, size, size, "Complete"),
            FlashProgress {
                progress: 100,
                ..FlashProgress::new(FlashStage::Complete, 0, 0, "Installation complete!")
            },
        ];
        assert_progress_shape(
            &updates,
            &[
                FlashStage::Writing,
                FlashStage::Finalizing,
                FlashStage::Complete,
            ],
        );
    }

    #[test]
    fn test_haos_image_missing_format_defaults_to_raw() {
        let json = r#"{"board":"green","download_url":"u","size":1}"#;
        let parsed: HaosImage = serde_json::from_str(json).unwrap();
        assert_eq!(parsed.format, ImageFormat::Raw);
    }

    #[test]
    fn test_require_image() {
        use ImageFormat::{Qcow2, Raw};

        let image = |board: &str, format, download_url: &str| HaosImage {
            board: board.to_string(),
            format,
            download_url: download_url.to_string(),
            digest: None,
            size: 100,
        };
        // generic-aarch64 ships both a raw image and a qcow2 under the same board name.
        // Put the qcow2 first so a board-only lookup would pick the wrong one.
        let release = HaosRelease {
            version: "14.2".to_string(),
            images: vec![
                image("rpi5-64", Raw, "rpi5.img.xz"),
                image("green", Raw, "green.img.xz"),
                image("generic-aarch64", Qcow2, "aarch64.qcow2.xz"),
                image("generic-aarch64", Raw, "aarch64.img.xz"),
            ],
        };

        for (board, format, expected) in [
            ("green", Raw, Some("green.img.xz")),
            ("generic-aarch64", Raw, Some("aarch64.img.xz")),
            ("generic-aarch64", Qcow2, Some("aarch64.qcow2.xz")),
            ("rpi5-64", Qcow2, None),
            ("nonexistent", Raw, None),
        ] {
            let found = release.require_image(board, format).ok();
            assert_eq!(
                found.map(|image| image.download_url.as_str()),
                expected,
                "{board} {format:?}"
            );
        }
    }
}
