//! The boot partition of a Home Assistant OS image or disk, where `haos-config` finds the
//! network settings to import on first boot. The desktop app adds them to the image it writes,
//! `hai-live` to the disk it wrote.

use std::io::{self, Cursor, Read, Seek, SeekFrom, Write};

/// The images Wi-Fi can be added to all have a GPT with 512-byte sectors.
const SECTOR: u64 = 512;
const BOOT_PARTITION: &str = "hassos-boot";
/// Boot partitions are 16 to 64 MiB. This bounds what is read into memory.
const MAX_BOOT_PARTITION: u64 = 256 * 1024 * 1024;

/// Offset and size of the boot partition, found by its GPT name. `None` without one, as on
/// boards with an MBR only.
pub fn boot_partition(image: &mut (impl Read + Seek)) -> io::Result<Option<(u64, u64)>> {
    let image_size = image.seek(SeekFrom::End(0))?;
    let mut header = [0; 92];
    image.seek(SeekFrom::Start(SECTOR))?;
    if !fill(image, &mut header)? || &header[..8] != b"EFI PART" {
        return Ok(None);
    }
    let u32_at =
        |bytes: &[u8], at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
    let u64_at =
        |bytes: &[u8], at: usize| u64::from_le_bytes(bytes[at..at + 8].try_into().unwrap());
    let entries = u64_at(&header, 72);
    let count = u32_at(&header, 80).min(128);
    let entry_size = u32_at(&header, 84) as usize;
    let Some(entries) = entries.checked_mul(SECTOR) else {
        return Ok(None);
    };
    if !(128..=4096).contains(&entry_size) {
        return Ok(None);
    }

    let mut entry = vec![0; entry_size];
    image.seek(SeekFrom::Start(entries))?;
    for _ in 0..count {
        if !fill(image, &mut entry)? {
            return Ok(None);
        }
        let name: Vec<u16> = entry[56..128]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&unit| u16::from_le_bytes(unit))
            .take_while(|&unit| unit != 0)
            .collect();
        if String::from_utf16_lossy(&name) != BOOT_PARTITION {
            continue;
        }
        let (first, last) = (u64_at(&entry, 32), u64_at(&entry, 40));
        let Some(offset) = first.checked_mul(SECTOR) else {
            return Ok(None);
        };
        let size = last
            .checked_sub(first)
            .and_then(|sectors| (sectors + 1).checked_mul(SECTOR))
            .filter(|&size| size <= MAX_BOOT_PARTITION)
            .filter(|&size| {
                offset
                    .checked_add(size)
                    .is_some_and(|end| end <= image_size)
            });
        return Ok(size.map(|size| (offset, size)));
    }
    Ok(None)
}

/// Fills `buf`, or returns false where the image ends first.
fn fill(image: &mut impl Read, buf: &mut [u8]) -> io::Result<bool> {
    match image.read_exact(buf) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => Ok(false),
        Err(error) => Err(error),
    }
}

/// Write `keyfile` to `CONFIG/network/` of the FAT file system in `partition`.
pub fn add_network(partition: &mut [u8], keyfile: &[u8]) -> io::Result<()> {
    let fs = fatfs::FileSystem::new(Cursor::new(partition), fatfs::FsOptions::new())?;
    {
        let network = fs.root_dir().create_dir("CONFIG")?.create_dir("network")?;
        let mut file = network.create_file("wifi.nmconnection")?;
        file.truncate()?;
        file.write_all(keyfile)?;
        file.flush()?;
    }
    fs.unmount()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A raw image with a GPT whose second entry is `name`, holding
    /// `partition` at `offset_sectors`.
    fn gpt_image(name: &str, partition: &[u8], offset_sectors: u64) -> Vec<u8> {
        let mut image = vec![0; (offset_sectors * SECTOR) as usize + partition.len()];
        image[510..512].copy_from_slice(&[0x55, 0xaa]);
        image[512..520].copy_from_slice(b"EFI PART");
        image[512 + 72..512 + 80].copy_from_slice(&2u64.to_le_bytes());
        image[512 + 80..512 + 84].copy_from_slice(&4u32.to_le_bytes());
        image[512 + 84..512 + 88].copy_from_slice(&128u32.to_le_bytes());
        let entry = 1024 + 128;
        let last = offset_sectors + partition.len() as u64 / SECTOR - 1;
        image[entry + 32..entry + 40].copy_from_slice(&offset_sectors.to_le_bytes());
        image[entry + 40..entry + 48].copy_from_slice(&last.to_le_bytes());
        for (i, unit) in name.encode_utf16().enumerate() {
            image[entry + 56 + 2 * i..entry + 58 + 2 * i].copy_from_slice(&unit.to_le_bytes());
        }
        let start = (offset_sectors * SECTOR) as usize;
        image[start..].copy_from_slice(partition);
        image
    }

    fn fat_partition(size: u64) -> Vec<u8> {
        let mut partition = vec![0; size as usize];
        fatfs::format_volume(
            Cursor::new(&mut partition[..]),
            fatfs::FormatVolumeOptions::new().volume_label(*b"hassos-boot"),
        )
        .unwrap();
        partition
    }

    fn read_network(partition: &mut [u8]) -> String {
        let fs = fatfs::FileSystem::new(Cursor::new(partition), fatfs::FsOptions::new()).unwrap();
        let mut file = fs
            .root_dir()
            .open_file("CONFIG/network/wifi.nmconnection")
            .unwrap();
        let mut contents = String::new();
        file.read_to_string(&mut contents).unwrap();
        contents
    }

    #[test]
    fn finds_the_boot_partition_by_name() {
        let image = gpt_image(BOOT_PARTITION, &[0; 4096], 64);
        assert_eq!(
            boot_partition(&mut Cursor::new(image)).unwrap(),
            Some((64 * SECTOR, 4096))
        );
    }

    #[test]
    fn finds_no_boot_partition_in_other_images() {
        for image in [
            gpt_image("hassos-kernel0", &[0; 4096], 64),
            gpt_image("hassos-boot-ish", &[0; 4096], 64),
            // No GPT, as on boards with an MBR only
            vec![0; 64 * 1024],
            vec![0; 100],
        ] {
            assert_eq!(boot_partition(&mut Cursor::new(image)).unwrap(), None);
        }
    }

    #[test]
    fn finds_no_partition_past_the_end_of_the_image() {
        let mut image = gpt_image(BOOT_PARTITION, &[0; 4096], 64);
        image.truncate(image.len() - 512);
        assert_eq!(boot_partition(&mut Cursor::new(image)).unwrap(), None);
    }

    #[test]
    fn adds_the_network_to_config() {
        let mut partition = fat_partition(16 * 1024 * 1024);
        add_network(&mut partition, b"[connection]\n").unwrap();
        assert_eq!(read_network(&mut partition), "[connection]\n");
    }

    #[test]
    fn replaces_a_network_already_on_the_partition() {
        let mut partition = fat_partition(16 * 1024 * 1024);
        add_network(&mut partition, &[b'x'; 5000]).unwrap();
        add_network(&mut partition, b"new").unwrap();
        assert_eq!(read_network(&mut partition), "new");
    }
}
