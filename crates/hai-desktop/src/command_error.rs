//! Public, credential-free error contract for Tauri commands.

use hai_core::{BusyReason, Error, Message};
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Debug, Serialize, PartialEq)]
pub struct CommandError {
    pub code: &'static str,
    pub message: String,
    pub retryable: bool,
    pub details: Value,
    /// The local log's category: the code, or a finer fixed code where one
    /// code covers several causes. Never sent to the frontend.
    #[serde(skip)]
    pub diagnostic: &'static str,
    /// What failed, scrubbed, for the local log. Never sent to the frontend.
    #[serde(skip)]
    pub cause: Option<String>,
}

impl CommandError {
    pub fn new(code: &'static str, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            code,
            message: message.into(),
            retryable,
            details: json!({}),
            diagnostic: code,
            cause: None,
        }
    }

    /// An error the frontend shows from its catalog, in the user's language.
    /// `message` keeps the English, for logs and older frontends.
    pub fn with_message(code: &'static str, message: &Message, retryable: bool) -> Self {
        Self {
            code,
            message: message.to_string(),
            retryable,
            details: json!({ "message_key": message.key, "message_params": message.params_json() }),
            diagnostic: code,
            cause: None,
        }
    }

    /// Log the error under `diagnostic`, a finer code than the public one.
    pub fn with_diagnostic(mut self, diagnostic: &'static str) -> Self {
        self.diagnostic = diagnostic;
        self
    }

    /// A drive that is part of this computer's storage: only another drive helps.
    pub fn drive_in_system_use() -> Self {
        Self::with_message(
            "drive_in_system_use",
            &hai_core::message!("backend.disk.drive_in_system_use"),
            false,
        )
    }

    /// A read-only query can be repeated after the user restores access or service.
    pub fn from_query(error: Error) -> Self {
        let mut error = Self::from(error);
        // A query has no operation to log this as it finishes; inside one,
        // the repeat check keeps it to one line
        crate::diagnostics::failed(&error);
        error.retryable = !matches!(
            error.code,
            "unsupported_platform"
                | "invalid_config"
                | "release_unavailable"
                | "utm_operation_uncertain"
                | "utm_vm_name_taken"
                | "proxmox_session_expired"
                | "proxmox_certificate_changed"
        );
        error
    }
}

impl std::fmt::Display for CommandError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl From<Error> for CommandError {
    fn from(error: Error) -> Self {
        let mut result = Self::public(&error);
        // The log keeps what the frontend only names by its code; a cancel
        // is the user's choice, with nothing to explain
        if !matches!(error, Error::Cancelled) {
            result.cause = Some(crate::diagnostics::describe(&error));
        }
        result
    }
}

