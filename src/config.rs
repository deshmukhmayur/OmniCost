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

/// A printer's heated enclosure.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnclosureProfile {
    pub heater_watts: f64,
    /// Hours into a print before the heater runs; 0 heats the whole print.
    pub heat_after_hours: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrinterProfile {
    pub name: String,
    pub power_watts: f64,
    #[serde(default)]
    pub wear_cost_per_hour: Option<f64>,
    /// Absent or null means no heated enclosure.
    #[serde(default)]
    pub enclosure: Option<EnclosureProfile>,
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
                Slab {
                    min_units: 0.0,
                    max_units: Some(100.0),
                    rate: 5.50,
                },
                Slab {
                    min_units: 101.0,
                    max_units: Some(300.0),
                    rate: 8.90,
                },
                Slab {
                    min_units: 301.0,
                    max_units: None,
                    rate: 12.50,
                },
            ],
        },
        labor: LaborConfig {
            default_rate: 200.0,
        },
        margin: MarginConfig {
            default_percent: 0.0,
        },
        profiles: Profiles {
            printers: vec![PrinterProfile {
                name: "Ender-3 V2".to_string(),
                power_watts: 120.0,
                wear_cost_per_hour: Some(5.0),
                enclosure: None,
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

/// Load config, creating defaults on first run. Returns the config, the path
/// it was loaded from, and whether defaults were freshly written.
pub fn load(path: &Path) -> Result<(Config, PathBuf, bool), OmniError> {
    if !path.exists() {
        let config = default_config();
        save(&config, path)?;
        return Ok((config, path.to_path_buf(), true));
    }
    let raw = std::fs::read_to_string(path)
        .map_err(|e| OmniError::Io(format!("{}: {}", path.display(), e)))?;
    let config: Config = serde_json::from_str(&raw)
        .map_err(|e| OmniError::InvalidConfig(format!("{}: {}", path.display(), e)))?;
    validate(&config)?;
    Ok((config, path.to_path_buf(), false))
}

pub fn save(config: &Config, path: &Path) -> Result<(), OmniError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let raw = serde_json::to_string_pretty(config).map_err(|e| OmniError::Io(e.to_string()))?;
    std::fs::write(path, raw + "\n")?;
    Ok(())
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
        return Err(OmniError::InvalidConfig(
            "tax.gst_rate_percent must be >= 0".into(),
        ));
    }
    if config.labor.default_rate < 0.0 {
        return Err(OmniError::InvalidConfig(
            "labor.default_rate must be >= 0".into(),
        ));
    }
    if config.margin.default_percent < 0.0 {
        return Err(OmniError::InvalidConfig(
            "margin.default_percent must be >= 0".into(),
        ));
    }
    if config.electricity.flat_rate_per_kwh < 0.0 {
        return Err(OmniError::InvalidConfig(
            "electricity.flat_rate_per_kwh must be >= 0".into(),
        ));
    }
    validate_mode(&config.electricity.mode)?;
    validate_slabs(&config.electricity.msedcl_slabs)?;
    validate_enclosures(&config.profiles.printers)?;
    Ok(())
}

fn validate_enclosures(printers: &[PrinterProfile]) -> Result<(), OmniError> {
    for (i, printer) in printers.iter().enumerate() {
        let Some(enclosure) = &printer.enclosure else {
            continue;
        };
        if enclosure.heater_watts < 0.0 {
            return Err(OmniError::InvalidConfig(format!(
                "profiles.printers[{}].enclosure.heater_watts must be >= 0, got {}",
                i, enclosure.heater_watts
            )));
        }
        if enclosure.heat_after_hours < 0.0 {
            return Err(OmniError::InvalidConfig(format!(
                "profiles.printers[{}].enclosure.heat_after_hours must be >= 0, got {}",
                i, enclosure.heat_after_hours
            )));
        }
    }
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
        if let Some(max) = slab.max_units
            && max <= slab.min_units
        {
            return Err(OmniError::InvalidConfig(format!(
                "msedcl_slabs[{}]: max_units ({}) must be greater than min_units ({})",
                i, max, slab.min_units
            )));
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
