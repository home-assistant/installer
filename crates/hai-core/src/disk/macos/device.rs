//! macOS block device enumeration via `diskutil`.

use crate::disk::macos_safety::{self, DiskInfo as DiskUtilInfo};
use crate::disk::{find_vendor, mentions_sd_card, normalize_serial};
use crate::error::{Error, Result};
use crate::types::{BlockDevice, DeviceType, HiddenDrive};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::process::Command;

#[derive(Debug, Deserialize)]
struct DiskUtilList {
    #[serde(rename = "AllDisksAndPartitions")]
    all_disks_and_partitions: Vec<DiskEntry>,
}

#[derive(Debug, Deserialize)]
struct DiskEntry {
    #[serde(rename = "DeviceIdentifier")]
    device_identifier: String,
    #[serde(rename = "Size", default)]
    _size: u64,
    #[serde(rename = "Content", default)]
    _content: Option<String>,
    /// A disk without a partition map is itself a volume.
    #[serde(rename = "VolumeName", default)]
    volume_name: Option<String>,
    #[serde(rename = "MountPoint", default)]
    mount_point: Option<String>,
    #[serde(rename = "Partitions", default)]
    partitions: Vec<PartitionEntry>,
    /// On an APFS container, the partitions it lives on.
    #[serde(rename = "APFSPhysicalStores", default)]
    apfs_physical_stores: Vec<PhysicalStore>,
    #[serde(rename = "APFSVolumes", default)]
    apfs_volumes: Vec<PartitionEntry>,
}

/// A partition, or an APFS volume in a container.
#[derive(Debug, Deserialize)]
struct PartitionEntry {
    #[serde(rename = "DeviceIdentifier")]
    device_identifier: String,
    #[serde(rename = "Size", default)]
    _size: u64,
    #[serde(rename = "VolumeName", default)]
    volume_name: Option<String>,
    #[serde(rename = "MountPoint", default)]
    mount_point: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PhysicalStore {
    #[serde(rename = "DeviceIdentifier")]
    device_identifier: String,
}

/// The name Finder shows, for a volume it shows: one that is mounted, but
/// not one of the system's own volumes it keeps out of sight.
fn mounted_name<'a>(
    volume_name: &'a Option<String>,
    mount_point: &Option<String>,
) -> Option<&'a str> {
    mount_point
        .as_deref()
        .filter(|mount| !mount.is_empty() && !mount.starts_with("/System/Volumes/"))?;
    volume_name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
}

/// The mounted volume names on each whole disk, by its identifier ("disk4").
/// APFS volumes are listed on a synthesized container disk, so they are
/// credited to the disk holding the container's physical store: a partition
/// ("disk4s2"), or the whole disk when it has no partition map ("disk4").
fn volume_names(disks: &[DiskEntry]) -> HashMap<String, Vec<String>> {
    let whole_disk_of: HashMap<&str, &str> = disks
        .iter()
        .flat_map(|disk| {
            let whole = disk.device_identifier.as_str();
            std::iter::once(whole)
                .chain(
                    disk.partitions
                        .iter()
                        .map(|partition| partition.device_identifier.as_str()),
                )
                .map(move |store| (store, whole))
        })
        .collect();
    let mut names: HashMap<String, Vec<String>> = HashMap::new();
    let mut add = |disk: &str, volume_name: &Option<String>, mount_point: &Option<String>| {
        if let Some(name) = mounted_name(volume_name, mount_point) {
            let list = names.entry(disk.to_string()).or_default();
            if !list.iter().any(|known| known == name) {
                list.push(name.to_string());
            }
        }
    };
    for disk in disks {
        add(
            &disk.device_identifier,
            &disk.volume_name,
            &disk.mount_point,
        );
        for partition in &disk.partitions {
            add(
                &disk.device_identifier,
                &partition.volume_name,
                &partition.mount_point,
            );
        }
        for store in &disk.apfs_physical_stores {
            let Some(owner) = whole_disk_of.get(store.device_identifier.as_str()) else {
                continue;
            };
            for volume in &disk.apfs_volumes {
                add(owner, &volume.volume_name, &volume.mount_point);
            }
        }
    }
    names
}

