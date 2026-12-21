//! `DeviceBackend` mock: a fixed list of fake block devices and a simulated
//! write.

use crate::types::{BlockDevice, DeviceType, FlashProgress, FlashStage};
use crate::{DeviceBackend, ProgressCallback, Result};

use super::{simulate, BackendMock};

fn mock_block_devices() -> Vec<BlockDevice> {
    vec![
        BlockDevice {
            id: "mock-sd-card-32gb".to_string(),
            name: "SD Card 32GB".to_string(),
            size: 32_000_000_000, // 32 GB
            device_type: DeviceType::SdCard,
            removable: true,
            read_only: false,
            model: Some("SanDisk Ultra".to_string()),
            vendor: Some("SanDisk".to_string()),
            serial: Some("MOCK-SD-32".into()),
            volumes: Vec::new(),
        },
        BlockDevice {
            id: "mock-sd-card-64gb".to_string(),
            name: "SD Card 64GB".to_string(),
            size: 64_000_000_000, // 64 GB
            device_type: DeviceType::SdCard,
            removable: true,
            read_only: false,
            model: Some("Samsung EVO Plus".to_string()),
            vendor: Some("Samsung".to_string()),
            serial: None,
            volumes: Vec::new(),
        },
        BlockDevice {
            id: "mock-usb-drive-128gb".to_string(),
            name: "USB Drive 128GB".to_string(),
            size: 128_000_000_000, // 128 GB
            device_type: DeviceType::UsbDrive,
            removable: true,
            read_only: false,
            model: Some("USB Flash Drive".to_string()),
            vendor: Some("Kingston".to_string()),
            serial: Some("MOCK-USB-128".into()),
            volumes: vec!["Backup".into(), "Untitled".into()],
        },
        BlockDevice {
            id: "mock-ssd-256gb".to_string(),
            name: "External SSD 256GB".to_string(),
            size: 256_000_000_000, // 256 GB
            device_type: DeviceType::Ssd,
            removable: true,
            read_only: false,
            model: Some("Portable SSD T7".to_string()),
            vendor: Some("Samsung".to_string()),
            serial: None,
            volumes: Vec::new(),
        },
        BlockDevice {
            id: "mock-nvme-500gb".to_string(),
            name: "NVMe Drive 500GB".to_string(),
            size: 500_000_000_000, // 500 GB
            device_type: DeviceType::Nvme,
            removable: false,
            read_only: false,
            model: Some("970 EVO Plus".to_string()),
            vendor: Some("Samsung".to_string()),
            serial: None,
            volumes: Vec::new(),
        },
    ]
}

impl DeviceBackend for BackendMock {
    async fn list_devices(&self) -> Result<Vec<BlockDevice>> {
        Ok(mock_block_devices())
    }

    async fn write_image<P: ProgressCallback>(
        &self,
        image: &crate::disk::Image,
        _device_id: &str,
        _expected: &crate::types::ExpectedDevice,
        verify: bool,
        cb: &P,
    ) -> Result<bool> {
        let size = image.size()?;
        simulate(cb, FlashStage::Writing, size, "Writing to device (mock)...").await?;
        if verify {
            simulate(cb, FlashStage::Verifying, size, "Verifying (mock)...").await?;
        }
        simulate(cb, FlashStage::Finalizing, 0, "Ejecting (mock)...").await?;
        cb.on_progress(FlashProgress::new(FlashStage::Complete, size, size, "Done"));
        Ok(true)
    }
}
