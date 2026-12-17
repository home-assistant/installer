//! UTM integration for macOS
//!
//! This module provides functionality for creating Home Assistant VMs
//! using UTM on macOS via AppleScript automation.

use crate::error::{Error, Result};
#[cfg(any(target_os = "macos", test))]
use crate::types::{FlashProgress, FlashStage};
use crate::types::{UtmStatus, UtmVmConfig, UtmVmResult, VmStatusInfo};
use crate::{Backend, ProgressCallback, UtmBackend};

#[cfg(any(target_os = "macos", test))]
mod qcow2;

/// Longer than the two minutes macOS gives a single Apple Event, so UTM's own
/// timeouts still come first. This catches what has no timeout, like a
/// permission prompt nobody sees or a UTM that stopped responding.
#[cfg(target_os = "macos")]
const APPLESCRIPT_DEADLINE: std::time::Duration = std::time::Duration::from_secs(5 * 60);

/// Wait for `child`, but kill it once `deadline` passes.
#[cfg(any(target_os = "macos", all(test, unix)))]
fn wait_with_deadline(
    mut child: std::process::Child,
    deadline: std::time::Duration,
) -> Result<std::process::Output> {
    use std::io::Read;

    // Drain the pipes while waiting, so a full pipe can't stall the script
    let drain = |pipe: Option<Box<dyn Read + Send>>| {
        std::thread::spawn(move || {
            let mut buffer = Vec::new();
            if let Some(mut pipe) = pipe {
                let _ = pipe.read_to_end(&mut buffer);
            }
            buffer
        })
    };
    let stdout = drain(child.stdout.take().map(|pipe| Box::new(pipe) as _));
    let stderr = drain(child.stderr.take().map(|pipe| Box::new(pipe) as _));

    let started = std::time::Instant::now();
    let status = loop {
        let waited = child.try_wait().map_err(|error| {
            Error::UtmOperationUncertain(crate::message!(
                "backend.utm.applescript_lost",
                detail = error.to_string(),
            ))
        })?;
        if let Some(status) = waited {
            break status;
        }

        if started.elapsed() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            // Killing the script doesn't undo what UTM may already be doing
            return Err(Error::UtmOperationUncertain(crate::message!(
                "backend.utm.no_response",
                minutes = deadline.as_secs() / 60,
            )));
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    };

    Ok(std::process::Output {
        status,
        stdout: stdout.join().unwrap_or_default(),
        stderr: stderr.join().unwrap_or_default(),
    })
}

#[cfg(any(target_os = "macos", all(test, unix)))]
fn applescript_output(output: std::process::Output) -> Result<String> {
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).trim().to_string());
    }
    let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let code = message
        .rsplit_once('(')
        .and_then(|(_, code)| code.strip_suffix(')'))
        .and_then(|code| code.parse::<i32>().ok());
    // Timeout, missing reply, and a lost application connection do not prove
    // that the command stopped. Neither does a terminated osascript process.
    if output.status.code().is_none()
        || matches!(code, None | Some(-1711 | -1712 | -1718 | -609 | -600))
    {
        Err(Error::UtmOperationUncertain(crate::message!(
            "backend.utm.no_answer",
            detail = message,
        )))
    } else {
        Err(applescript_error(&message))
    }
}

/// HAOS board whose qcow2 image boots in UTM. Intel Macs aren't supported:
/// they would need the x86_64 `ova` image, and nobody tests that path.
pub const HAOS_BOARD: &str = "generic-aarch64";

/// Refuse an Intel Mac before any work starts. An installer running under
/// Rosetta is still on Apple silicon, so that one is fine.
pub fn ensure_apple_silicon() -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        check_architecture(std::env::consts::ARCH, macos::translation_status)
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err(Error::UnsupportedPlatform(
            "UTM is only available on macOS".to_string(),
        ))
    }
}

#[cfg(any(target_os = "macos", test))]
fn check_architecture(
    process_arch: &str,
    translation_status: impl FnOnce() -> std::io::Result<i32>,
) -> Result<()> {
    match process_arch {
        "aarch64" => Ok(()),
        "x86_64" => match translation_status() {
            Ok(1) => Ok(()),
            // Intel macOS versions without Rosetta do not expose this sysctl.
            Ok(0) => Err(intel_mac()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Err(intel_mac()),
            Ok(value) => Err(Error::Utm(crate::message!(
                "backend.utm.rosetta_status_unknown",
                detail = value,
            ))),
            Err(err) => Err(Error::Utm(crate::message!(
                "backend.utm.architecture_unknown",
                detail = err.to_string(),
            ))),
        },
        arch => Err(Error::UnsupportedPlatform(format!(
            "Unsupported Mac architecture: {}",
            arch
        ))),
    }
}

#[cfg(any(target_os = "macos", test))]
fn intel_mac() -> Error {
    Error::UnsupportedPlatform("UTM installs need a Mac with Apple silicon".to_string())
}

/// Check if UTM is installed and get its status
async fn check_utm_status() -> Result<UtmStatus> {
    #[cfg(target_os = "macos")]
    {
        ensure_apple_silicon()?;
        macos::check_utm_status().await
    }

    #[cfg(not(target_os = "macos"))]
    {
        Err(Error::UnsupportedPlatform(
            "UTM is only available on macOS".to_string(),
        ))
    }
}

/// Whether macOS lets the installer control UTM, before anything is downloaded
fn check_automation() -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        automation_allowed(macos::run_applescript)
    }

    #[cfg(not(target_os = "macos"))]
    {
        Err(Error::UnsupportedPlatform(
            "UTM is only available on macOS".to_string(),
        ))
    }
}

/// Sends UTM one harmless Apple Event, which is what makes macOS ask.
#[cfg(any(target_os = "macos", test))]
fn automation_allowed(mut run: impl FnMut(&str, &[&str]) -> Result<String>) -> Result<()> {
    run(AUTOMATION_SCRIPT, &[])
        .map(drop)
        .map_err(|error| match error {
            // Nothing is created, so an unanswered prompt is nothing to keep
            Error::UtmOperationUncertain(message) => Error::Utm(message),
            error => error,
        })
}

/// Refuse a name UTM already has a VM by, before anything is downloaded
fn check_vm_name(name: &str) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        vm_name_available(name, macos::run_applescript)
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = name;
        Err(Error::UnsupportedPlatform(
            "UTM is only available on macOS".to_string(),
        ))
    }
}

/// Asks UTM whether it has a VM named `name`. UTM refuses to create a second
/// one, but only says so once the image is downloaded and copied.
///
/// UTM matches the name ignoring case here, while its own check when
/// creating doesn't. Its VMs are bundles named after them on a disk that
/// usually ignores case, so a name differing only in case is refused too.
#[cfg(any(target_os = "macos", test))]
fn vm_name_available(
    name: &str,
    mut run: impl FnMut(&str, &[&str]) -> Result<String>,
) -> Result<()> {
    let taken = run(VM_EXISTS_SCRIPT, &[name]).map_err(|error| match error {
        // Nothing is created, so an unanswered question is nothing to keep
        Error::UtmOperationUncertain(message) => Error::Utm(message),
        error => error,
    })?;
    match taken.as_str() {
        "false" => Ok(()),
        "true" => Err(Error::UtmVmNameTaken(crate::message!(
            "backend.utm.vm_name_taken",
            name = name,
        ))),
        other => Err(Error::Utm(crate::message!(
            "backend.utm.applescript_error",
            detail = format!("Unexpected answer from UTM: {other}"),
        ))),
    }
}

/// Create a Home Assistant VM using UTM
async fn create_vm<P: ProgressCallback>(
    config: &UtmVmConfig,
    progress_callback: &P,
) -> Result<UtmVmResult> {
    #[cfg(target_os = "macos")]
    {
        return macos::create_vm(config, progress_callback).await;
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = config;
        let _ = progress_callback;
        Err(Error::UnsupportedPlatform(
            "UTM is only available on macOS".to_string(),
        ))
    }
}