fn disk_info(device: &str) -> Result<DiskUtilInfo> {
    let output = Command::new("diskutil")
        .args(["info", "-plist", device])
        .output()?;
    if !output.status.success() {
        return Err(Error::DeviceNotFound(format!(
            "Cannot inspect {device}: {}",
            String::from_utf8_lossy(&output.stderr)
        )));
    }
    plist::from_bytes(&output.stdout).map_err(|e| Error::InvalidConfig(e.to_string()))
}

fn system_disks() -> Result<HashSet<String>> {
    let mut mounts = vec!["/"];
    if Path::new("/System/Volumes/Data").try_exists()? {
        mounts.push("/System/Volumes/Data");
    }
    macos_safety::system_disks(&mounts, disk_info)
}

/// This gate also runs in the writer, before unmounting or requesting access.
pub(super) fn validate_flash_target(device_id: &str) -> Result<()> {
    let not_whole_disk =
        || Error::PermissionDenied(crate::message!("backend.disk.not_whole_disk_device"));
    let disk_id = device_id
        .strip_prefix("/dev/disk")
        .ok_or_else(not_whole_disk)?;
    if disk_id.is_empty() || !disk_id.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(not_whole_disk());
    }
    let system_disks = system_disks()?;
    let disk: DiskUtilInfo = disk_info(device_id)?;
    if device_id != format!("/dev/{}", disk.device_identifier) {
        return Err(Error::PermissionDenied(crate::message!(
            "backend.disk.inconsistent_identity"
        )));
    }
    disk.validate_target(&system_disks)
}

pub async fn list_devices() -> Result<Vec<BlockDevice>> {
    list_devices_sync()
}

pub(super) fn list_devices_sync() -> Result<Vec<BlockDevice>> {
    Ok(scan()?.0)
}

/// The listed disks, and the disks left out, such as the system disk and
/// fixed disks, from one scan.
pub async fn scan_drives() -> Result<(Vec<BlockDevice>, Vec<HiddenDrive>)> {
    scan()
}

fn scan() -> Result<(Vec<BlockDevice>, Vec<HiddenDrive>)> {
    let system_disks = system_disks()?;
    // Get list of all disks using diskutil
    let output = Command::new("diskutil")
        .args(["list", "-plist"])
        .output()
        .map_err(Error::Io)?;

    if !output.status.success() {
        return Err(Error::DeviceNotFound(format!(
            "diskutil failed: {}",
            String::from_utf8_lossy(&output.stderr)
        )));
    }

    let disk_list: DiskUtilList =
        plist::from_bytes(&output.stdout).map_err(|e| Error::InvalidConfig(e.to_string()))?;

    let (mut devices, hidden) = devices_from_list(disk_list, &system_disks, disk_info);
    // Only storage-characteristic serials are used, never the host or a USB
    // hub's serial, nor a UUID that flashing would overwrite. A failure must
    // not look like "no serial": the recheck before writing would then report
    // a changed drive that never changed.
    let serials = storage_serials()?;
    for device in &mut devices {
        device.serial = serials.get(device.id.trim_start_matches("/dev/")).cloned();
    }
    let hidden = hidden
        .into_iter()
        .map(|(disk, without_serial)| match serials.get(&disk) {
            Some(serial) => HiddenDrive::Serial(serial.clone()),
            None => without_serial,
        })
        .collect();
    Ok((devices, hidden))
}

fn storage_serials() -> Result<HashMap<String, String>> {
    let output = Command::new("ioreg")
        // SCSI drivers may publish the serial above IOBlockStorageDevice.
        .args([
            "-a",
            "-l",
            "-r",
            "-k",
            "Device Characteristics",
            "-p",
            "IOService",
        ])
        .output()?;
    if !output.status.success() {
        return Err(serials_unavailable());
    }
    serials_from_ioreg(&output.stdout)
}

fn serials_unavailable() -> Error {
    Error::InvalidConfig("Could not read the drive serial numbers from the system.".into())
}

fn serials_from_ioreg(output: &[u8]) -> Result<HashMap<String, String>> {
    let roots: Vec<plist::Value> = plist::from_bytes(output).map_err(|_| serials_unavailable())?;
    let mut serials = HashMap::new();
    for root in roots {
        collect_serials(&root, None, &mut serials);
    }
    Ok(serials)
}