impl CommandError {
    /// What the frontend gets for `error`.
    fn public(error: &Error) -> Self {
        let (code, message, retryable) = match error {
            // Never serialize URLs, response bodies, or authentication data from remote errors.
            Error::Network(_) => ("network", "Could not connect. Check your internet connection.", true),
            Error::Io(_) => ("io", "Could not read or write a file. Check available storage and access permissions.", false),
            Error::DeviceNotFound(_) => ("device_not_found", "The selected drive is no longer available. Select your drive again.", false),
            Error::DeviceBusy(reason, _) => {
                let mut result = match reason {
                    BusyReason::InUse | BusyReason::UnmountFailed | BusyReason::VolumeChanged | BusyReason::EjectFailed => Self::new("device_busy", "The drive is in use. Close any applications using it.", true),
                    // Another volume on this computer, like a locked BitLocker one, is what failed
                    BusyReason::VolumeUnreadable => Self::with_message("drive_check_failed", &hai_core::message!("backend.disk.drive_check_failed"), true),
                    BusyReason::UnknownBacking => Self::with_message("drive_check_failed", &hai_core::message!("backend.disk.unknown_backing"), true),
                    BusyReason::SystemStorage | BusyReason::VolumeSpansDisks => Self::drive_in_system_use(),
                };
                result.diagnostic = reason.code();
                return result;
            }
            Error::ChecksumMismatch { .. } => ("checksum_mismatch", "The downloaded image failed its integrity check. Installation stopped before writing the image.", true),
            Error::PermissionDenied(message) => return Self::with_message("permission_denied", message, false),
            Error::DiskServiceUnavailable(_) => ("disk_service_unavailable", "The system disk service is unavailable. Check that udisks2 is installed and running.", false),
            Error::Cancelled => ("cancelled", "Installation was cancelled.", true),
            Error::ProxmoxApi(_) => ("proxmox_api", "Proxmox could not complete the request. Check the server, account permissions, and connection.", false),
            // The frontend shows these in the user's language, by key
            Error::ProxmoxActionRequired(message) => return Self::with_message("proxmox_action_required", message, false),
            // Reconnecting is the action, not repeating the request
            Error::ProxmoxSessionExpired => ("proxmox_session_expired", "Proxmox session expired or invalid. Please reconnect to Proxmox.", false),
            // The same code, so reconnecting is offered, with what to clean up
            Error::ProxmoxSessionExpiredWithGuidance(message) => return Self::with_message("proxmox_session_expired", message, false),
            // Same recovery: reconnecting shows the new certificate to confirm
            Error::ProxmoxCertificateChanged => ("proxmox_certificate_changed", "The Proxmox server's certificate changed. Reconnect to check it again.", false),
            // Installer-authored guidance for the authenticator code, never a server response
            Error::ProxmoxTwoFactor(message) => return Self::with_message("proxmox_two_factor", message, false),
            Error::Utm(message) => return Self::with_message("utm", message, true),
            Error::UtmOperationUncertain(message) => return Self::with_message("utm_operation_uncertain", message, false),
            Error::UtmVmCreated(message) => return Self::with_message("utm_vm_created", message, false),
            // Choosing another name is the fix, not asking UTM again
            Error::UtmVmNameTaken(message) => return Self::with_message("utm_vm_name_taken", message, false),
            Error::DriveDisconnected => ("drive_disconnected", "The drive was disconnected. Reconnect it and select it again.", false),
            Error::DriveIo(_) => return Self::with_message("drive_io", &hai_core::message!("backend.disk.drive_io"), true),
            // Same fix as a drive Windows refuses to open; the log tells the two apart
            Error::DriveAccessDenied { .. } => return Self::with_message("permission_denied", &hai_core::message!("backend.disk.write_blocked"), false).with_diagnostic("drive_access_denied"),
            Error::DriveVerificationFailed => return Self::with_message("drive_verification_failed", &hai_core::message!("backend.disk.drive_verification_failed"), false),
            Error::WriteProtected => ("write_protected", "The drive is write-protected. Unlock the SD card or choose another drive.", false),
            Error::UnsupportedSectorSize(_) => ("unsupported_sector_size", "This drive uses a sector size Home Assistant can't start from. Choose another drive.", false),
            Error::UnsupportedPlatform(_) => ("unsupported_platform", "This installation method is not available on this computer.", false),
            Error::Json(_) => ("json", "The installer received an unexpected response.", false),
            Error::InvalidConfig(message) => ("invalid_config", message.as_str(), false),
            // Installer-authored, and the wait time is what makes it actionable
            Error::RateLimited(message) => return Self::with_message("rate_limited", message, true),
            // Names the service, so the frontend doesn't say the image failed
            Error::ServiceUnavailable(message) => return Self::with_message("network", message, true),
            // Generic text; the tag or asset is only for debugging
            Error::UnexpectedRelease(_) => return Self::with_message("network", &hai_core::message!("backend.download.github_invalid_response"), true),
            Error::DownloadFailed(_) => ("download_failed", "The image could not be downloaded. Check your connection and try again.", true),
            // A download failure in the log, apart from a metadata service outage
            Error::ImageUnavailable { status, .. } => return Self::with_message("download_failed", &hai_core::message!("backend.download.image_unavailable", status = status), true),
            // Rounded apart, so the text never reads as if it fits
            Error::NotEnoughSpace { needed, free } => return Self::with_message("not_enough_space", &hai_core::message!("backend.download.not_enough_space", needed_mb = needed.div_ceil(1_000_000), free_mb = free / 1_000_000), true),
            Error::ExtractionFailed(_) => ("extraction_failed", "The image could not be unpacked on this computer. Check available storage, then try again.", true),
            Error::VerificationFailed(_) => ("verification_failed", "The image could not be verified. Installation stopped to protect your device. See the installation help before continuing.", false),
            Error::ImageTooLarge { written, image_size, drive_size } => {
                let mut result = Self::new("image_too_large", "The image does not fit on this drive. Choose a larger drive.", false);
                result.details = json!({ "written": written, "image_size": image_size, "drive_size": drive_size });
                return result;
            }
            Error::LiveUsbInvalidHaiLive => ("hai_live_invalid", "The program for the USB stick (hai-live) is not the Linux build. Rebuild it for x86_64-unknown-linux-musl, then try again.", true),
            // Release information is cached, so a retry gets the same release
            Error::ReleaseUnusable(_) => ("release_unavailable", "The latest Home Assistant OS release can't be used for this installation.", false),
            Error::LiveUsbBuild(_) => ("image_build_failed", "The bootable media could not be built. Check available storage, then try again.", true),
        };
        Self::new(code, message, retryable)
    }
}