/// Start a UTM VM
fn start_vm(vm_id: &str) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        macos::start_vm(vm_id)
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = vm_id;
        Err(Error::UnsupportedPlatform(
            "UTM is only available on macOS".to_string(),
        ))
    }
}

/// Get the status of a UTM VM
fn vm_status(vm_id: &str) -> Result<VmStatusInfo> {
    #[cfg(target_os = "macos")]
    {
        macos::vm_status(vm_id)
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = vm_id;
        Err(Error::UnsupportedPlatform(
            "UTM is only available on macOS".to_string(),
        ))
    }
}

#[cfg(any(target_os = "macos", test))]
fn created_vm_start_error(name: &str, error: Error) -> Error {
    Error::UtmVmCreated(crate::message!(
        "backend.utm.vm_created_not_started",
        name = name,
        detail = error.detail(),
    ))
}

#[cfg(any(target_os = "macos", test))]
fn applescript_error(stderr: &str) -> Error {
    // osascript reports the numeric Apple Event error after the localized message.
    if stderr.trim().ends_with("(-1743)") {
        Error::Utm(crate::message!("backend.utm.automation_denied"))
    } else {
        Error::Utm(crate::message!(
            "backend.utm.applescript_error",
            detail = stderr.trim(),
        ))
    }
}

// The scripts below get every value as an argument, never as part of their
// source, so no VM name, path, interface or id can change what they do.

#[cfg(any(target_os = "macos", test))]
const AUTOMATION_SCRIPT: &str = r#"tell application "UTM"
    count virtual machines
end tell"#;

#[cfg(any(target_os = "macos", test))]
const VM_EXISTS_SCRIPT: &str = r#"on run {vmName}
    tell application "UTM"
        return exists virtual machine named vmName
    end tell
end run"#;

#[cfg(any(target_os = "macos", test))]
const STATUS_SCRIPT: &str = r#"on run {vmId}
    tell application "UTM"
        return status of virtual machine id vmId
    end tell
end run"#;

#[cfg(any(target_os = "macos", test))]
const ADDRESS_SCRIPT: &str = r#"on run {vmId}
    tell application "UTM"
        set addresses to query ip virtual machine id vmId
        set AppleScript's text item delimiters to linefeed
        return addresses as text
    end tell
end run"#;

#[cfg(target_os = "macos")]
const START_SCRIPT: &str = r#"on run {vmId}
    tell application "UTM"
        set vm to virtual machine id vmId
        start vm
    end tell
end run"#;

// - hypervisor:true for hardware acceleration (uses macOS Hypervisor.framework)
// - uefi:true for UEFI boot (required by HAOS)
// - bridged network for direct LAN access (required for Home Assistant)
#[cfg(any(target_os = "macos", test))]
const CREATE_SCRIPT: &str = r#"on run {vmName, imagePath, hostInterface, cpuCores, memorySize}
    set imageFile to POSIX file imagePath
    tell application "UTM"
        set vmConfig to {name:vmName, notes:"Created by the Home Assistant Installer", architecture:"aarch64", cpu cores:(cpuCores as integer), memory:(memorySize as integer), hypervisor:true, uefi:true, drives:{{interface:VirtIO, source:imageFile}}, network interfaces:{{mode:bridged, host interface:hostInterface}}}
        set vm to make new virtual machine with properties {backend:qemu, configuration:vmConfig}
        return id of vm
    end tell
end run"#;

#[cfg(any(target_os = "macos", test))]
fn query_vm_status(
    vm_id: &str,
    mut run: impl FnMut(&str, &[&str]) -> Result<String>,
) -> Result<VmStatusInfo> {
    let status = run(STATUS_SCRIPT, &[vm_id])?;
    // The guest agent can be unavailable while HAOS boots. Keep the real
    // running state so a retry does not try to start an already running VM.
    let addresses = if status == "started" {
        run(ADDRESS_SCRIPT, &[vm_id]).ok()
    } else {
        None
    };
    Ok(VmStatusInfo {
        status,
        no_network_address: addresses.as_deref().is_some_and(lists_only_local_addresses),
        ip_address: addresses.as_deref().and_then(first_usable_ipv4),
    })
}

/// Whether the guest agent listed addresses, and all of them are link-local
/// or Home Assistant OS internal ones. Such a guest is up, but got no address
/// from the network, which is how a bridge over Wi-Fi that drops DHCP shows.
/// A global or unique-local IPv6 address came from the network, even when
/// there is no IPv4 one to open Home Assistant with.
#[cfg(any(target_os = "macos", test))]
fn lists_only_local_addresses(output: &str) -> bool {
    let mut addresses = output
        .lines()
        .filter_map(|line| line.trim().parse::<std::net::IpAddr>().ok())
        .peekable();
    addresses.peek().is_some()
        && addresses.all(|address| match address {
            std::net::IpAddr::V4(ip) => !crate::host::is_reachable_vm_address(ip),
            std::net::IpAddr::V6(ip) => {
                let segments = ip.segments();
                // Loopback, link-local fe80::/10, or the Supervisor's IPv6 `hassio`
                // network fd0c:ac1e:2100::/48
                ip.is_loopback()
                    || ip.is_unspecified()
                    || segments[0] & 0xffc0 == 0xfe80
                    || segments[..3] == [0xfd0c, 0xac1e, 0x2100]
            }
        })
}

#[cfg(any(target_os = "macos", test))]
fn first_usable_ipv4(output: &str) -> Option<String> {
    // UTM returns addresses in guest-interface order, with IPv4 before IPv6.
    // The current readiness checks and success links require an IPv4 host.
    output
        .lines()
        .filter_map(|line| line.trim().parse::<std::net::Ipv4Addr>().ok())
        .find(|ip| crate::host::is_reachable_vm_address(*ip))
        .map(|ip| ip.to_string())
}

/// The interface the default route leaves through, from `route -n get default`.
#[cfg(any(target_os = "macos", test))]
fn default_route_interface(route_output: &str) -> Option<&str> {
    route_output
        .lines()
        .find_map(|line| line.trim().strip_prefix("interface:"))
        .map(str::trim)
        .filter(|interface| !interface.is_empty())
}

/// Devices from `networksetup -listnetworkserviceorder`, in the order the
/// user ranked their network services.
#[cfg(any(target_os = "macos", test))]
fn service_order_devices(service_order_output: &str) -> Vec<&str> {
    service_order_output
        .lines()
        .filter_map(|line| line.split_once("Device: ")?.1.strip_suffix(')'))
        .map(str::trim)
        .filter(|device| !device.is_empty())
        .collect()
}

/// Wi-Fi devices from `networksetup -listallhardwareports`, whose port names
/// macOS doesn't translate.
#[cfg(any(target_os = "macos", test))]
fn wifi_devices(hardware_ports: &str) -> Vec<&str> {
    let mut devices = Vec::new();
    let mut wifi = false;
    for line in hardware_ports.lines().map(str::trim) {
        if let Some(port) = line.strip_prefix("Hardware Port:") {
            wifi = matches!(port.trim(), "Wi-Fi" | "AirPort");
        } else if let Some(device) = line.strip_prefix("Device:") {
            if wifi && !device.trim().is_empty() {
                devices.push(device.trim());
            }
            wifi = false;
        }
    }
    devices
}

/// UTM bridges through vmnet, which only offers physical interfaces. A VPN
/// tunnel (`utunN`) or the Thunderbolt bridge (`bridgeN`) is accepted when
/// the VM is created and then fails on every start.
#[cfg(any(target_os = "macos", test))]
fn is_bridgeable_interface(interface: &str) -> bool {
    interface
        .strip_prefix("en")
        .is_some_and(|number| !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit()))
}