fn collect_serials(
    node: &plist::Value,
    inherited: Option<&String>,
    serials: &mut HashMap<String, String>,
) {
    let Some(properties) = node.as_dictionary() else {
        return;
    };
    let serial = properties
        .get("Device Characteristics")
        .and_then(plist::Value::as_dictionary)
        .and_then(|characteristics| characteristics.get("Serial Number"))
        .and_then(plist::Value::as_string);
    // Normalize before inheriting: a blank serial on a middle node must not
    // hide the real one reported further up
    let serial = normalize_serial(serial);
    let serial = serial.as_ref().or(inherited);
    if properties.get("Whole").and_then(plist::Value::as_boolean) == Some(true) {
        if let (Some(name), Some(serial)) = (
            properties.get("BSD Name").and_then(plist::Value::as_string),
            serial,
        ) {
            serials.insert(name.to_string(), serial.clone());
        }
    }
    if let Some(children) = properties
        .get("IORegistryEntryChildren")
        .and_then(plist::Value::as_array)
    {
        for child in children {
            collect_serials(child, serial, serials);
        }
    }
}

/// The disks that can be offered, and the identifiers of the physical whole
/// disks the gate leaves out, such as the system disk: a twin among those
/// still makes a serial shared. So does a disk that couldn't be inspected,
/// since it may be one. APFS containers inherit the serial of the disk they
/// live on, so they would make every APFS stick look shared with itself.
/// Each left-out disk comes with what it counts as if it reports no serial.
fn devices_from_list(
    disk_list: DiskUtilList,
    system_disks: &HashSet<String>,
    mut info: impl FnMut(&str) -> Result<DiskUtilInfo>,
) -> (Vec<BlockDevice>, Vec<(String, HiddenDrive)>) {
    let mut devices = Vec::new();
    let mut volumes = volume_names(&disk_list.all_disks_and_partitions);
    let mut hidden = Vec::new();

    // Get detailed info for each whole disk (not partitions)
    for disk in disk_list.all_disks_and_partitions {
        let disk_info = match info(&disk.device_identifier) {
            Ok(info) => info,
            Err(_) => {
                hidden.push((disk.device_identifier, HiddenDrive::Unknown));
                continue;
            }
        };
        if disk_info.validate_target(system_disks).is_err() {
            if disk_info.is_physical_whole_disk() {
                let (vendor, model) =
                    parse_media_name(&listed_name(&disk_info, &disk.device_identifier));
                hidden.push((
                    disk.device_identifier,
                    HiddenDrive::NoSerial {
                        size: Some(disk_info.size).filter(|&size| size > 0),
                        model,
                        vendor,
                    },
                ));
            } else if disk_info.whole_disk && disk_info.virtual_or_physical.is_none() {
                // Not said to be physical or virtual: it may be a physical
                // disk, so it counts, by its serial if it reports one
                hidden.push((disk.device_identifier, HiddenDrive::Unknown));
            }
            continue;
        }

        // `Internal` is deliberately not consulted: a built-in SD slot is
        // internal yet holds removable media, and external USB SSDs report
        // fixed media but are ejectable.
        let removable = disk_info.removable || disk_info.removable_media || disk_info.ejectable;

        // Determine device type based on bus protocol and other properties
        let device_type = determine_device_type(&disk_info);

        // Build the device name
        let name = listed_name(&disk_info, &disk.device_identifier);

        // Extract vendor and model from media name if possible
        let (vendor, model) = parse_media_name(&name);

        let device_path = disk_info
            .device_node
            .unwrap_or_else(|| format!("/dev/{}", disk.device_identifier));

        devices.push(BlockDevice {
            id: device_path,
            name,
            size: disk_info.size,
            device_type,
            removable,
            model,
            vendor,
            serial: None,
            volumes: volumes.remove(&disk.device_identifier).unwrap_or_default(),
        });
    }

    (devices, hidden)
}

pub(super) fn determine_device_type(info: &DiskUtilInfo) -> DeviceType {
    let bus = info.bus_protocol.as_deref().unwrap_or("");
    let media = info.media_type.as_deref().unwrap_or("");

    // Check for SD card
    if mentions_sd_card(media)
        || info
            .media_name
            .as_deref()
            .map(mentions_sd_card)
            .unwrap_or(false)
    {
        return DeviceType::SdCard;
    }

    // Check bus protocol
    match bus {
        "USB" => DeviceType::UsbDrive,
        "PCI-Express" | "PCI" => {
            if info.solid_state {
                DeviceType::Nvme
            } else {
                DeviceType::Ssd
            }
        }
        "SATA" => {
            if info.solid_state {
                DeviceType::Ssd
            } else {
                DeviceType::Hdd
            }
        }
        _ => {
            if info.solid_state {
                DeviceType::Ssd
            } else {
                DeviceType::Unknown
            }
        }
    }
}

