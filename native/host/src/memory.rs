use super::capacity;
use serde_json::{json, Value};
use sysinfo::System;

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn mach_port_deallocate(
        task: libc::mach_port_t,
        name: libc::mach_port_t,
    ) -> libc::kern_return_t;
}

#[cfg(any(target_os = "macos", test))]
struct MacMemory {
    page_size: u64,
    free_pages: u64,
    cached_pages: u64,
    app_pages: u64,
    wired_pages: u64,
    compressed_pages: u64,
}

#[cfg(any(target_os = "macos", test))]
impl MacMemory {
    fn snapshot(&self, total: u64) -> Value {
        let free = self.free_pages.saturating_mul(self.page_size).min(total);
        let cached = self
            .cached_pages
            .saturating_mul(self.page_size)
            .min(total - free);
        let mut value = capacity(total, total - free - cached, free + cached);
        if let Some(fields) = value.as_object_mut() {
            fields.extend(
                json!({
                    "source": "macos-vm", "freeBytes": free, "cachedBytes": cached,
                    "appBytes": self.app_pages.saturating_mul(self.page_size),
                    "wiredBytes": self.wired_pages.saturating_mul(self.page_size),
                    "compressedBytes": self.compressed_pages.saturating_mul(self.page_size),
                })
                .as_object()
                .unwrap()
                .clone(),
            );
        }
        value
    }
}

#[cfg(target_os = "macos")]
#[allow(deprecated)]
fn macos(total: u64) -> Value {
    // All pointers refer to initialized, correctly sized Mach structures. Release
    // the host send right after sampling instead of leaking a port per refresh.
    unsafe {
        let page_size = libc::sysconf(libc::_SC_PAGESIZE);
        if page_size <= 0 {
            return Value::Null;
        }
        let mut stats: libc::vm_statistics64 = std::mem::zeroed();
        let mut count = libc::HOST_VM_INFO64_COUNT;
        let host = libc::mach_host_self();
        let result = libc::host_statistics64(
            host,
            libc::HOST_VM_INFO64,
            &mut stats as *mut _ as *mut _,
            &mut count,
        );
        mach_port_deallocate(libc::mach_task_self(), host);
        if result != libc::KERN_SUCCESS {
            return Value::Null;
        }
        MacMemory {
            page_size: page_size as u64,
            free_pages: u64::from(stats.free_count.saturating_sub(stats.speculative_count)),
            cached_pages: u64::from(stats.external_page_count) + u64::from(stats.purgeable_count),
            app_pages: u64::from(
                stats
                    .internal_page_count
                    .saturating_sub(stats.purgeable_count),
            ),
            wired_pages: u64::from(stats.wire_count),
            compressed_pages: u64::from(stats.compressor_page_count),
        }
        .snapshot(total)
    }
}

pub fn sample(system: &System) -> Value {
    let total = system.total_memory();
    #[cfg(target_os = "macos")]
    let mut value = macos(total);
    #[cfg(not(target_os = "macos"))]
    let mut value = {
        let available = system.available_memory().min(total);
        let mut value = capacity(total, total - available, available);
        if let Some(fields) = value.as_object_mut() {
            fields.insert("source".into(), json!("os-available"));
            fields.insert("freeBytes".into(), json!(system.free_memory().min(total)));
        }
        value
    };
    if let Some(fields) = value.as_object_mut() {
        fields.insert("swapTotalBytes".into(), json!(system.total_swap()));
        fields.insert("swapUsedBytes".into(), json!(system.used_swap()));
        #[cfg(target_os = "linux")]
        if let Ok(text) = std::fs::read_to_string("/proc/meminfo") {
            let counters: std::collections::HashMap<_, _> = text
                .lines()
                .filter_map(|line| {
                    let (key, value) = line.split_once(':')?;
                    Some((key, value.split_whitespace().next()?.parse::<u64>().ok()?))
                })
                .collect();
            if let (Some(buffers), Some(cached), Some(reclaimable), Some(shared)) = (
                counters.get("Buffers"),
                counters.get("Cached"),
                counters.get("SReclaimable"),
                counters.get("Shmem"),
            ) {
                fields.insert(
                    "cachedBytes".into(),
                    json!(buffers
                        .saturating_add(*cached)
                        .saturating_add(*reclaimable)
                        .saturating_sub(*shared)
                        .saturating_mul(1024)),
                );
            }
        }
    }
    value
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compressed_memory_does_not_erase_reclaimable_cache() {
        let page = 16384;
        let memory = MacMemory {
            page_size: page,
            free_pages: 10,
            cached_pages: 150,
            app_pages: 390,
            wired_pages: 100,
            compressed_pages: 300,
        }
        .snapshot(1000 * page);
        assert_eq!(memory["usedPercent"], 84.0);
        assert_eq!(memory["availableBytes"], 160 * page);
        assert_eq!(memory["compressedBytes"], 300 * page);
        assert_eq!(memory["cachedBytes"], 150 * page);
        assert_eq!(memory["appBytes"], 390 * page);
        assert_eq!(memory["freeBytes"], 10 * page);
        assert_eq!(memory["source"], "macos-vm");
    }
}
