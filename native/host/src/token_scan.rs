//! Dedicated stdio mode. Only the Node parent selects profile files. One scan at
//! a time, one reusable tail buffer and two independent latest measurements.
use memchr::{memchr, memmem::Finder};
use serde::Deserialize;
use serde_json::{json, value::RawValue, Value};
use std::fs::File;
use std::io::{self, BufRead, Read, Seek, SeekFrom, Write};
use std::path::Path;
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

const TAIL: usize = 2 * 1024 * 1024;
const MAX_REQUEST: usize = 128 * 1024;
const MAX_FILES: usize = 24;
const MAX_MEASUREMENT: usize = 64 * 1024;

// Skip unrelated fields (including large text and tool results) without
// materializing a tree. Only the two selected measurements can leave the worker.
#[derive(Deserialize)]
struct Event<'a> {
    timestamp: String,
    #[serde(borrow)]
    payload: Payload<'a>,
}
#[derive(Deserialize)]
struct Payload<'a> {
    r#type: String,
    #[serde(borrow)]
    rate_limits: Option<&'a RawValue>,
    #[serde(borrow)]
    info: Option<Info<'a>>,
}
#[derive(Deserialize)]
struct Info<'a> {
    #[serde(borrow)]
    total_token_usage: Option<&'a RawValue>,
}

#[derive(Default)]
struct Samples {
    latest: Option<(i64, Box<RawValue>)>,
    tokens: Option<(i64, Box<RawValue>)>,
}

impl Samples {
    fn collect(&mut self, tail: &[u8]) {
        let token = Finder::new(b"token_count");
        let escape = Finder::new(br"\u");
        let mut start = 0;
        for end in memchr::memchr_iter(b'\n', tail).chain([tail.len()]) {
            let line = &tail[start..end];
            start = end + 1;
            if token.find(line).is_none() && escape.find(line).is_none() {
                continue;
            }
            let Ok(event) = serde_json::from_slice::<Event>(line) else {
                continue;
            };
            if event.payload.r#type != "token_count" {
                continue;
            }
            let Ok(stamp) = OffsetDateTime::parse(&event.timestamp, &Rfc3339) else {
                continue;
            };
            let at = stamp.unix_timestamp_nanos().div_euclid(1_000_000) as i64;
            for (slot, measurement) in [
                (&mut self.latest, event.payload.rate_limits),
                (
                    &mut self.tokens,
                    event.payload.info.and_then(|info| info.total_token_usage),
                ),
            ] {
                if let Some(value) = measurement {
                    if value.get().len() <= MAX_MEASUREMENT
                        && value.get().starts_with('{')
                        && slot.as_ref().is_none_or(|(previous, _)| at >= *previous)
                    {
                        *slot = Some((at, value.to_owned()));
                    }
                }
            }
        }
    }
    fn result(self) -> Value {
        json!({
            "latest": self.latest.map(|(at, rate)| json!({"at": at, "rate": rate})),
            "tokens": self.tokens.map(|(at, total)| json!({"at": at, "total": total})),
        })
    }
}

fn read_tail<'a>(path: &Path, buf: &'a mut [u8]) -> io::Result<&'a [u8]> {
    if !path.symlink_metadata()?.is_file() {
        return Ok(&[]);
    }
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    let start = size.saturating_sub(buf.len() as u64);
    let tail = &mut buf[..(size - start) as usize];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(tail)?;
    // The first line in a truncated tail may start inside a record.
    Ok(if start == 0 {
        tail
    } else {
        memchr(b'\n', tail).map_or(&[][..], |i| &tail[i + 1..])
    })
}

fn scan(request: &Value, buf: &mut [u8]) -> Result<Value, &'static str> {
    let paths = request["files"].as_array().ok_or("Missing files")?;
    if paths.len() > MAX_FILES {
        return Err("Scan file limit exceeded");
    }
    let mut samples = Samples::default();
    for item in paths {
        let path = Path::new(item.as_str().ok_or("Invalid log path")?);
        if !path.is_absolute() || path.extension().is_none_or(|ext| ext != "jsonl") {
            return Err("Invalid log path");
        }
        // A rotated or inaccessible file should not hide other measurements.
        if let Ok(tail) = read_tail(path, buf) {
            samples.collect(tail);
        }
    }
    Ok(samples.result())
}

pub fn run() -> io::Result<()> {
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    writeln!(
        output,
        "{}",
        json!({"type":"ready","runtime":"rust-token-scan","protocol":1})
    )?;
    let mut buf = vec![0; TAIL];
    let mut line = Vec::new();
    loop {
        line.clear();
        Read::by_ref(&mut input)
            .take(MAX_REQUEST as u64 + 1)
            .read_until(b'\n', &mut line)?;
        if line.len() > MAX_REQUEST || !line.ends_with(b"\n") {
            return Ok(());
        }
        let request: Value = serde_json::from_slice(&line)?;
        let id = &request["id"];
        if !id.is_string() || request["type"] != "codex-usage" {
            return Ok(());
        }
        let response = match scan(&request, &mut buf) {
            Ok(result) => json!({"id":id,"result":result}),
            Err(error) => json!({"id":id,"error":error}),
        };
        writeln!(output, "{response}")?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn truncated_tail_keeps_only_complete_records() {
        let path = std::env::temp_dir().join(format!("harbor-tail-{}.jsonl", std::process::id()));
        let mut buf = vec![0; TAIL];
        let mut file = File::create(&path).unwrap();
        file.set_len(TAIL as u64).unwrap();
        file.seek(SeekFrom::End(0)).unwrap();
        file.write_all("ỡ\nlast".as_bytes()).unwrap();
        drop(file);
        assert_eq!(read_tail(&path, &mut buf).unwrap(), b"last");
        assert!(read_tail(&path, &mut buf[..3]).unwrap().is_empty());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn oversized_quota_does_not_discard_the_token_sample() {
        let mut samples = Samples::default();
        let row = json!({"timestamp":"2026-01-01T00:00:00Z", "payload":{
            "type":"token_count", "rate_limits":{"extra":"x".repeat(MAX_MEASUREMENT)},
            "info":{"total_token_usage":{"total_tokens":12}}
        }});
        samples.collect(row.to_string().as_bytes());
        let value = samples.result();
        assert!(value["latest"].is_null());
        assert_eq!(value["tokens"]["total"]["total_tokens"], 12);
    }

    #[test]
    fn scan_validates_paths_and_count() {
        for files in [
            json!(["relative.jsonl"]),
            json!(["/file.txt"]),
            json!(vec!["/file.jsonl"; MAX_FILES + 1]),
        ] {
            assert!(scan(&json!({"files":files}), &mut []).is_err());
        }
    }
}
