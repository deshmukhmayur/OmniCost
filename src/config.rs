use crate::errors::OmniError;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaxConfig {
    pub enable_gst: bool,
    pub gst_rate_percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Slab {
    pub min_units: f64,
    pub max_units: Option<f64>,
    pub rate: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ElectricityConfig {
    pub mode: String,
    pub flat_rate_per_kwh: f64,
    #[serde(default)]
    pub msedcl_slabs: Vec<Slab>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LaborConfig {
    pub default_rate: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarginConfig {
    pub default_percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrinterProfile {
    pub name: String,
    pub power_watts: f64,
    #[serde(default)]
    pub wear_cost_per_hour: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MaterialProfile {
    pub name: String,
    pub cost_per_kg: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Profiles {
    #[serde(default)]
    pub printers: Vec<PrinterProfile>,
    #[serde(default)]
    pub materials: Vec<MaterialProfile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Config {
    pub currency: String,
    pub symbol: String,
    pub tax: TaxConfig,
    pub electricity: ElectricityConfig,
    pub labor: LaborConfig,
    pub margin: MarginConfig,
    #[serde(default)]
    pub profiles: Profiles,
}

pub fn default_config() -> Config {
    Config {
        currency: "INR".to_string(),
        symbol: "₹".to_string(),
        tax: TaxConfig {
            enable_gst: true,
            gst_rate_percent: 18.0,
        },
        electricity: ElectricityConfig {
            mode: "flat".to_string(),
            flat_rate_per_kwh: 8.50,
            msedcl_slabs: vec![
                Slab { min_units: 0.0, max_units: Some(100.0), rate: 5.50 },
                Slab { min_units: 101.0, max_units: Some(300.0), rate: 8.90 },
                Slab { min_units: 301.0, max_units: None, rate: 12.50 },
            ],
        },
        labor: LaborConfig { default_rate: 200.0 },
        margin: MarginConfig { default_percent: 0.0 },
        profiles: Profiles {
            printers: vec![PrinterProfile {
                name: "Ender-3 V2".to_string(),
                power_watts: 120.0,
                wear_cost_per_hour: Some(5.0),
            }],
            materials: vec![MaterialProfile {
                name: "Generic PLA".to_string(),
                cost_per_kg: 1000.0,
            }],
        },
    }
}

pub fn default_config_path() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home)
        .join(".config")
        .join("omnicost")
        .join("config.json")
}

pub fn resolve_config_path(flag: Option<&Path>) -> PathBuf {
    if let Some(p) = flag {
        return PathBuf::from(p);
    }
    if let Ok(p) = std::env::var("OMNICOST_CONFIG") {
        return PathBuf::from(p);
    }
    default_config_path()
}

/// Strip JSONC syntax (// and /* */ comments, trailing commas) so the
/// result is plain JSON. Comment/comma markers inside string literals are
/// preserved.
pub fn strip_jsonc(input: &str) -> String {
    let without_comments = strip_comments(input);
    strip_trailing_commas(&without_comments)
}

fn strip_comments(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    let mut in_string = false;
    while let Some(c) = chars.next() {
        if in_string {
            out.push(c);
            if c == '\\' {
                if let Some(&n) = chars.peek() {
                    out.push(n);
                    chars.next();
                }
            } else if c == '"' {
                in_string = false;
            }
            continue;
        }
        match c {
            '"' => {
                in_string = true;
                out.push(c);
            }
            '/' => match chars.peek() {
                Some('/') => {
                    while let Some(&n) = chars.peek() {
                        if n == '\n' {
                            break;
                        }
                        chars.next();
                    }
                }
                Some('*') => {
                    chars.next();
                    loop {
                        match chars.next() {
                            Some('*') if chars.peek() == Some(&'/') => {
                                chars.next();
                                break;
                            }
                            Some(_) => {}
                            None => break,
                        }
                    }
                }
                _ => out.push(c),
            },
            _ => out.push(c),
        }
    }
    out
}

fn strip_trailing_commas(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    let mut in_string = false;
    while let Some(c) = chars.next() {
        if in_string {
            out.push(c);
            if c == '\\' {
                if let Some(&n) = chars.peek() {
                    out.push(n);
                    chars.next();
                }
            } else if c == '"' {
                in_string = false;
            }
            continue;
        }
        if c == '"' {
            in_string = true;
            out.push(c);
            continue;
        }
        if c == ',' {
            let mut lookahead = chars.clone();
            let mut next = None;
            while let Some(n) = lookahead.next() {
                if !n.is_whitespace() {
                    next = Some(n);
                    break;
                }
            }
            if matches!(next, Some('}') | Some(']')) {
                continue;
            }
        }
        out.push(c);
    }
    out
}

/// Load config, creating defaults on first run. Returns the config, the path
/// it was loaded from, and whether defaults were freshly written.
/// Config files may be JSONC (comments and trailing commas allowed).
pub fn load(path: &Path) -> Result<(Config, PathBuf, bool), OmniError> {
    if !path.exists() {
        let config = default_config();
        save(&config, path)?;
        return Ok((config, path.to_path_buf(), true));
    }
    let raw = std::fs::read_to_string(path)
        .map_err(|e| OmniError::Io(format!("{}: {}", path.display(), e)))?;
    parse_config_str(&raw)
        .map(|config| (config, path.to_path_buf(), false))
        .map_err(|e| match e {
        OmniError::InvalidConfig(msg) => {
            OmniError::InvalidConfig(format!("{}: {}", path.display(), msg))
        }
        other => other,
    })
}

/// Parse and validate a config from raw JSONC text.
pub fn parse_config_str(raw: &str) -> Result<Config, OmniError> {
    let cleaned = strip_jsonc(raw);
    let config: Config = serde_json::from_str(&cleaned)
        .map_err(|e| OmniError::InvalidConfig(format!("not valid JSON/JSONC: {}", e)))?;
    validate(&config)?;
    Ok(config)
}

pub fn save(config: &Config, path: &Path) -> Result<(), OmniError> {
    let raw = serde_json::to_string_pretty(config)
        .map_err(|e| OmniError::Io(e.to_string()))?;
    write_raw(path, &(raw + "\n"))
}

pub fn write_raw(path: &Path, contents: &str) -> Result<(), OmniError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, contents)?;
    Ok(())
}

/// Replace the value of a top-level or nested `"key"` field in raw JSONC
/// text, preserving all comments and formatting. The value is inserted as a
/// JSON literal (e.g. `10.25` or `"slabs"`). If the key is not found, the
/// field is appended to the top-level object.
pub(crate) fn set_field(raw: &str, key: &str, value_literal: &str) -> String {
    let masked = mask_comments(raw);
    let needle = format!("\"{}\"", key);
    let mut from = 0;
    while let Some(rel) = masked[from..].find(&needle) {
        let kpos = from + rel;
        let after = &masked[kpos + needle.len()..];
        let ws = after.len() - after.trim_start().len();
        if after.starts_with(':') {
            let after_colon = &after[1..];
            let ws = after_colon.len() - after_colon.trim_start().len();
            let before = masked[..kpos].trim_end();
            if before.ends_with('{') || before.ends_with(',') {
                let vstart = kpos + needle.len() + 1 + ws;
                let vend = value_end(&masked, vstart);
                let mut out = String::from(&raw[..vstart]);
                out.push_str(value_literal);
                out.push_str(&raw[vend..]);
                return out;
            }
        }
        from = kpos + needle.len();
    }
    append_field(raw, key, value_literal)
}

pub fn set_number_field(raw: &str, key: &str, value: f64) -> String {
    set_field(raw, key, &serde_json::to_string(&value).unwrap())
}

pub fn set_string_field(raw: &str, key: &str, value: &str) -> String {
    set_field(raw, key, &serde_json::to_string(value).unwrap())
}

/// Rebuild raw text with comment bytes replaced by spaces (same length and
/// line structure), so index-based edits are comment-safe.
pub fn mask_comments(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    let mut in_string = false;
    while let Some(c) = chars.next() {
        if in_string {
            out.push(c);
            if c == '\\' {
                if let Some(&n) = chars.peek() {
                    out.push(n);
                    chars.next();
                }
            } else if c == '"' {
                in_string = false;
            }
            continue;
        }
        match c {
            '"' => {
                in_string = true;
                out.push(c);
            }
            '/' => match chars.peek() {
                Some('/') => {
                    chars.next();
                    out.push_str("  ");
                    while let Some(&n) = chars.peek() {
                        chars.next();
                        out.push(if n == '\n' { '\n' } else { ' ' });
                        if n == '\n' {
                            break;
                        }
                    }
                }
                Some('*') => {
                    chars.next();
                    out.push_str("  ");
                    loop {
                        match chars.next() {
                            Some('*') if chars.peek() == Some(&'/') => {
                                chars.next();
                                out.push_str("  ");
                                break;
                            }
                            Some(n) => out.push(if n == '\n' { '\n' } else { ' ' }),
                            None => break,
                        }
                    }
                }
                _ => out.push(c),
            },
            _ => out.push(c),
        }
    }
    out
}

/// Byte index just past the value starting at `start` (string-aware for
/// quoted values; stops at , } ] or newline otherwise).
pub fn value_end(masked: &str, start: usize) -> usize {
    let b = masked.as_bytes();
    let mut i = start;
    if i < b.len() && b[i] == b'"' {
        i += 1;
        while i < b.len() {
            if b[i] == b'\\' {
                i += 2;
                continue;
            }
            if b[i] == b'"' {
                return i + 1;
            }
            i += 1;
        }
        return i;
    }
    while i < b.len() && b[i] != b',' && b[i] != b'}' && b[i] != b']' && b[i] != b'\n' {
        i += 1;
    }
    while i > start && (b[i - 1] as char).is_whitespace() {
        i -= 1;
    }
    i
}

pub(crate) fn top_level_close(masked: &str) -> Option<usize> {
    let b = masked.as_bytes();
    let mut depth = 0usize;
    let mut i = 0;
    let mut in_string = false;
    let mut escaped = false;
    while i < b.len() {
        let c = b[i];
        if in_string {
            if escaped {
                escaped = false;
            } else if c == b'\\' {
                escaped = true;
            } else if c == b'"' {
                in_string = false;
            }
            i += 1;
            continue;
        }
        match c {
            b'"' => in_string = true,
            b'{' => depth += 1,
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i);
                }
            }
            _ => {}
        }
        i += 1;
    }
    None
}

pub(crate) fn append_field(raw: &str, key: &str, value_literal: &str) -> String {
    let masked = mask_comments(raw);
    let close = top_level_close(&masked).unwrap_or(raw.len());
    let before = raw[..close].trim_end();
    let mut out = String::from(before);
    if !before.is_empty() && !before.ends_with(',') {
        out.push(',');
    }
    out.push_str(&format!("\n  \"{}\": {}\n", key, value_literal));
    out.push_str(&raw[close..]);
    out
}

pub fn validate(config: &Config) -> Result<(), OmniError> {
    if config.currency != "INR" {
        return Err(OmniError::Unsupported(format!(
            "currency {:?} is not supported yet (only INR)",
            config.currency
        )));
    }
    if config.symbol.is_empty() {
        return Err(OmniError::InvalidConfig("symbol must not be empty".into()));
    }
    if config.tax.gst_rate_percent < 0.0 {
        return Err(OmniError::InvalidConfig("tax.gst_rate_percent must be >= 0".into()));
    }
    if config.labor.default_rate < 0.0 {
        return Err(OmniError::InvalidConfig("labor.default_rate must be >= 0".into()));
    }
    if config.margin.default_percent < 0.0 {
        return Err(OmniError::InvalidConfig("margin.default_percent must be >= 0".into()));
    }
    if config.electricity.flat_rate_per_kwh < 0.0 {
        return Err(OmniError::InvalidConfig(
            "electricity.flat_rate_per_kwh must be >= 0".into(),
        ));
    }
    validate_mode(&config.electricity.mode)?;
    validate_slabs(&config.electricity.msedcl_slabs)?;
    Ok(())
}

pub fn validate_mode(mode: &str) -> Result<(), OmniError> {
    match mode {
        "flat" | "slabs" => Ok(()),
        other => Err(OmniError::InvalidConfig(format!(
            "electricity.mode must be \"flat\" or \"slabs\", got {:?}",
            other
        ))),
    }
}

pub fn validate_slabs(slabs: &[Slab]) -> Result<(), OmniError> {
    if slabs.is_empty() {
        return Ok(());
    }
    let mut prev_max: Option<f64> = None;
    for (i, slab) in slabs.iter().enumerate() {
        if slab.rate <= 0.0 {
            return Err(OmniError::InvalidConfig(format!(
                "msedcl_slabs[{}].rate must be > 0, got {}",
                i, slab.rate
            )));
        }
        if slab.min_units < 0.0 {
            return Err(OmniError::InvalidConfig(format!(
                "msedcl_slabs[{}].min_units must be >= 0, got {}",
                i, slab.min_units
            )));
        }
        if let Some(max) = slab.max_units {
            if max <= slab.min_units {
                return Err(OmniError::InvalidConfig(format!(
                    "msedcl_slabs[{}]: max_units ({}) must be greater than min_units ({})",
                    i, max, slab.min_units
                )));
            }
        }
        if let Some(pm) = prev_max {
            if slab.min_units != pm + 1.0 {
                return Err(OmniError::InvalidConfig(format!(
                    "msedcl_slabs[{}].min_units is {} but previous tier ends at {} (tiers must be contiguous: min_units = previous max_units + 1)",
                    i, slab.min_units, pm
                )));
            }
        } else if slab.min_units != 0.0 {
            return Err(OmniError::InvalidConfig(format!(
                "msedcl_slabs[0].min_units must be 0, got {}",
                slab.min_units
            )));
        }
        prev_max = slab.max_units;
    }
    if let Some(last_max) = prev_max {
        return Err(OmniError::InvalidConfig(format!(
            "the last msedcl_slabs tier must have max_units: null (open-ended), got {}",
            last_max
        )));
    }
    Ok(())
}