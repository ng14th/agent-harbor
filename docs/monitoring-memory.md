# Monitoring memory

The server overview reports physical memory on the selected host. It does not
sum the memory of the Node process or the process list. Local and SSH hosts use
the same response fields; unavailable details are omitted rather than shown as
zero. The frontend refreshes the overview every ten seconds.

## macOS

Main's Node collector reads `vm_stat` and `sysctl vm.swapusage`. Refactor's Rust
collector reads the corresponding Mach VM counters and system swap counters.
Both use the actual OS page size, including 16 KiB pages on Apple Silicon.

- Free RAM is the unused page count. `vm_stat` already excludes speculative
  pages from its printed free count; Rust subtracts them from Mach `free_count`.
- Cached files are file-backed pages plus purgeable pages.
- Used RAM is physical RAM minus free RAM and reclaimable cached files. This
  includes system-reserved memory, so the app, wired and compressed details may
  not add up to the headline used figure.
- App memory is resident anonymous/internal pages minus purgeable pages.
- Wired memory is wired pages. Compressed memory is the physical compressor's
  footprint, not the uncompressed logical count of pages stored in it.
- Swap used is reported separately from RAM; it is space on disk.

The UI uses binary units (`GiB`), while Activity Monitor labels its values `GB`.
Values are sampled at different times and rounded; they need not match an old
screenshot exactly. The RAM percentage is not Apple's Memory Pressure, which
depends on multiple memory and swap signals.

The previous Node calculation counted most cache as used. The previous Rust
calculation subtracted compressed pages while estimating available RAM through
`sysinfo` 0.37; under compression that could reach zero and display 100% RAM.
The macOS collector now reads VM counters directly and uses the same definition
on both branches.

## Linux and other systems

Node uses `/proc/meminfo` and calculates used RAM from `MemTotal - MemAvailable`.
Reclaimable cache is `Buffers + Cached + SReclaimable - Shmem`; swap is
`SwapTotal - SwapFree`. Rust retains OS-available memory through `sysinfo` and
reads the same Linux cache counters for the detail panel.

On other platforms, the Node fallback retains OS-reported free memory and labels
that calculation as potentially including cache. Rust uses OS-available memory
and swap. macOS-only categories are omitted where they are unavailable. Failure
to read supported OS counters leaves RAM unknown without hiding CPU or disk.

CPU usage still comes from elapsed CPU counters; disk capacity still comes from
the filesystem containing the default working directory. Neither is inferred
from RAM usage. APFS container sharing and reserved filesystem blocks can make
volume usage differ from a sum of user files or the `df` percentage.

## Sources and verification

- [Apple: memory usage in Activity Monitor](https://support.apple.com/guide/activity-monitor/view-memory-usage-actmntr1004/mac)
- [Apple vm_stat implementation](https://github.com/apple-oss-distributions/system_cmds/blob/main/vm_stat/vm_stat.c)
- [Linux: /proc/meminfo fields](https://docs.kernel.org/filesystems/proc.html)
- [Fastfetch macOS VM counters](https://github.com/fastfetch-cli/fastfetch/blob/dev/src/detection/memory/memory_apple.c)

Regression tests cover a compressed macOS snapshot that previously appeared
full, Apple Silicon page size, cache exclusion, Linux MemAvailable, shared cache,
zero swap, missing values, metadata escaping and English/Vietnamese rendering.
The Rust fixture uses the same page counts as the Node fixture.

### Validation — 2026-12-14

- Main: `npm test` passed 327/327; refactor: 333/333, with no skips.
- Both frontend builds passed. Rust unit tests passed 3/3; Clippy with warnings
  denied and rustfmt passed. Linux GNU and Windows MSVC targets passed
  `cargo check`; these are compile checks, not runtime OS tests.
- Live authenticated overview APIs on main's loopback port 4310 and refactor's
  port 8439 returned the new VM categories. One adjacent sample reported 83.9%
  RAM on both branches, with about 13.4 GiB used and 2.5 GiB cached. Earlier
  collectors reported 98.6% in Node and 100% in Rust under compression.
- Browser verification on refactor showed six memory details, three columns at
  the normal desktop width and two at 390 px, without horizontal overflow.
  Mobile checks used an emulated viewport, not a physical phone.
- Reloading the web backends preserved the two existing main tmux pane PIDs.
