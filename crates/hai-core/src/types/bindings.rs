use super::*;
use ts_rs::{Config, TS};

fn typescript() -> String {
    // Tauri's JSON wire format uses numbers, not JavaScript bigint values.
    let config = Config::new().with_large_int("number");
    let declarations = [
        BlockDevice::decl(&config),
        DeviceType::decl(&config),
        FlashProgress::decl(&config),
        FlashStage::decl(&config),
        DeviceManifest::decl(&config),
        Device::decl(&config),
        DeviceCategory::decl(&config),
        HaosConfig::decl(&config),
        FlashRequest::decl(&config),
        WifiConfig::decl(&config),
        ExpectedDevice::decl(&config),
        HaosRelease::decl(&config),
        ImageFormat::decl(&config),
        HaosImage::decl(&config),
        FlashResult::decl(&config),
        ProxmoxCredentials::decl(&config),
        ProxmoxSession::decl(&config),
        ProxmoxNode::decl(&config),
        ProxmoxBridge::decl(&config),
        ProxmoxStorage::decl(&config),
        ProxmoxVmConfig::decl(&config),
        ProxmoxVmResult::decl(&config),
        UtmVmConfig::decl(&config),
        UtmVmResult::decl(&config),
        UtmStatus::decl(&config),
        SystemInfo::decl(&config),
        VmStatusInfo::decl(&config),
        HaSetupStatus::decl(&config),
        HaSetupProblem::decl(&config),
        HaAnnouncement::decl(&config),
    ];
    let mut output = String::from(
        "// Generated from hai-core Rust wire types by ts-rs. Do not edit.\n\
         // Regenerate with pnpm run generate:types.\n\n",
    );
    for declaration in declarations {
        output.push_str("export ");
        output.push_str(&declaration);
        output.push_str("\n\n");
    }
    output
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
        .trim_end()
        .to_owned()
        + "\n"
}

fn output_path() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/api/types.ts")
}

#[test]
fn generated_types_are_current() {
    let committed =
        std::fs::read_to_string(output_path()).expect("committed TypeScript wire types");
    assert_eq!(
        committed.replace("\r\n", "\n"),
        typescript(),
        "Rust wire types changed; run pnpm run generate:types and commit src/api/types.ts"
    );
}

#[test]
#[ignore = "explicit regeneration only; normal tests never modify source files"]
fn export_typescript() {
    std::fs::write(output_path(), typescript()).unwrap();
}

#[test]
fn optional_values_serialize_as_required_nullable_fields() {
    let values = [
        serde_json::to_value(BlockDevice {
            id: "fixture".into(),
            name: "Fixture drive".into(),
            size: 1024,
            device_type: DeviceType::UsbDrive,
            removable: true,
            read_only: false,
            model: None,
            vendor: None,
            serial: None,
            volumes: Vec::new(),
        })
        .unwrap(),
        serde_json::to_value(ProxmoxNode {
            name: "node".into(),
            status: "online".into(),
            cpu_usage: None,
            cpu_count: None,
        })
        .unwrap(),
        serde_json::to_value(ExpectedDevice::default()).unwrap(),
        serde_json::to_value(FlashResult {
            duration_secs: 1,
            ejected: true,
        })
        .unwrap(),
        serde_json::to_value(UtmStatus {
            installed: false,
            path: None,
            version: None,
        })
        .unwrap(),
        serde_json::to_value(VmStatusInfo {
            status: "unknown".into(),
            ip_address: None,
            no_network_address: false,
        })
        .unwrap(),
    ];
    let config = Config::new().with_large_int("number");
    for (value, declaration, fields) in [
        (
            &values[0],
            BlockDevice::decl(&config),
            &["model", "vendor"][..],
        ),
        (
            &values[1],
            ProxmoxNode::decl(&config),
            &["cpu_usage", "cpu_count"][..],
        ),
        (
            &values[4],
            UtmStatus::decl(&config),
            &["path", "version"][..],
        ),
        (&values[5], VmStatusInfo::decl(&config), &["ip_address"][..]),
    ] {
        for field in fields {
            assert_eq!(value.get(*field), Some(&serde_json::Value::Null));
            assert!(declaration.contains(&format!("{field}: ")));
            assert!(!declaration.contains(&format!("{field}?:")));
        }
        assert!(declaration.contains(" | null"));
        assert!(!declaration.contains("bigint"));
    }
    // Unlike response fields, request Options also accept an omitted key.
    assert_eq!(
        serde_json::from_str::<ExpectedDevice>("{}").unwrap(),
        ExpectedDevice::default()
    );
    assert_eq!(
        serde_json::from_value::<ExpectedDevice>(values[2].clone()).unwrap(),
        ExpectedDevice::default()
    );
    let request = ExpectedDevice::decl(&config);
    for field in ["size", "model", "vendor"] {
        assert!(request.contains(&format!("{field}?: ")));
    }
    assert!(request.contains("number | null"));
}

#[test]
fn renamed_stages_match_serde() {
    let config = Config::new().with_large_int("number");
    for stage in [
        FlashStage::Uploading,
        FlashStage::CreatingVm,
        FlashStage::StartingVm,
    ] {
        let serialized = serde_json::to_string(&stage).unwrap();
        assert!(FlashStage::decl(&config).contains(&serialized));
    }
}