impl From<std::io::Error> for CommandError {
    fn from(error: std::io::Error) -> Self {
        Error::Io(error).into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_capacity_without_parsing_messages() {
        let error = CommandError::from(Error::ImageTooLarge {
            written: 0,
            image_size: 2048,
            drive_size: Some(1024),
        });
        assert_eq!(
            serde_json::to_value(error).unwrap(),
            json!({
                "code": "image_too_large", "message": "The image does not fit on this drive. Choose a larger drive.",
                "retryable": false, "details": { "written": 0, "image_size": 2048, "drive_size": 1024 }
            })
        );
    }

    #[test]
    fn release_and_unpacking_failures_name_what_failed() {
        let release = CommandError::from(Error::ReleaseUnusable("No raw image in release".into()));
        assert_eq!(release.code, "release_unavailable");
        assert!(!release.retryable);

        // The download was verified, so this computer is what to check
        let extraction = CommandError::from(Error::ExtractionFailed("corrupt".into()));
        assert!(extraction.message.contains("storage"), "{extraction}");
        assert!(extraction.retryable);

        let image = CommandError::from(Error::ImageUnavailable {
            status: 503,
            url: "https://github.com/home-assistant/operating-system/releases/download/16.3/haos_green-16.3.img.xz".into(),
        });
        assert!(!image.message.contains("github"), "{image}");
        assert_eq!(image.diagnostic, "download_failed");
        assert_eq!(
            image.details["message_key"],
            "backend.download.image_unavailable"
        );

        let unexpected = CommandError::from(Error::UnexpectedRelease("release 1.0".into()));
        assert!(!unexpected.message.contains("1.0"), "{unexpected}");
    }

    #[test]
    fn low_space_on_this_computer_is_its_own_failure() {
        let error = CommandError::from(Error::NotEnoughSpace {
            needed: 452_000_001,
            free: 120_999_999,
        });
        assert_eq!(error.code, "not_enough_space");
        assert!(error.retryable);
        assert_eq!(
            error.message,
            "Not enough free space on this computer for the image: 453 MB needed, 120 MB free. Free up space and try again."
        );
        assert_eq!(
            error.details,
            json!({
                "message_key": "backend.download.not_enough_space",
                "message_params": { "needed_mb": 453, "free_mb": 120 }
            })
        );
    }

    #[test]
    fn busy_reason_reaches_the_log_but_not_the_frontend() {
        let error = CommandError::from(Error::DeviceBusy(
            hai_core::BusyReason::VolumeUnreadable,
            "Cannot inspect volume \\\\?\\Volume{private}: Access is denied".into(),
        ));
        assert_eq!(error.code, "drive_check_failed");
        assert_eq!(error.diagnostic, "device_busy_volume_unreadable");

        let serialized = serde_json::to_string(&error).unwrap();
        assert!(!serialized.contains("diagnostic"), "{serialized}");
        assert!(!serialized.contains("private"), "{serialized}");
        assert!(!serialized.contains("\"cause\""), "{serialized}");
        // A cancel is the user's choice, not a failure to log
        assert_eq!(CommandError::from(Error::Cancelled).cause, None);
    }

    #[test]
    fn busy_drives_say_whether_closing_apps_helps() {
        for (reason, code, retryable) in [
            (BusyReason::InUse, "device_busy", true),
            (BusyReason::UnmountFailed, "device_busy", true),
            (BusyReason::VolumeChanged, "device_busy", true),
            (BusyReason::EjectFailed, "device_busy", true),
            (BusyReason::VolumeUnreadable, "drive_check_failed", true),
            (BusyReason::UnknownBacking, "drive_check_failed", true),
            (BusyReason::SystemStorage, "drive_in_system_use", false),
            (BusyReason::VolumeSpansDisks, "drive_in_system_use", false),
        ] {
            let error = CommandError::from(Error::DeviceBusy(reason, "detail".into()));
            assert_eq!(
                (error.code, error.retryable),
                (code, retryable),
                "{reason:?}"
            );
            assert_eq!(error.diagnostic, reason.code());
            assert_eq!(
                error.message.contains("Close any applications"),
                code == "device_busy",
                "{reason:?}: {}",
                error.message
            );
        }
        // Unlocking another drive helps only with the Windows volume check
        let unknown = CommandError::from(Error::DeviceBusy(BusyReason::UnknownBacking, "".into()));
        assert_eq!(
            unknown.details["message_key"],
            "backend.disk.unknown_backing"
        );
    }

    #[test]
    fn a_refused_drive_write_says_windows_blocked_it() {
        let refused = CommandError::from(Error::DriveAccessDenied {
            step: "clearing the end of the drive",
            error: std::io::Error::from(std::io::ErrorKind::PermissionDenied),
        });
        assert_eq!(refused.code, "permission_denied");
        assert_eq!(refused.details["message_key"], "backend.disk.write_blocked");
        assert!(!refused.retryable);
        // The log keeps the step, which the user's message leaves out
        assert_eq!(refused.diagnostic, "drive_access_denied");
        let cause = refused.cause.unwrap();
        assert!(
            cause.starts_with(
                "Access to the drive was refused while clearing the end of the drive: "
            ),
            "{cause}"
        );
    }

    #[test]
    fn drive_failures_blame_the_drive() {
        let failed = CommandError::from(Error::DriveIo(std::io::Error::from_raw_os_error(5)));
        assert_eq!(failed.code, "drive_io");
        assert_eq!(failed.details["message_key"], "backend.disk.drive_io");
        assert!(
            failed.message.contains("use another drive"),
            "{}",
            failed.message
        );
        assert!(failed.retryable);

        let unverified = CommandError::from(Error::DriveVerificationFailed);
        assert_eq!(unverified.code, "drive_verification_failed");
        assert_eq!(
            unverified.details["message_key"],
            "backend.disk.drive_verification_failed"
        );
        assert!(!unverified.retryable);

        for error in [failed, unverified] {
            assert!(!error.message.contains("storage"), "{}", error.message);
            assert!(!error.message.contains("image"), "{}", error.message);
        }
    }

    #[test]
    fn remote_messages_cannot_leak_credentials() {
        for error in [
            Error::ProxmoxApi("password=secret ticket=secret".into()),
            Error::DownloadFailed("https://user:secret@example.com/?token=secret".into()),
            Error::LiveUsbBuild(r"ISO: C:\Users\secret\x.iso".into()),
        ] {
            assert!(!serde_json::to_string(&CommandError::from(error))
                .unwrap()
                .contains("secret"));
        }
    }

    #[test]
    fn installer_authored_proxmox_guidance_is_preserved() {
        let error = CommandError::from(Error::ProxmoxActionRequired(hai_core::message!(
            "backend.proxmox.vm_id_unavailable",
            vm_id = 100,
        )));
        assert_eq!(error.code, "proxmox_action_required");
        assert_eq!(
            error.message,
            "VM ID 100 can't be used. Choose a different ID."
        );
        assert!(!error.retryable);
        // What the frontend needs to show it in the user's language
        assert_eq!(
            error.details,
            json!({
                "message_key": "backend.proxmox.vm_id_unavailable",
                "message_params": { "vm_id": 100 }
            })
        );
    }

    #[test]
    fn an_expired_session_with_guidance_still_asks_to_reconnect() {
        let error = CommandError::from(Error::ProxmoxSessionExpiredWithGuidance(
            hai_core::message!(
                "backend.proxmox.upload_session_expired",
                volume = "local:import/hai-image-1.qcow2",
                node = "pve",
            ),
        ));
        // The code the frontend offers Reconnect for, with the image named
        assert_eq!(error.code, "proxmox_session_expired");
        assert!(!error.retryable);
        assert_eq!(
            error.details["message_key"],
            "backend.proxmox.upload_session_expired"
        );
        assert!(error.message.contains("local:import/hai-image-1.qcow2"));
    }

    #[test]
    fn read_queries_can_retry_after_service_or_permission_changes() {
        for error in [
            Error::PermissionDenied(hai_core::message!("backend.disk.not_authorized")),
            Error::DiskServiceUnavailable("service stopped".into()),
            Error::ProxmoxApi("network failure".into()),
        ] {
            assert!(CommandError::from_query(error).retryable);
        }
        assert!(!CommandError::from_query(Error::UnsupportedPlatform("UTM".into())).retryable);
        assert!(
            CommandError::from(Error::Utm(hai_core::message!(
                "backend.utm.automation_denied"
            )))
            .retryable
        );
        assert!(
            !CommandError::from(Error::UtmOperationUncertain(hai_core::message!(
                "backend.utm.no_answer",
                detail = "AppleEvent timed out (-1712)",
            )))
            .retryable
        );
    }

    #[test]
    fn a_taken_utm_name_asks_for_another_without_retry() {
        for error in [
            CommandError::from(Error::UtmVmNameTaken(hai_core::message!(
                "backend.utm.vm_name_taken",
                name = "Home Assistant",
            ))),
            CommandError::from_query(Error::UtmVmNameTaken(hai_core::message!(
                "backend.utm.vm_name_taken",
                name = "Home Assistant",
            ))),
        ] {
            assert_eq!(error.code, "utm_vm_name_taken");
            assert!(!error.retryable);
            assert_eq!(error.details["message_key"], "backend.utm.vm_name_taken");
            assert_eq!(error.details["message_params"]["name"], "Home Assistant");
            assert!(error.message.contains("Choose another name"));
        }
    }

    #[test]
    fn uncertain_import_and_permission_guidance_are_preserved_without_retry() {
        let uncertain = CommandError::from(Error::UtmOperationUncertain(hai_core::message!(
            "backend.utm.no_answer",
            detail = "AppleEvent timed out (-1712)",
        )));
        assert_eq!(uncertain.message, "AppleEvent timed out (-1712)");
        assert_eq!(uncertain.details["message_key"], "backend.utm.no_answer");
        assert!(!uncertain.retryable);

        let permission = CommandError::from(Error::PermissionDenied(hai_core::message!(
            "backend.disk.run_as_administrator"
        )));
        assert!(permission.message.contains("Run as administrator"));
        assert_eq!(
            permission.details["message_key"],
            "backend.disk.run_as_administrator"
        );
        assert!(!permission.retryable);
    }
}