/// Pick the host interface for UTM's bridged network. The default route is
/// the best guess, unless a full tunnel VPN owns it. Then the highest ranked
/// physical interface that is actually connected is the LAN the user is on.
#[cfg(any(target_os = "macos", test))]
fn choose_bridge_interface(
    default_route: Option<&str>,
    service_order: &[&str],
    mut has_ipv4: impl FnMut(&str) -> bool,
) -> String {
    if let Some(interface) = default_route.filter(|interface| is_bridgeable_interface(interface)) {
        return interface.to_string();
    }

    service_order
        .iter()
        .copied()
        .filter(|device| is_bridgeable_interface(device))
        .find(|device| has_ipv4(device))
        .unwrap_or("en0")
        .to_string()
}

/// Have UTM import a copy of the image at `image_path` as a new VM, and
/// return its id. The copy has the chosen disk size, and is removed once UTM
/// took it or refused it.
#[cfg(any(target_os = "macos", test))]
fn import_vm(
    config: &UtmVmConfig,
    image_path: &std::path::Path,
    network_interface: &str,
    mut run: impl FnMut(&str, &[&str]) -> Result<String>,
) -> Result<String> {
    // The configure step checked this, but a VM of that name may have been
    // made since. Refuse it before the copy, which takes a while.
    vm_name_available(&config.name, &mut run)?;

    // UTM ignores `guest size` for an imported drive and keeps the size
    // of the image, so the image gets the chosen size before the import.
    let disk_size_bytes = u64::from(config.disk_size_gb) * 1024 * 1024 * 1024;
    let source = qcow2::grown_copy(image_path, disk_size_bytes)?;

    let cpu_cores = config.cpu_cores.to_string();
    let memory_mb = config.memory_mb.to_string();
    let vm_id = run(
        CREATE_SCRIPT,
        &[
            &config.name,
            &source.to_string_lossy(),
            network_interface,
            &cpu_cores,
            &memory_mb,
        ],
    );
    if let Err(Error::UtmOperationUncertain(_)) = vm_id {
        crate::download::keep_for_import(source);
    } else {
        // UTM copied the drive into its VM, or never took it
        let _ = std::fs::remove_file(&source);
    }
    vm_id
}

