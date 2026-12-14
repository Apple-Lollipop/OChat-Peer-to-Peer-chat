//! Device-local preferences and logical image sizes. Profiles predating
//! storage settings have no quota. Reducing a limit never discards data.
use super::*;
use crate::{media_library::MediaLibrary, network::RoomArchive};
use std::collections::BTreeMap;

#[cfg(test)]
#[path = "vault_storage_tests.rs"]
mod tests;

const QUOTA: &str = "local/image-quota";
const MIB: u64 = 1024 * 1024;
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;
pub const IMAGE_QUOTA_REACHED: &str =
    "Image quota reached. Increase the limit in Settings > Storage.";

#[derive(Serialize)]
pub struct DiskSpace {
    pub free_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
    pub low_space: bool,
}

fn is_low(free: u64, total: u64) -> bool {
    free < (total / 20).clamp(256 * MIB, 2048 * MIB)
}

pub fn disk_space(path: &Path) -> DiskSpace {
    match fs2::statvfs(path) {
        Ok(stat) if stat.total_space() > 0 => DiskSpace {
            free_bytes: Some(stat.available_space()),
            total_bytes: Some(stat.total_space()),
            low_space: is_low(stat.available_space(), stat.total_space()),
        },
        _ => DiskSpace {
            free_bytes: None,
            total_bytes: None,
            low_space: false,
        },
    }
}

#[derive(Serialize)]
pub struct RoomStorage {
    pub room: Uuid,
    pub name: String,
    pub bytes: u64,
    pub count: u64,
}

#[derive(Serialize)]
pub struct StorageStatus {
    pub quota_bytes: Option<u64>,
    pub used_bytes: u64,
    pub image_bytes: u64,
    pub favorite_bytes: u64,
    pub favorite_count: usize,
    #[serde(flatten)]
    pub space: DiskSpace,
    pub rooms: Vec<RoomStorage>,
}

#[derive(Default)]
pub(super) struct ImageUsage {
    total: u64,
    rooms: BTreeMap<Uuid, (u64, u64)>,
}

impl ImageUsage {
    pub(super) fn record(&mut self, room: Uuid, previous: Option<u64>, size: u64) {
        let (bytes, count) = self.rooms.entry(room).or_default();
        if previous.is_none() {
            *count += 1;
        }
        let replaced = previous.unwrap_or(0);
        *bytes = bytes.saturating_sub(replaced).saturating_add(size);
        self.total = self.total.saturating_sub(replaced).saturating_add(size);
    }
}

impl Vault {
    fn with_usage<R>(&self, db: &Connection, read: impl FnOnce(&ImageUsage) -> R) -> Result<R> {
        let mut cache = self.image_usage.lock().unwrap();
        if cache.is_none() {
            let mut usage = ImageUsage::default();
            for index in self.list_in::<vault_blobs::BlobIndex>(db, "blob-index/inline/")? {
                let (room, size) = index.usage(self, db)?;
                usage.record(room, None, size);
            }
            *cache = Some(usage);
        }
        Ok(read(cache.as_ref().unwrap()))
    }

    fn favorite_usage(&self, db: &Connection) -> Result<(usize, u64)> {
        let library: MediaLibrary = self
            .get_in(db, "profile/media-library")?
            .unwrap_or_default();
        let images = library.saved_images;
        Ok((
            images.len(),
            images
                .iter()
                .fold(0u64, |sum, image| sum.saturating_add(image.bytes)),
        ))
    }

    fn image_quota(&self, db: &Connection) -> Result<Option<u64>> {
        Ok(self.get_in::<Option<u64>>(db, QUOTA)?.flatten())
    }

    // Called with the same write transaction as the payload. A concurrent
    // download cannot spend the same remaining quota twice. Reusing an image
    // or removing a favorite stays possible even above a new, smaller limit.
    pub(super) fn check_image_quota(&self, db: &Connection, growth: u64) -> Result<()> {
        if growth == 0 {
            return Ok(());
        }
        let Some(limit) = self.image_quota(db)? else {
            return Ok(());
        };
        let images = self.with_usage(db, |usage| usage.total)?;
        let (_, favorites) = self.favorite_usage(db)?;
        ensure!(
            images.saturating_add(favorites).saturating_add(growth) <= limit,
            IMAGE_QUOTA_REACHED
        );
        Ok(())
    }

    pub fn storage_status(&self) -> Result<StorageStatus> {
        self.storage_summary(None)
    }

    pub fn set_storage_quota(&self, bytes: Option<u64>) -> Result<StorageStatus> {
        if let Some(bytes) = bytes {
            ensure!(
                (MIB..=MAX_SAFE_INTEGER).contains(&bytes) && bytes % MIB == 0,
                "Choose a whole number of MiB or unlimited storage."
            );
        }
        self.storage_summary(Some(bytes))
    }

    fn storage_summary(&self, change: Option<Option<u64>>) -> Result<StorageStatus> {
        let space = disk_space(self.directory());
        let db = self.db.lock().unwrap();
        let (favorite_count, favorite_bytes) = self.favorite_usage(&db)?;
        let (image_bytes, mut sizes) =
            self.with_usage(&db, |usage| (usage.total, usage.rooms.clone()))?;
        let mut rooms = Vec::new();
        let me = self.identity().public();
        for archive in self.list_in::<RoomArchive>(&db, "room/")? {
            let room = archive.invitation.room;
            let (bytes, count) = sizes.remove(&room).unwrap_or_default();
            let mut name = archive.invitation.name;
            if archive.invitation.capacity == 2 {
                if let Some(peer) = archive.members.into_iter().find(|m| m.address.id != me) {
                    name = peer.name;
                }
            }
            rooms.push(RoomStorage {
                room,
                name,
                bytes,
                count,
            });
        }
        for (room, (bytes, count)) in sizes {
            rooms.push(RoomStorage {
                room,
                name: String::new(),
                bytes,
                count,
            });
        }
        rooms.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.name.cmp(&b.name)));
        let quota_bytes = match change {
            Some(limit) => {
                self.put_in(&db, QUOTA, &limit)?;
                limit
            }
            None => self.image_quota(&db)?,
        };
        Ok(StorageStatus {
            quota_bytes,
            used_bytes: image_bytes.saturating_add(favorite_bytes),
            image_bytes,
            favorite_bytes,
            favorite_count,
            space,
            rooms,
        })
    }
}