/// The name a disk is listed under.
fn listed_name(disk_info: &DiskUtilInfo, identifier: &str) -> String {
    disk_info
        .media_name
        .clone()
        .or(disk_info.io_registry_entry_name.clone())
        .unwrap_or_else(|| identifier.to_string())
}

pub(crate) fn parse_media_name(name: &str) -> (Option<String>, Option<String>) {
    // Common vendor prefixes
    let vendors = [
        "SanDisk",
        "Samsung",
        "Kingston",
        "Lexar",
        "PNY",
        "Transcend",
        "Sony",
        "Toshiba",
        "Western Digital",
        "WD",
        "Seagate",
        "Crucial",
        "Micron",
    ];

    for vendor in vendors {
        if let Some(found) = find_vendor(name, vendor) {
            // Remove the vendor from the name (case-insensitive)
            let model = format!("{}{}", &name[..found.start], &name[found.end..])
                .trim()
                .trim_start_matches(&[' ', '-', '_'][..])
                .to_string();
            return (
                Some(vendor.to_string()),
                if model.is_empty() { None } else { Some(model) },
            );
        }
    }

    (None, Some(name.to_string()))
}

#[cfg(test)]
mod tests {
    #[test]
    fn storage_serial_follows_only_its_own_whole_media() {
        let tree: plist::Value = plist::from_bytes(br#"<plist version="1.0"><dict>
          <key>IORegistryEntryChildren</key><array>
            <dict><key>Device Characteristics</key><dict><key>Serial Number</key><string> STICK-A </string></dict>
              <key>IORegistryEntryChildren</key><array><dict>
                <key>BSD Name</key><string>disk2</string><key>Whole</key><true/>
                <key>UUID</key><string>changes-when-flashed</string>
                <key>IORegistryEntryChildren</key><array><dict>
                  <key>BSD Name</key><string>disk2s1</string><key>Whole</key><false/>
                </dict></array>
              </dict></array>
            </dict>
            <dict><key>BSD Name</key><string>disk3</string><key>Whole</key><true/>
              <key>UUID</key><string>not-a-hardware-serial</string>
            </dict>
            <dict><key>Device Characteristics</key><dict><key>Serial Number</key><string>STICK-B</string></dict>
              <key>IORegistryEntryChildren</key><array><dict>
                <key>BSD Name</key><string>disk4</string><key>Whole</key><true/>
              </dict></array>
            </dict>
          </array>
        </dict></plist>"#).unwrap();
        let mut serials = std::collections::HashMap::new();
        super::collect_serials(&tree, None, &mut serials);
        assert_eq!(serials.len(), 2);
        assert_eq!(serials["disk2"], "STICK-A");
        assert_eq!(serials["disk4"], "STICK-B");
    }

    #[test]
    fn blank_serial_on_a_middle_node_keeps_the_inherited_one() {
        let tree: plist::Value = plist::from_bytes(br#"<plist version="1.0"><dict>
          <key>Device Characteristics</key><dict><key>Serial Number</key><string>ABC123</string></dict>
          <key>IORegistryEntryChildren</key><array><dict>
            <key>Device Characteristics</key><dict><key>Serial Number</key><string>   </string></dict>
            <key>IORegistryEntryChildren</key><array><dict>
              <key>BSD Name</key><string>disk4</string><key>Whole</key><true/>
            </dict></array>
          </dict></array>
        </dict></plist>"#).unwrap();
        let mut serials = std::collections::HashMap::new();
        super::collect_serials(&tree, None, &mut serials);
        assert_eq!(serials["disk4"], "ABC123");
    }

    #[test]
    fn unreadable_ioreg_output_is_an_error_not_missing_serials() {
        assert!(super::serials_from_ioreg(b"not a plist").is_err());
        let serials = super::serials_from_ioreg(br#"<plist version="1.0"><array><dict>
          <key>Device Characteristics</key><dict><key>Serial Number</key><string>STICK-A</string></dict>
          <key>IORegistryEntryChildren</key><array><dict>
            <key>BSD Name</key><string>disk2</string><key>Whole</key><true/>
          </dict></array>
        </dict></array></plist>"#)
        .unwrap();
        assert_eq!(serials["disk2"], "STICK-A");
    }

    use super::{
        determine_device_type, devices_from_list, parse_media_name, validate_flash_target,
        volume_names, DiskUtilInfo, DiskUtilList,
    };
    use crate::types::HiddenDrive;

    #[test]
    fn volume_names_are_the_mounted_ones_finder_shows() {
        let list: DiskUtilList = plist::from_bytes(
            br#"<plist version="1.0"><dict><key>AllDisksAndPartitions</key><array>
              <dict><key>DeviceIdentifier</key><string>disk4</string>
                <key>Partitions</key><array>
                  <dict><key>DeviceIdentifier</key><string>disk4s1</string>
                    <key>VolumeName</key><string>EFI</string></dict>
                  <dict><key>DeviceIdentifier</key><string>disk4s2</string>
                    <key>MountPoint</key><string>/Volumes/T7 Shield</string>
                    <key>VolumeName</key><string>T7 Shield</string></dict>
                  <dict><key>DeviceIdentifier</key><string>disk4s3</string>
                    <key>Content</key><string>Apple_APFS</string></dict>
                </array></dict>
              <dict><key>DeviceIdentifier</key><string>disk5</string>
                <key>APFSPhysicalStores</key><array><dict>
                  <key>DeviceIdentifier</key><string>disk4s3</string></dict></array>
                <key>APFSVolumes</key><array>
                  <dict><key>DeviceIdentifier</key><string>disk5s1</string>
                    <key>MountPoint</key><string>/Volumes/Backup</string>
                    <key>VolumeName</key><string>Backup</string></dict>
                  <dict><key>DeviceIdentifier</key><string>disk5s2</string>
                    <key>VolumeName</key><string>Not mounted</string></dict>
                  <dict><key>DeviceIdentifier</key><string>disk5s4</string>
                    <key>MountPoint</key><string>/System/Volumes/Preboot</string>
                    <key>VolumeName</key><string>Preboot</string></dict>
                  <dict><key>DeviceIdentifier</key><string>disk5s3</string>
                    <key>MountPoint</key><string>/Volumes/T7 Shield 1</string>
                    <key>VolumeName</key><string>T7 Shield</string></dict>
                </array></dict>
              <dict><key>DeviceIdentifier</key><string>disk6</string>
                <key>Content</key><string>DOS_FAT_32</string>
                <key>MountPoint</key><string>/Volumes/NO NAME</string>
                <key>VolumeName</key><string>NO NAME</string></dict>
              <dict><key>DeviceIdentifier</key><string>disk7</string>
                <key>Partitions</key><array>
                  <dict><key>DeviceIdentifier</key><string>disk7s1</string>
                    <key>MountPoint</key><string>/Volumes/Untitled</string>
                    <key>VolumeName</key><string>  </string></dict>
                </array></dict>
              <dict><key>DeviceIdentifier</key><string>disk9</string>
                <key>Content</key><string>Apple_APFS</string></dict>
              <dict><key>DeviceIdentifier</key><string>disk10</string>
                <key>APFSPhysicalStores</key><array><dict>
                  <key>DeviceIdentifier</key><string>disk9</string></dict></array>
                <key>APFSVolumes</key><array>
                  <dict><key>DeviceIdentifier</key><string>disk10s1</string>
                    <key>MountPoint</key><string>/Volumes/Archive</string>
                    <key>VolumeName</key><string>Archive</string></dict>
                </array></dict>
              <dict><key>DeviceIdentifier</key><string>disk8</string>
                <key>APFSPhysicalStores</key><array><dict>
                  <key>DeviceIdentifier</key><string>disk99s2</string></dict></array>
                <key>APFSVolumes</key><array>
                  <dict><key>DeviceIdentifier</key><string>disk8s1</string>
                    <key>MountPoint</key><string>/Volumes/Orphan</string>
                    <key>VolumeName</key><string>Orphan</string></dict>
                </array></dict>
            </array></dict></plist>"#,
        )
        .unwrap();
        let names = volume_names(&list.all_disks_and_partitions);
        assert_eq!(names["disk4"], ["T7 Shield", "Backup"]);
        assert_eq!(names["disk6"], ["NO NAME"]);
        // APFS can take a whole disk, without a partition map
        assert_eq!(names["disk9"], ["Archive"]);
        // Neither a blank name nor a container whose store isn't listed
        assert_eq!(names.len(), 3, "{names:?}");
    }

    #[test]
    #[ignore = "reads the disks of this Mac"]
    fn parses_the_volumes_of_live_diskutil_output() {
        let output = std::process::Command::new("diskutil")
            .args(["list", "-plist"])
            .output()
            .unwrap();
        assert!(output.status.success());
        let list: DiskUtilList = plist::from_bytes(&output.stdout).unwrap();
        let names = volume_names(&list.all_disks_and_partitions);
        println!("{names:#?}");
        // Credited to whole disks only, never to an APFS container
        for disk in names.keys() {
            let entry = list
                .all_disks_and_partitions
                .iter()
                .find(|entry| entry.device_identifier == *disk)
                .unwrap();
            assert!(entry.apfs_physical_stores.is_empty(), "{disk}");
        }
    }
    use crate::types::DeviceType;
    use std::collections::HashSet;

    #[test]
    fn enumeration_filters_virtual_and_system_disks_with_the_backend_gate() {
        for system_disks in [HashSet::new(), HashSet::from(["disk2".into()])] {
            let list: DiskUtilList =
                plist::from_bytes(include_bytes!("fixtures/list.plist")).unwrap();
            let (devices, hidden) = devices_from_list(list, &system_disks, |device| {
                let xml = match device {
                    "disk2" => include_str!("fixtures/usb-disk.plist"),
                    "disk3" => include_str!("fixtures/apfs-container.plist"),
                    "disk4" => include_str!("fixtures/disk-image.plist"),
                    "disk5" => return Err(crate::error::Error::DeviceNotFound(device.into())),
                    _ => panic!("unexpected device {device}"),
                };
                Ok(plist::from_bytes(xml.as_bytes()).unwrap())
            });
            // The APFS container and the disk image are not physical disks,
            // so they aren't hidden. disk5 couldn't be inspected, so it is.
            let hidden_ids: Vec<_> = hidden.iter().map(|(id, _)| id.as_str()).collect();
            if system_disks.is_empty() {
                assert_eq!(devices.len(), 1);
                assert_eq!(devices[0].id, "/dev/disk2");
                assert_eq!(devices[0].volumes, ["Macintosh HD"]);
                assert_eq!(hidden_ids, ["disk5"]);
            } else {
                assert!(devices.is_empty());
                assert_eq!(hidden_ids, ["disk2", "disk5"]);
                // Without a serial, the left-out disk2 is known by what it
                // would be listed as
                assert!(matches!(
                    &hidden[0].1,
                    HiddenDrive::NoSerial {
                        size: Some(500_000_000_000),
                        ..
                    }
                ));
            }
            // disk5 couldn't be inspected, so it may be anything
            assert_eq!(hidden.last().unwrap().1, HiddenDrive::Unknown);
        }
    }

    #[test]
    fn counts_a_whole_disk_not_said_to_be_physical_or_virtual() {
        let list: DiskUtilList = plist::from_bytes(include_bytes!("fixtures/list.plist")).unwrap();
        // diskutil left out VirtualOrPhysical for every disk, and called them
        // whole disks. A disk image says it is virtual and is left out.
        let (devices, hidden) = devices_from_list(list, &HashSet::new(), |device| {
            Ok(DiskUtilInfo {
                device_identifier: device.into(),
                whole_disk: true,
                virtual_or_physical: (device == "disk4").then(|| "Virtual".into()),
                ..Default::default()
            })
        });
        assert!(devices.is_empty());
        assert!(!hidden.is_empty());
        for (id, drive) in &hidden {
            assert_ne!(id, "disk4");
            assert_eq!(*drive, HiddenDrive::Unknown);
        }
    }

    #[test]
    fn parses_safety_and_display_metadata_from_the_same_plist() {
        let details: DiskUtilInfo =
            plist::from_bytes(include_bytes!("fixtures/usb-disk.plist")).unwrap();
        assert_eq!(details.device_identifier, "disk2");
        assert_eq!(details.device_node.as_deref(), Some("/dev/disk2"));
        assert_eq!(details.size, 500_000_000_000);
        assert!(details.ejectable);
        assert!(details.validate_target(&Default::default()).is_ok());
    }

    #[test]
    fn rejects_non_whole_disk_paths_before_inspecting_or_unmounting() {
        for path in [
            "disk2",
            "/dev/rdisk2",
            "/dev/disk2s2",
            "/dev/disk",
            "/tmp/disk2",
        ] {
            let error = validate_flash_target(path).unwrap_err();
            assert!(error.to_string().contains("whole /dev/diskN"));
        }
    }

    #[test]
    fn determine_device_type_by_media_then_bus() {
        use DeviceType::{Hdd, Nvme, SdCard, Ssd, Unknown, UsbDrive};
        for (label, bus, solid_state, media_type, media_name, expected) in [
            ("SD media type", Some("USB"), true, Some("SD"), None, SdCard),
            ("SD media name", None, true, None, Some("SD READER"), SdCard),
            ("USB", Some("USB"), false, None, Some("USB Drive"), UsbDrive),
            (
                "portable SSD",
                Some("USB"),
                true,
                Some("SSD"),
                Some("Samsung Portable SSD T7"),
                UsbDrive,
            ),
            ("PCIe SSD", Some("PCI-Express"), true, None, None, Nvme),
            ("PCI, not solid state", Some("PCI"), false, None, None, Ssd),
            ("SATA SSD", Some("SATA"), true, None, None, Ssd),
            ("SATA HDD", Some("SATA"), false, None, None, Hdd),
            ("other bus, SSD", Some("Unknown"), true, None, None, Ssd),
            ("no bus", None, false, None, None, Unknown),
            ("empty bus", Some(""), false, None, None, Unknown),
        ] {
            let info = DiskUtilInfo {
                bus_protocol: bus.map(Into::into),
                solid_state,
                media_type: media_type.map(Into::into),
                media_name: media_name.map(Into::into),
                ..Default::default()
            };
            assert_eq!(determine_device_type(&info), expected, "{label}");
        }
    }

    #[test]
    fn parse_media_name_splits_off_a_known_vendor() {
        for (name, vendor, model) in [
            ("SanDisk Ultra", Some("SanDisk"), Some("Ultra")),
            ("SANDISK EXTREME PRO", Some("SanDisk"), Some("EXTREME PRO")),
            ("Ultra SanDisk", Some("SanDisk"), Some("Ultra")),
            ("SanDisk-Ultra-Pro", Some("SanDisk"), Some("Ultra-Pro")),
            ("SanDisk_Ultra_Pro", Some("SanDisk"), Some("Ultra_Pro")),
            ("Samsung", Some("Samsung"), None),
            ("SanDisk   ", Some("SanDisk"), None),
            ("Kingston DT Exodia", Some("Kingston"), Some("DT Exodia")),
            ("Lexar JumpDrive", Some("Lexar"), Some("JumpDrive")),
            ("PNY USB Drive", Some("PNY"), Some("USB Drive")),
            ("Transcend JetFlash", Some("Transcend"), Some("JetFlash")),
            ("Sony Storage", Some("Sony"), Some("Storage")),
            ("Toshiba Drive", Some("Toshiba"), Some("Drive")),
            ("Western Digital Red", Some("Western Digital"), Some("Red")),
            ("WD Elements", Some("WD"), Some("Elements")),
            ("Seagate Backup Plus", Some("Seagate"), Some("Backup Plus")),
            ("Crucial X6", Some("Crucial"), Some("X6")),
            ("Micron M600", Some("Micron"), Some("M600")),
            ("Unknown Device", None, Some("Unknown Device")),
            ("", None, Some("")),
            // "İ" grows when lowercased, so offsets from a lowercased copy don't fit.
            ("İSanDisk Ultra", Some("SanDisk"), Some("İ Ultra")),
            // The Kelvin sign lowercases to an ASCII "k", but it is not a "K".
            ("\u{212A}ingston", None, Some("\u{212A}ingston")),
        ] {
            let (found_vendor, found_model) = parse_media_name(name);
            assert_eq!(
                (found_vendor.as_deref(), found_model.as_deref()),
                (vendor, model),
                "{name:?}"
            );
        }
    }
}