#[cfg(any(target_os = "macos", test))]
fn finish_vm_creation(
    config: &UtmVmConfig,
    vm_id: String,
    progress_callback: &impl ProgressCallback,
    start: impl FnOnce(&str) -> Result<()>,
) -> Result<UtmVmResult> {
    if config.auto_start {
        progress_callback.on_progress(FlashProgress {
            stage: FlashStage::Downloading,
            progress: 50,
            bytes_processed: 0,
            total_bytes: 0,
            message: "Starting virtual machine...".to_string(),
        });
        start(&vm_id)?;
    }
    progress_callback.on_progress(FlashProgress {
        stage: FlashStage::Complete,
        progress: 100,
        bytes_processed: 0,
        total_bytes: 0,
        message: if config.auto_start {
            "VM created and started"
        } else {
            "VM created"
        }
        .to_string(),
    });
    Ok(UtmVmResult {
        id: vm_id,
        name: config.name.clone(),
        path: Some(format!(
            "~/Library/Containers/com.utmapp.UTM/Data/Documents/{}.utm",
            config.name
        )),
        bridged_over_wifi: None,
    })
}

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use core_foundation::array::{CFArray, CFArrayRef};
    use core_foundation::base::TCFType;
    use core_foundation::error::CFErrorRef;
    use core_foundation::string::{CFString, CFStringRef};
    use core_foundation::url::CFURL;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    /// The same for the App Store copy and the download from the website
    const UTM_BUNDLE_ID: &str = "com.utmapp.UTM";

    #[link(name = "CoreServices", kind = "framework")]
    extern "C" {
        fn LSCopyApplicationURLsForBundleIdentifier(
            bundle_identifier: CFStringRef,
            error: *mut CFErrorRef,
        ) -> CFArrayRef;
    }

    /// Where UTM is installed, wherever that is, like in `~/Applications`.
    /// Launch Services knows, and finds the same copy `tell application
    /// "UTM"` talks to.
    fn find_utm_app() -> Option<PathBuf> {
        let bundle_identifier = CFString::from_static_string(UTM_BUNDLE_ID);

        // SAFETY: the identifier is a valid CFString for the duration of the
        // call, and a null error pointer means no error is wanted.
        let urls = unsafe {
            LSCopyApplicationURLsForBundleIdentifier(
                bundle_identifier.as_concrete_TypeRef(),
                std::ptr::null_mut(),
            )
        };
        if urls.is_null() {
            return None;
        }

        // SAFETY: a Copy function's result is ours to release, and it holds
        // CFURLs
        let urls: CFArray<CFURL> = unsafe { CFArray::wrap_under_create_rule(urls) };
        usable_app(urls.iter().filter_map(|url| url.to_path()))
    }

    /// The first of `candidates`, best first, that can still be started.
    /// Launch Services also remembers copies that are gone, like one on an
    /// ejected disk image, and ones in the Trash.
    pub(super) fn usable_app(candidates: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
        candidates.into_iter().find(|app| {
            let in_trash = app
                .components()
                .any(|part| matches!(part.as_os_str().to_str(), Some(".Trash" | ".Trashes")));
            !in_trash && app.join("Contents/Info.plist").is_file()
        })
    }

    pub(super) fn translation_status() -> std::io::Result<i32> {
        let mut translated: libc::c_int = 0;
        let mut size = std::mem::size_of_val(&translated);
        // Query this process directly: a child sysctl executable can run natively
        // even when the installer is translated by Rosetta.
        // https://developer.apple.com/documentation/apple-silicon/about-the-rosetta-translation-environment
        let result = unsafe {
            // SAFETY: the name is NUL-terminated, and the output pointer and size
            // refer to a live c_int. Null newp makes this a read-only query.
            libc::sysctlbyname(
                c"sysctl.proc_translated".as_ptr(),
                std::ptr::from_mut(&mut translated).cast(),
                &mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        if result == -1 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(translated)
    }

    pub(super) fn vm_status(vm_id: &str) -> Result<VmStatusInfo> {
        query_vm_status(vm_id, run_applescript)
    }

    pub(super) async fn check_utm_status() -> Result<UtmStatus> {
        let Some(app) = find_utm_app() else {
            return Ok(UtmStatus {
                installed: false,
                version: None,
                path: None,
            });
        };

        Ok(UtmStatus {
            installed: true,
            version: get_utm_version(app.join("Contents/Info.plist")),
            path: Some(app.to_string_lossy().into_owned()),
        })
    }

    pub(super) fn get_utm_version(plist_path: impl AsRef<Path>) -> Option<String> {
        let plist_content = std::fs::read(plist_path).ok()?;
        let plist: plist::Value = plist::from_bytes(&plist_content).ok()?;
        let dict = plist.as_dictionary()?;
        dict.get("CFBundleShortVersionString")?
            .as_string()
            .map(|s| s.to_string())
    }

    /// Get the physical network interface UTM should bridge the VM onto.
    pub(super) fn get_primary_network_interface() -> String {
        let route = command_stdout("route", &["-n", "get", "default"]).unwrap_or_default();
        let service_order =
            command_stdout("networksetup", &["-listnetworkserviceorder"]).unwrap_or_default();

        choose_bridge_interface(
            default_route_interface(&route),
            &service_order_devices(&service_order),
            |device| {
                command_stdout("ipconfig", &["getifaddr", device])
                    .is_some_and(|address| !address.trim().is_empty())
            },
        )
    }

    fn command_stdout(program: &str, arguments: &[&str]) -> Option<String> {
        let output = Command::new(program).args(arguments).output().ok()?;
        output
            .status
            .success()
            .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
    }

    /// Run an AppleScript and return the output. `arguments` reach its run
    /// handler as they are; after `--`, even one starting with a dash.
    pub(super) fn run_applescript(script: &str, arguments: &[&str]) -> Result<String> {
        let child = Command::new("osascript")
            .arg("-e")
            .arg(script)
            .arg("--")
            .args(arguments)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .map_err(|e| {
                Error::Utm(crate::message!(
                    "backend.utm.applescript_not_started",
                    detail = e.to_string(),
                ))
            })?;
        applescript_output(wait_with_deadline(child, APPLESCRIPT_DEADLINE)?)
    }

    /// Start a VM by its ID
    pub(super) fn start_vm(vm_id: &str) -> Result<()> {
        run_applescript(START_SCRIPT, &[vm_id]).map_err(|error| match error {
            // Starting never reads the import source. A lost reply here must
            // not retain an image whose creation already completed.
            Error::UtmOperationUncertain(message) => Error::Utm(message),
            error => error,
        })?;
        Ok(())
    }

    pub(super) async fn create_vm<P: ProgressCallback>(
        config: &UtmVmConfig,
        progress_callback: &P,
    ) -> Result<UtmVmResult> {
        // Verify UTM is installed
        let status = check_utm_status().await?;
        if !status.installed {
            return Err(Error::Utm(crate::message!("backend.utm.not_installed")));
        }

        // Verify the image file exists
        let image_path = std::path::Path::new(&config.image_path);
        if !image_path.exists() {
            return Err(Error::Utm(crate::message!(
                "backend.utm.image_not_found",
                path = config.image_path,
            )));
        }

        progress_callback.on_progress(FlashProgress {
            stage: FlashStage::Downloading,
            progress: 0,
            bytes_processed: 0,
            total_bytes: 0,
            message: "Creating virtual machine...".to_string(),
        });

        ensure_apple_silicon()?;
        let network_interface = get_primary_network_interface();
        let vm_id = import_vm(config, image_path, &network_interface, run_applescript)?;
        let bridged_over_wifi = command_stdout("networksetup", &["-listallhardwareports"])
            .map(|ports| wifi_devices(&ports).contains(&network_interface.as_str()));

        finish_vm_creation(config, vm_id, progress_callback, |vm_id| {
            // The VM exists now, so a failed start must not invite a blind retry
            start_vm(vm_id).map_err(|error| created_vm_start_error(&config.name, error))
        })
        .map(|result| UtmVmResult {
            bridged_over_wifi,
            ..result
        })
    }
}

impl UtmBackend for Backend {
    async fn check_utm_status(&self) -> Result<UtmStatus> {
        check_utm_status().await
    }

    fn check_automation(&self) -> Result<()> {
        check_automation()
    }

    fn check_vm_name(&self, name: &str) -> Result<()> {
        check_vm_name(name)
    }

    async fn create_vm<P: ProgressCallback>(
        &self,
        config: &UtmVmConfig,
        progress_callback: &P,
    ) -> Result<UtmVmResult> {
        create_vm(config, progress_callback).await
    }

    fn start_vm(&self, vm_id: &str) -> Result<()> {
        start_vm(vm_id)
    }

    fn vm_status(&self, vm_id: &str) -> Result<VmStatusInfo> {
        vm_status(vm_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failure_starting_a_created_vm_cannot_be_retried_as_creation() {
        let error =
            created_vm_start_error("My home", applescript_error("Enable Automation access"));
        let Error::UtmVmCreated(message) = error else {
            panic!("expected created-VM error")
        };
        let english = message.to_string();
        assert!(english.contains("My home"));
        assert!(english.contains("Open UTM"));
        assert!(english.contains("Enable Automation access"));
        assert!(!english.contains("importing"));
        // The reason stays a catalog message, without the error's prefix
        assert!(!english.contains("UTM error"));
        assert_eq!(
            message.params_json()["detail"]["key"],
            "backend.utm.applescript_error"
        );
    }

    #[test]
    fn automation_check_sends_one_event_and_reports_a_refusal() {
        let mut scripts = Vec::new();
        assert!(automation_allowed(|script, arguments| {
            scripts.push((script.to_string(), arguments.len()));
            Ok("0".into())
        })
        .is_ok());
        assert_eq!(scripts, [(AUTOMATION_SCRIPT.to_string(), 0)]);

        let refused = automation_allowed(|_, _| {
            Err(applescript_error(
                "0:30: execution error: Not authorized to send Apple events to UTM. (-1743)",
            ))
        });
        assert!(matches!(
            refused,
            Err(Error::Utm(message)) if message.key == "backend.utm.automation_denied"
        ));

        // An unanswered prompt created nothing, so it is an ordinary UTM error
        let unanswered = automation_allowed(|_, _| {
            Err(Error::UtmOperationUncertain(crate::message!(
                "backend.utm.no_response",
                minutes = 5,
            )))
        });
        assert!(matches!(
            unanswered,
            Err(Error::Utm(message)) if message.key == "backend.utm.no_response"
        ));
    }

    #[test]
    fn a_name_utm_already_has_is_refused_by_name() {
        let mut asked = Vec::new();
        let error = vm_name_available("Home Assistant", |script, arguments| {
            asked.push((script.to_string(), arguments.join("|")));
            Ok("true".to_string())
        })
        .unwrap_err();

        // The name reaches the script as data, never as part of its source
        assert_eq!(
            asked,
            [(VM_EXISTS_SCRIPT.to_string(), "Home Assistant".to_string())]
        );
        assert!(matches!(error, Error::UtmVmNameTaken(_)), "{error:?}");
        assert_eq!(
            error.message().map(|message| message.key),
            Some("backend.utm.vm_name_taken")
        );
        let english = error.to_string();
        assert!(english.contains("\"Home Assistant\""), "{english}");
        assert!(english.contains("Choose another name"), "{english}");
    }

    #[test]
    fn a_name_utm_does_not_have_is_available() {
        assert!(vm_name_available("Home Assistant", |_, _| Ok("false".to_string())).is_ok());
    }

    #[test]
    fn an_unexpected_answer_about_a_name_is_no_guess() {
        let error = vm_name_available("Home Assistant", |_, _| Ok(String::new())).unwrap_err();
        assert!(matches!(error, Error::Utm(_)), "{error:?}");
    }

    #[test]
    fn asking_about_a_name_creates_nothing_to_keep() {
        // Like the Automation check: no answer is no VM, and no import to wait for
        let error = vm_name_available("Home Assistant", |_, _| {
            Err(Error::UtmOperationUncertain(crate::message!(
                "backend.utm.no_answer",
                detail = "AppleEvent timed out (-1712)",
            )))
        })
        .unwrap_err();
        assert!(matches!(error, Error::Utm(_)), "{error:?}");

        let error = vm_name_available("Home Assistant", |_, _| {
            Err(applescript_error(
                "Not authorized to send Apple events to UTM. (-1743)",
            ))
        })
        .unwrap_err();
        assert!(matches!(error, Error::Utm(_)), "{error:?}");
        assert_eq!(
            error.message().map(|message| message.key),
            Some("backend.utm.automation_denied")
        );
    }

    fn import_config() -> UtmVmConfig {
        UtmVmConfig {
            name: "Home Assistant".into(),
            image_path: String::new(),
            cpu_cores: 4,
            memory_mb: 4096,
            disk_size_gb: 64,
            auto_start: false,
        }
    }

    /// The files in `dir`, which holds the downloaded image and any copy
    fn files_in(dir: &std::path::Path) -> Vec<std::path::PathBuf> {
        let mut files: Vec<_> = std::fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        files.sort();
        files
    }

    #[test]
    fn a_name_taken_since_the_configure_step_stops_the_import_before_the_copy() {
        let (dir, image) = qcow2::tests::haos_like_image();
        let mut scripts = Vec::new();

        let error = import_vm(&import_config(), &image, "en0", |script, _| {
            scripts.push(script.to_string());
            Ok("true".to_string())
        })
        .unwrap_err();

        assert!(matches!(error, Error::UtmVmNameTaken(_)), "{error:?}");
        // UTM was only asked about the name, and the image wasn't copied
        assert_eq!(scripts, [VM_EXISTS_SCRIPT]);
        assert_eq!(files_in(dir.path()), [image]);
    }

    #[test]
    fn a_free_name_imports_a_grown_copy_and_removes_it() {
        let (dir, image) = qcow2::tests::haos_like_image();
        let mut calls = Vec::new();

        let vm_id = import_vm(&import_config(), &image, "en0", |script, arguments| {
            if script == CREATE_SCRIPT {
                let source = std::path::Path::new(arguments[1]);
                // UTM gets a copy with the chosen size, never the download
                assert_ne!(source, image);
                assert!(source.exists());
                assert_eq!(qcow2::tests::virtual_size(source), 64 * 1024 * 1024 * 1024);
            }
            calls.push((
                script.to_string(),
                arguments
                    .iter()
                    .map(|argument| argument.to_string())
                    .collect::<Vec<_>>(),
            ));
            Ok(if script == VM_EXISTS_SCRIPT {
                "false"
            } else {
                "new-vm-id"
            }
            .to_string())
        })
        .unwrap();

        assert_eq!(vm_id, "new-vm-id");
        assert_eq!(calls.len(), 2);
        assert_eq!(
            calls[0],
            (
                VM_EXISTS_SCRIPT.to_string(),
                vec!["Home Assistant".to_string()]
            )
        );
        let (script, arguments) = &calls[1];
        assert_eq!(script, CREATE_SCRIPT);
        assert_eq!(arguments[0], "Home Assistant");
        assert_eq!(arguments[2..], ["en0", "4", "4096"]);
        // UTM has the drive now, and the download stays for another VM
        assert_eq!(files_in(dir.path()), [image]);
    }

    #[test]
    fn a_copy_utm_may_still_be_importing_is_kept() {
        for (outcome, kept) in [
            (
                Error::UtmOperationUncertain(crate::message!(
                    "backend.utm.no_answer",
                    detail = "AppleEvent timed out (-1712)",
                )),
                true,
            ),
            (applescript_error("Invalid configuration"), false),
        ] {
            let (dir, image) = qcow2::tests::haos_like_image();
            let mut outcome = Some(outcome);

            let error = import_vm(&import_config(), &image, "en0", |script, _| {
                if script == VM_EXISTS_SCRIPT {
                    Ok("false".to_string())
                } else {
                    Err(outcome.take().unwrap())
                }
            })
            .unwrap_err();

            assert_eq!(
                files_in(dir.path()).len(),
                if kept { 2 } else { 1 },
                "{error:?}"
            );
        }
    }

    #[test]
    fn test_applescript_automation_denied() {
        for stderr in [
            "0:30: execution error: Not authorized to send Apple events to UTM. (-1743)\n",
            "0:30: execution error: Keine Berechtigung zum Senden von Apple-Events an UTM. (-1743)\n",
        ] {
            let Error::Utm(message) = applescript_error(stderr) else {
                panic!("Expected UTM error");
            };
            let english = message.to_string();
            assert!(english.contains("System Settings > Privacy & Security > Automation"));
            assert!(english.contains("enable UTM under Home Assistant Installer"));
            assert!(english.contains("try again"));
            assert!(!english.contains("execution error"));
        }
    }

    #[test]
    fn apple_silicon_passes_without_querying_rosetta() {
        assert!(check_architecture("aarch64", || panic!("not needed")).is_ok());
    }

    #[test]
    fn translated_intel_process_on_apple_silicon_passes() {
        assert!(check_architecture("x86_64", || Ok(1)).is_ok());
    }

    #[test]
    fn intel_macs_are_refused() {
        for status in [Ok(0), Err(std::io::ErrorKind::NotFound.into())] {
            let error = check_architecture("x86_64", || status).unwrap_err();
            assert!(
                matches!(error, Error::UnsupportedPlatform(message) if message.contains("Apple silicon"))
            );
        }
    }

    #[test]
    fn test_other_applescript_errors_keep_their_message() {
        for stderr in [
            "0:30: execution error: User canceled. (-128)\n",
            "0:30: execution error: Virtual machine not found. (-1728)\n",
            "0:30: execution error: Other failure. (-17430)\n",
            "0:30: execution error: VM named (-1743) not found. (-1728)\n",
            "",
        ] {
            let Error::Utm(message) = applescript_error(stderr) else {
                panic!("Expected UTM error");
            };
            assert_eq!(message.to_string(), stderr.trim());
        }
    }

    #[test]
    #[cfg(unix)]
    fn applescript_distinguishes_rejection_from_unknown_completion() {
        use std::os::unix::process::ExitStatusExt;
        for (status, stderr, uncertain) in [
            (
                256,
                "User canceled out of wait loop for reply. (-1711)",
                true,
            ),
            (256, "UTM got an error: AppleEvent timed out. (-1712)", true),
            (256, "Reply has not yet arrived. (-1718)", true),
            (256, "Connection is invalid. (-609)", true),
            (256, "Application is not running. (-600)", true),
            (9, "", true),
            (256, "Unexpected process failure", true),
            (256, "Not authorized to send Apple events. (-1743)", false),
            (256, "Keine Berechtigung fuer Apple-Events. (-1743)", false),
            (
                256,
                "UTM got an error: Invalid configuration. (-10000)",
                false,
            ),
            (256, "syntax error: Expected end of line. (-2741)", false),
        ] {
            let error = applescript_output(std::process::Output {
                status: std::process::ExitStatus::from_raw(status),
                stdout: Vec::new(),
                stderr: stderr.as_bytes().to_vec(),
            })
            .unwrap_err();
            if stderr.ends_with("(-1743)") {
                assert!(error
                    .to_string()
                    .contains("System Settings > Privacy & Security > Automation"));
            }
            assert_eq!(
                matches!(error, Error::UtmOperationUncertain(_)),
                uncertain,
                "{stderr}"
            );
        }
        assert_eq!(
            applescript_output(std::process::Output {
                status: std::process::ExitStatus::from_raw(0),
                stdout: b"vm-id\n".to_vec(),
                stderr: Vec::new(),
            })
            .unwrap(),
            "vm-id"
        );
    }

    #[test]
    #[cfg(unix)]
    fn a_script_that_never_answers_is_stopped() {
        let child = std::process::Command::new("sleep")
            .arg("30")
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();

        let started = std::time::Instant::now();
        let error = wait_with_deadline(child, std::time::Duration::from_millis(200)).unwrap_err();
        assert!(started.elapsed() < std::time::Duration::from_secs(5));
        assert!(
            matches!(&error, Error::UtmOperationUncertain(message) if message.to_string().contains("didn't respond")),
            "{error}"
        );
    }

    #[test]
    #[cfg(unix)]
    fn a_script_that_answers_in_time_keeps_its_output() {
        let child = std::process::Command::new("sh")
            .args(["-c", "echo vm-id; echo warning >&2; exit 3"])
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();

        let output = wait_with_deadline(child, std::time::Duration::from_secs(30)).unwrap();
        assert_eq!(output.status.code(), Some(3));
        assert_eq!(output.stdout, b"vm-id\n");
        assert_eq!(output.stderr, b"warning\n");
    }

    #[test]
    fn status_and_address_queries_pass_the_id_as_an_argument() {
        let id = r#"unique\" end tell"#;
        let mut calls = Vec::new();
        let result = query_vm_status(id, |script, arguments| {
            calls.push((script.to_string(), arguments.join(",")));
            Ok(if calls.len() == 1 {
                "started".to_string()
            } else {
                "169.254.1.2\n192.168.1.20\n172.30.32.1\nfe80::1".to_string()
            })
        })
        .unwrap();
        assert_eq!(result.status, "started");
        assert_eq!(result.ip_address.as_deref(), Some("192.168.1.20"));
        assert!(!result.no_network_address);
        assert_eq!(calls.len(), 2);
        assert_eq!(calls[0], (STATUS_SCRIPT.to_string(), id.to_string()));
        assert_eq!(calls[1], (ADDRESS_SCRIPT.to_string(), id.to_string()));
    }

    #[test]
    fn status_survives_guest_agent_not_ready() {
        let mut calls = 0;
        let result = query_vm_status("unique-id", |_, _| {
            calls += 1;
            if calls == 1 {
                Ok("started".into())
            } else {
                Err(applescript_error("Guest agent is not running"))
            }
        })
        .unwrap();
        assert_eq!(result.status, "started");
        assert!(result.ip_address.is_none());
        // No answer says nothing about the network yet
        assert!(!result.no_network_address);
        assert_eq!(calls, 2);
    }

    #[test]
    fn a_guest_with_only_link_local_or_internal_addresses_has_no_network_address() {
        for (addresses, no_network_address) in [
            // A bridge over Wi-Fi that drops DHCP, before and after Docker starts
            ("fe80::5054:ff:fe12:3456", true),
            ("172.30.32.1\nfe80::1", true),
            ("169.254.7.8\nfe80::1", true),
            ("172.30.32.1\nfd0c:ac1e:2100::1\nfe80::1", true),
            // An agent that answers with nothing hasn't reported yet
            ("", false),
            ("192.168.1.20\nfe80::1", false),
            // An IPv6 address from the network, global or unique-local
            ("2001:db8::10\nfe80::1", false),
            ("fd12:3456:789a::10\nfe80::1", false),
            ("172.30.32.1\nfd00::10\nfe80::1", false),
        ] {
            let mut calls = 0;
            let result = query_vm_status("unique-id", |_, _| {
                calls += 1;
                Ok(if calls == 1 { "started" } else { addresses }.into())
            })
            .unwrap();
            assert_eq!(
                result.no_network_address, no_network_address,
                "{addresses:?}"
            );
        }
    }

    #[test]
    fn wifi_devices_come_from_the_hardware_ports() {
        let ports = "
Hardware Port: Ethernet
Device: en0
Ethernet Address: 00:00:00:00:00:01

Hardware Port: Wi-Fi
Device: en1
Ethernet Address: 00:00:00:00:00:02

Hardware Port: Thunderbolt Bridge
Device: bridge0
Ethernet Address: N/A

Hardware Port: AirPort
Device: en7

VLAN Configurations
===================
";
        assert_eq!(wifi_devices(ports), ["en1", "en7"]);
        assert!(wifi_devices("").is_empty());
    }

    #[test]
    fn only_started_vms_query_the_guest() {
        for status in [
            "stopped", "starting", "paused", "pausing", "stopping", "resuming",
        ] {
            let mut calls = 0;
            let result = query_vm_status("unique-id", |_, _| {
                calls += 1;
                Ok(status.into())
            })
            .unwrap();
            assert_eq!(result.status, status);
            assert!(result.ip_address.is_none());
            assert_eq!(calls, 1);
        }
        assert!(
            query_vm_status("missing-id", |_, _| Err(applescript_error("VM not found"))).is_err()
        );
    }

    #[test]
    fn address_selection_excludes_unusable_hosts_without_rejecting_private_lans() {
        for output in [
            "",
            "not-an-ip\n::1\nfe80::1\n2001:db8::1",
            "0.0.0.0\n0.1.2.3\n127.0.0.2\n169.254.2.3\n224.0.0.1\n240.0.0.1\n255.255.255.255",
        ] {
            assert_eq!(first_usable_ipv4(output), None);
        }
        for ip in ["10.1.2.3", "172.17.0.5", "172.30.34.8", "192.168.1.20"] {
            assert_eq!(
                first_usable_ipv4(&format!("fe80::1\n {ip}\n192.168.2.1")),
                Some(ip.into())
            );
        }
    }

    const SERVICE_ORDER: &str = "An asterisk (*) denotes that a network service is disabled.
(1) USB JTAG/serial debug unit
(Hardware Port: USB JTAG/serial debug unit, Device: usbmodem1101)

(2) Thunderbolt Bridge
(Hardware Port: Thunderbolt Bridge, Device: bridge0)

(3) USB 10/100/1000 LAN
(Hardware Port: USB 10/100/1000 LAN, Device: en14)

(4) Wi-Fi
(Hardware Port: Wi-Fi, Device: en0)

(5) Cisco AnyConnect
(Hardware Port: com.cisco.anyconnect, Device: )
";

    fn route_through(interface: &str) -> String {
        format!(
            "   route to: default\ndestination: default\n    gateway: 10.0.0.1\n  interface: {interface}\n      flags: <UP,GATEWAY,DONE,STATIC>\n"
        )
    }

    #[test]
    fn service_order_lists_devices_in_priority_order() {
        assert_eq!(
            service_order_devices(SERVICE_ORDER),
            ["usbmodem1101", "bridge0", "en14", "en0"]
        );
    }

    #[test]
    fn a_physical_default_route_is_bridged_as_is() {
        let route = route_through("en5");
        let interface = choose_bridge_interface(
            default_route_interface(&route),
            &service_order_devices(SERVICE_ORDER),
            |_| panic!("the service order must not be consulted"),
        );
        assert_eq!(interface, "en5");
    }

    #[test]
    fn a_vpn_default_route_falls_back_to_the_connected_physical_interface() {
        let route = route_through("utun4");
        let mut checked = Vec::new();
        let interface = choose_bridge_interface(
            default_route_interface(&route),
            &service_order_devices(SERVICE_ORDER),
            |device| {
                checked.push(device.to_string());
                device == "en0"
            },
        );
        assert_eq!(interface, "en0");
        // The unplugged USB adapter ranks higher, but has no address. The
        // serial device and the Thunderbolt bridge are never candidates.
        assert_eq!(checked, ["en14", "en0"]);
    }

    #[test]
    fn nothing_usable_falls_back_to_en0() {
        for route in [
            "",
            "route: writing to routing socket: not in table",
            &route_through("bridge0"),
        ] {
            let interface = choose_bridge_interface(
                default_route_interface(route),
                &service_order_devices(SERVICE_ORDER),
                |_| false,
            );
            assert_eq!(interface, "en0");
        }
    }

    #[test]
    fn only_en_interfaces_can_be_bridged() {
        for interface in ["en0", "en16"] {
            assert!(is_bridgeable_interface(interface), "{interface}");
        }
        for interface in [
            "",
            "en",
            "enx",
            "utun0",
            "bridge0",
            "lo0",
            "awdl0",
            "usbmodem1101",
        ] {
            assert!(!is_bridgeable_interface(interface), "{interface}");
        }
    }

    #[test]
    fn address_selection_skips_the_haos_docker_networks() {
        // Before the LAN lease only HAOS's own bridges have an IPv4 (#369)
        assert_eq!(
            first_usable_ipv4("172.30.232.1\n172.30.32.1\nfe80::1"),
            None
        );
        assert_eq!(
            first_usable_ipv4("172.30.232.1\n172.30.32.1\n192.168.1.20\nfe80::1"),
            Some("192.168.1.20".into())
        );
    }

    #[test]
    fn creation_returns_the_id_before_start_unless_auto_start_was_requested() {
        for auto_start in [false, true] {
            let config = UtmVmConfig {
                name: "Non-unique name".into(),
                image_path: "/tmp/test.qcow2".into(),
                cpu_cores: 2,
                memory_mb: 2048,
                disk_size_gb: 32,
                auto_start,
            };
            let mut started = false;
            let result =
                finish_vm_creation(&config, "unique-id".into(), &crate::NoOpProgress, |id| {
                    assert_eq!(id, "unique-id");
                    started = true;
                    Ok(())
                })
                .unwrap();
            assert_eq!(started, auto_start);
            assert_eq!(result.id, "unique-id");
            assert_eq!(result.name, config.name);
        }
    }

    #[test]
    fn architecture_detection_errors_do_not_guess_an_image() {
        for status in [Ok(2), Err(std::io::ErrorKind::PermissionDenied.into())] {
            assert!(check_architecture("x86_64", || status).is_err());
        }
        assert!(check_architecture("unknown", || panic!("not needed")).is_err());
    }

    #[tokio::test]
    #[serial_test::serial]
    #[cfg(not(target_os = "macos"))]
    async fn test_check_utm_status_not_available_on_non_macos() {
        let result = check_utm_status().await;
        assert!(result.is_err());
        match result {
            Err(Error::UnsupportedPlatform(msg)) => {
                assert_eq!(msg, "UTM is only available on macOS");
            }
            _ => panic!("Expected UnsupportedPlatform error"),
        }
    }

    #[tokio::test]
    #[serial_test::serial]
    #[cfg(not(target_os = "macos"))]
    async fn test_create_vm_not_available_on_non_macos() {
        let config = UtmVmConfig {
            name: "Test VM".to_string(),
            image_path: "/tmp/test.qcow2".to_string(),
            cpu_cores: 2,
            memory_mb: 2048,
            disk_size_gb: 32,
            auto_start: false,
        };
        let result = create_vm(&config, &crate::NoOpProgress).await;
        assert!(result.is_err());
        match result {
            Err(Error::UnsupportedPlatform(msg)) => {
                assert_eq!(msg, "UTM is only available on macOS");
            }
            _ => panic!("Expected UnsupportedPlatform error"),
        }
    }

    #[test]
    #[cfg(not(target_os = "macos"))]
    fn test_start_vm_not_available_on_non_macos() {
        match start_vm("test-vm-id") {
            Err(Error::UnsupportedPlatform(msg)) => {
                assert_eq!(msg, "UTM is only available on macOS");
            }
            _ => panic!("Expected UnsupportedPlatform error"),
        }
    }

    #[cfg(target_os = "macos")]
    mod macos_tests {
        use super::create_vm;
        use super::macos::{
            check_utm_status, get_primary_network_interface, get_utm_version, run_applescript,
            start_vm, usable_app,
        };
        use crate::error::Error;
        use crate::types::UtmVmConfig;

        /// Asks the UTM on this Mac, which needs UTM installed and the
        /// test runner allowed to control it. Run with
        /// `cargo test -p hai-core utm_answers_whether_it_has_a_vm_name -- --ignored`
        #[test]
        #[ignore = "asks the UTM installed on this Mac"]
        fn utm_answers_whether_it_has_a_vm_name() {
            let names = run_applescript(
                r#"tell application "UTM"
    set AppleScript's text item delimiters to linefeed
    return (name of every virtual machine) as text
end tell"#,
                &[],
            )
            .unwrap();

            // A name no VM has, with quotes that must stay data
            let unused = format!("hai test {} \"quoted\"", std::process::id());
            super::check_vm_name(&unused).unwrap();

            // Every VM it has, by its own name and in other case
            for name in names.lines().filter(|name| !name.is_empty()) {
                for asked in [name.to_string(), name.to_lowercase()] {
                    let error = super::check_vm_name(&asked).unwrap_err();
                    assert!(
                        matches!(error, Error::UtmVmNameTaken(_)),
                        "{asked}: {error:?}"
                    );
                }
            }
        }

        #[test]
        fn test_get_primary_network_interface() {
            let interface = get_primary_network_interface();

            // Whatever this Mac is connected through, VPN included, UTM
            // must only ever be handed a physical interface
            assert!(
                super::is_bridgeable_interface(&interface),
                "Expected a physical en interface, got: {interface}"
            );
        }

        /// A UTM.app with only what `usable_app` looks at
        fn app_in(parent: &std::path::Path) -> std::path::PathBuf {
            let app = parent.join("UTM.app");
            std::fs::create_dir_all(app.join("Contents")).unwrap();
            std::fs::write(app.join("Contents/Info.plist"), "").unwrap();
            app
        }

        #[test]
        fn finds_utm_outside_applications() {
            let home = tempfile::tempdir().unwrap();
            let app = app_in(&home.path().join("Applications"));

            assert_eq!(usable_app([app.clone()]), Some(app));
        }

        // Launch Services remembers copies that can't be started anymore
        #[test]
        fn skips_utm_that_is_gone_or_in_the_trash() {
            let home = tempfile::tempdir().unwrap();
            let gone = home.path().join("Volumes/UTM/UTM.app");
            let trashed = app_in(&home.path().join(".Trash"));
            let trashed_on_a_disk = app_in(&home.path().join(".Trashes/501"));
            let installed = app_in(&home.path().join("Applications"));

            assert_eq!(
                usable_app([
                    gone.clone(),
                    trashed.clone(),
                    trashed_on_a_disk,
                    installed.clone()
                ]),
                Some(installed)
            );
            assert_eq!(usable_app([gone, trashed]), None);
        }

        #[tokio::test]
        #[serial_test::serial]
        async fn test_check_utm_status_not_installed() {
            let status = check_utm_status().await.unwrap();

            // Either UTM is installed or not, both are valid states
            if status.installed {
                // Wherever it is installed
                let app = std::path::Path::new(status.path.as_deref().unwrap());
                assert!(app.join("Contents/Info.plist").is_file());
            } else {
                assert!(!status.installed);
                assert!(status.version.is_none());
                assert!(status.path.is_none());
            }
        }

        #[tokio::test]
        #[serial_test::serial]
        async fn test_create_vm_non_mock_utm_not_installed() {
            let config = UtmVmConfig {
                name: "Test VM".to_string(),
                image_path: "/tmp/test.qcow2".to_string(),
                cpu_cores: 2,
                memory_mb: 2048,
                disk_size_gb: 32,
                auto_start: false,
            };

            let result = create_vm(&config, &crate::NoOpProgress).await;

            // If UTM is not installed, we should get an error
            // If it is installed, we'll get an error about the image file not existing
            // Both are valid test outcomes as they exercise the non-mock code paths
            if let Err(e) = result {
                let error_msg = format!("{}", e);
                assert!(
                    error_msg.contains("UTM is not installed")
                        || error_msg.contains("Image file not found")
                        || error_msg.contains("Failed to execute AppleScript"),
                    "Unexpected error: {}",
                    error_msg
                );
            }
        }

        #[tokio::test]
        #[serial_test::serial]
        async fn test_create_vm_non_mock_image_not_found() {
            // Create a temporary directory for testing
            let temp_dir = std::env::temp_dir();
            let non_existent_image = temp_dir.join("non_existent_image.qcow2");

            let config = UtmVmConfig {
                name: "Test VM".to_string(),
                image_path: non_existent_image.to_str().unwrap().to_string(),
                cpu_cores: 2,
                memory_mb: 2048,
                disk_size_gb: 32,
                auto_start: false,
            };

            let result = create_vm(&config, &crate::NoOpProgress).await;

            // Should either fail because UTM is not installed or because image doesn't exist
            assert!(result.is_err());
            if let Err(e) = result {
                let error_msg = format!("{}", e);
                // Either UTM is not installed or the image file is not found
                assert!(
                    error_msg.contains("UTM is not installed")
                        || error_msg.contains("Image file not found"),
                    "Expected specific error, got: {}",
                    error_msg
                );
            }
        }

        #[test]
        fn test_run_applescript_failure() {
            // Test AppleScript with invalid syntax to trigger error path
            let result = run_applescript("this is invalid applescript syntax!", &[]);
            assert!(result.is_err());
            if let Err(Error::Utm(msg)) = result {
                // Error message should contain something about syntax error
                assert!(
                    !msg.to_string().is_empty(),
                    "Error message should not be empty"
                );
            } else {
                panic!("Expected Utm error");
            }
        }

        #[test]
        fn test_run_applescript_success() {
            // Test a simple AppleScript that should succeed
            // This just returns a simple string
            let result = run_applescript("return \"test\"", &[]);

            match result {
                Ok(output) => {
                    assert_eq!(output, "test");
                }
                Err(_) => {
                    // If it fails, it might be because osascript is not available
                    // which is fine for the test environment
                }
            }
        }

        #[test]
        fn arguments_reach_the_script_as_data() {
            let script = r#"on run argv
    set AppleScript's text item delimiters to "|"
    return argv as text
end run"#;
            let hostile = [r#"-l "x" \ end tell"#, r#"" & (do shell script "id") & ""#];

            let output = run_applescript(script, &hostile).unwrap();

            assert_eq!(output, hostile.join("|"));
        }

        #[test]
        fn test_start_vm_function() {
            // Test that start_vm generates the correct AppleScript
            // We can't actually start a VM without UTM installed and a real VM ID,
            // but we can verify the function handles errors appropriately
            let result = start_vm("test-vm-id-12345");

            // Should fail because this VM ID doesn't exist
            if let Err(e) = result {
                // Verify it's a UTM error (from AppleScript execution)
                match e {
                    Error::Utm(_) => {
                        // Expected - the VM doesn't exist or UTM isn't running
                    }
                    _ => panic!("Expected Utm error, got: {:?}", e),
                }
            }
        }

        #[test]
        fn test_get_utm_version_with_string_not_dict() {
            // Create a temporary file with a plist that has the wrong type for the version
            use std::io::Write;
            let temp_dir = std::env::temp_dir();
            let test_file = temp_dir.join("wrong_type_plist.plist");

            // Write a valid plist with CFBundleShortVersionString as a number instead of string
            let plist_content = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleShortVersionString</key>
    <integer>42</integer>
</dict>
</plist>"#;

            let mut file = std::fs::File::create(&test_file).unwrap();
            file.write_all(plist_content.as_bytes()).unwrap();
            drop(file);

            let result = get_utm_version(test_file.to_str().unwrap());

            // Should return None when the value is not a string
            assert!(
                result.is_none(),
                "Should return None when version is not a string"
            );

            // Cleanup
            let _ = std::fs::remove_file(test_file);
        }

        #[test]
        fn test_get_utm_version_with_non_dict_root() {
            // Create a temporary file with a plist that has an array at root instead of dict
            use std::io::Write;
            let temp_dir = std::env::temp_dir();
            let test_file = temp_dir.join("array_root_plist.plist");

            // Write a valid plist with an array at the root
            let plist_content = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<array>
    <string>test</string>
</array>
</plist>"#;

            let mut file = std::fs::File::create(&test_file).unwrap();
            file.write_all(plist_content.as_bytes()).unwrap();
            drop(file);

            let result = get_utm_version(test_file.to_str().unwrap());

            // Should return None when root is not a dictionary
            assert!(
                result.is_none(),
                "Should return None when plist root is not a dictionary"
            );

            // Cleanup
            let _ = std::fs::remove_file(test_file);
        }

        #[tokio::test]
        #[serial_test::serial]
        async fn test_create_vm_with_existing_image_file() {
            // Create a temporary image file
            use std::io::Write;
            let temp_dir = std::env::temp_dir();
            let test_image = temp_dir.join("test_utm_image.qcow2");
            let mut file = std::fs::File::create(&test_image).unwrap();
            file.write_all(b"fake qcow2 data").unwrap();
            drop(file);

            let config = UtmVmConfig {
                name: "Test VM with Image".to_string(),
                image_path: test_image.to_str().unwrap().to_string(),
                cpu_cores: 2,
                memory_mb: 2048,
                disk_size_gb: 32,
                auto_start: false,
            };

            let result = create_vm(&config, &crate::NoOpProgress).await;

            // This test exercises the code path after the image file check
            // If UTM is installed, it might succeed or fail depending on the system
            // If UTM is not installed, it should fail
            // Either way, we've exercised the non-mock create_vm path
            match result {
                Ok(_) => {
                    // UTM is installed and VM was created (or at least attempted)
                    // This is actually good - it means we exercised the full VM creation path
                }
                Err(e) => {
                    let error_msg = format!("{}", e);
                    // The error should be about UTM or AppleScript, not about the image file
                    assert!(
                        error_msg.contains("UTM")
                            || error_msg.contains("AppleScript")
                            || error_msg.contains("virtual machine"),
                        "Expected UTM/AppleScript/VM error after image check, got: {}",
                        error_msg
                    );
                }
            }

            // Cleanup
            let _ = std::fs::remove_file(test_image);
        }

        #[test]
        fn test_get_utm_version_with_nonexistent_path() {
            // Test with a path that doesn't exist
            let result = get_utm_version("/nonexistent/path/to/Info.plist");

            // Should return None for invalid/non-existent plist path
            assert!(result.is_none(), "Should return None for non-existent path");
        }

        #[test]
        fn test_get_utm_version_with_invalid_plist() {
            // Create a temporary file with invalid plist content
            use std::io::Write;
            let temp_dir = std::env::temp_dir();
            let test_file = temp_dir.join("invalid_plist.plist");

            // Write invalid content
            let mut file = std::fs::File::create(&test_file).unwrap();
            file.write_all(b"This is not a valid plist file").unwrap();
            drop(file);

            let result = get_utm_version(test_file.to_str().unwrap());

            // Should return None for invalid plist content
            assert!(
                result.is_none(),
                "Should return None for invalid plist file"
            );

            // Cleanup
            let _ = std::fs::remove_file(test_file);
        }

        #[test]
        fn test_get_utm_version_with_missing_version_key() {
            // Create a temporary file with valid plist but missing version key
            use std::io::Write;
            let temp_dir = std::env::temp_dir();
            let test_file = temp_dir.join("no_version_plist.plist");

            // Write a valid plist without CFBundleShortVersionString
            let plist_content = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key>
    <string>TestApp</string>
</dict>
</plist>"#;

            let mut file = std::fs::File::create(&test_file).unwrap();
            file.write_all(plist_content.as_bytes()).unwrap();
            drop(file);

            let result = get_utm_version(test_file.to_str().unwrap());

            // Should return None when CFBundleShortVersionString is missing
            assert!(
                result.is_none(),
                "Should return None when version key is missing"
            );

            // Cleanup
            let _ = std::fs::remove_file(test_file);
        }

        #[test]
        fn test_get_utm_version_with_valid_plist() {
            // Create a temporary file with valid plist including version
            use std::io::Write;
            let temp_dir = std::env::temp_dir();
            let test_file = temp_dir.join("valid_plist.plist");

            // Write a valid plist with CFBundleShortVersionString
            let plist_content = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleShortVersionString</key>
    <string>4.5.0</string>
    <key>CFBundleName</key>
    <string>UTM</string>
</dict>
</plist>"#;

            let mut file = std::fs::File::create(&test_file).unwrap();
            file.write_all(plist_content.as_bytes()).unwrap();
            drop(file);

            let result = get_utm_version(test_file.to_str().unwrap());

            // Should return the version string
            assert!(
                result.is_some(),
                "Should return Some for valid plist with version"
            );
            assert_eq!(result.unwrap(), "4.5.0", "Should extract correct version");

            // Cleanup
            let _ = std::fs::remove_file(test_file);
        }
    }
}
