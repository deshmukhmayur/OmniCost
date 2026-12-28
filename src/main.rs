use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use colored::Colorize;
use omnicost::config::{self, Config, ElectricityConfig, MaterialProfile, PrinterProfile, Slab};
use omnicost::core::engine::{self, ElectricityMode, ElectricityPricing, Estimate, Pricing};
use omnicost::core::finance::format_inr;
use omnicost::errors::OmniError;
use omnicost::modules::print_3d::PrintFacts;
use std::path::PathBuf;

#[derive(Parser)]
#[command(
    name = "omnicost",
    version,
    about = "Estimate the true cost of creative projects"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Estimate the cost of a project
    Calculate {
        #[command(subcommand)]
        kind: CalculateKind,
    },
    /// View or edit the configuration
    Config {
        #[command(subcommand)]
        sub: ConfigSub,
    },
}

#[derive(Subcommand)]
enum CalculateKind {
    /// 3D printing job estimate
    #[command(name = "3d-print")]
    Print3d(Print3dArgs),
}

#[derive(clap::Args)]
struct Print3dArgs {
    /// Filament used, in grams
    #[arg(long)]
    weight_grams: Option<f64>,
    /// Print duration, in hours
    #[arg(long)]
    time_hours: Option<f64>,
    /// Filament cost per kg (overrides --material profile)
    #[arg(long)]
    spool_cost: Option<f64>,
    /// Printer power draw in watts (overrides --printer profile)
    #[arg(long)]
    power_watts: Option<f64>,
    /// Equipment wear cost per hour (overrides --printer profile; defaults to 0)
    #[arg(long)]
    wear_cost_per_hour: Option<f64>,
    /// Billable labor hours
    #[arg(long)]
    labor_hours: Option<f64>,
    /// Labor rate per hour (defaults to config labor.default_rate)
    #[arg(long)]
    labor_rate: Option<f64>,
    /// Profit margin percent (defaults to config margin.default_percent)
    #[arg(long)]
    margin_percent: Option<f64>,
    /// Printer profile name from config
    #[arg(long)]
    printer: Option<String>,
    /// Material profile name from config
    #[arg(long)]
    material: Option<String>,
    /// Skip GST for this estimate
    #[arg(long)]
    no_gst: bool,
    /// Path to config file (overrides OMNICOST_CONFIG)
    #[arg(long)]
    config: Option<PathBuf>,
}

#[derive(Subcommand)]
enum ConfigSub {
    /// Print the resolved configuration
    Show {
        #[arg(long)]
        config: Option<PathBuf>,
    },
    /// Set the flat electricity rate and/or mode
    #[command(name = "set-electricity")]
    SetElectricity {
        /// Flat rate per kWh
        #[arg(long)]
        rate: Option<f64>,
        /// Electricity mode: flat or slabs
        #[arg(long)]
        mode: Option<String>,
        #[arg(long)]
        config: Option<PathBuf>,
    },
}

fn main() {
    let cli = Cli::parse();
    if let Err(err) = run(cli) {
        let code = err
            .downcast_ref::<OmniError>()
            .map(|e| e.exit_code())
            .unwrap_or(1);
        eprintln!("omnicost: {:#}", err);
        std::process::exit(code);
    }
}

fn run(cli: Cli) -> Result<()> {
    match cli.command {
        Commands::Calculate { kind } => match kind {
            CalculateKind::Print3d(args) => cmd_calculate_print3d(args),
        },
        Commands::Config { sub } => match sub {
            ConfigSub::Show { config: path } => cmd_config_show(path),
            ConfigSub::SetElectricity {
                rate,
                mode,
                config: path,
            } => cmd_config_set_electricity(rate, mode, path),
        },
    }
}

fn load_config(flag: Option<&PathBuf>) -> Result<(Config, PathBuf)> {
    let path = config::resolve_config_path(flag.as_ref().map(|p| p.as_path()));
    let (cfg, path, created) = config::load(&path)
        .map_err(anyhow::Error::from)
        .context("failed to load config")?;
    if created {
        eprintln!("Created default config at {}", path.display());
    }
    Ok((cfg, path))
}

fn cmd_calculate_print3d(args: Print3dArgs) -> Result<()> {
    if let Some(w) = args.weight_grams
        && w <= 0.0
    {
        return Err(OmniError::InvalidInput(format!(
            "--weight-grams must be a positive number, got {}",
            w
        ))
        .into());
    }
    if let Some(t) = args.time_hours
        && t <= 0.0
    {
        return Err(OmniError::InvalidInput(format!(
            "--time-hours must be a positive number, got {}",
            t
        ))
        .into());
    }

    let (cfg, _path) = load_config(args.config.as_ref())?;
    let (facts, pricing) = resolve_print3d(&cfg, &args)?;
    let estimate = engine::price(&facts.to_project(), &pricing);
    render_print3d(
        &cfg,
        &estimate,
        pricing.electricity.mode == ElectricityMode::Slabs,
    );
    Ok(())
}

fn resolve_print3d(cfg: &Config, args: &Print3dArgs) -> Result<(PrintFacts, Pricing), OmniError> {
    let weight_grams = args
        .weight_grams
        .ok_or_else(|| OmniError::MissingInput("--weight-grams is required".into()))?;
    let duration_hours = args
        .time_hours
        .ok_or_else(|| OmniError::MissingInput("--time-hours is required".into()))?;

    let printer: Option<PrinterProfile> = match &args.printer {
        Some(name) => Some(
            cfg.profiles
                .printers
                .iter()
                .find(|p| &p.name == name)
                .ok_or_else(|| {
                    OmniError::MissingInput(format!(
                        "printer profile {:?} not found in config",
                        name
                    ))
                })?
                .clone(),
        ),
        None => None,
    };

    let material: Option<MaterialProfile> = match &args.material {
        Some(name) => Some(
            cfg.profiles
                .materials
                .iter()
                .find(|m| &m.name == name)
                .ok_or_else(|| {
                    OmniError::MissingInput(format!(
                        "material profile {:?} not found in config",
                        name
                    ))
                })?
                .clone(),
        ),
        None => None,
    };

    let power_watts = args
        .power_watts
        .or_else(|| printer.as_ref().map(|p| p.power_watts))
        .ok_or_else(|| {
            OmniError::MissingInput(
                "power draw is required: pass --power-watts or --printer <profile>".into(),
            )
        })?;

    let enclosure_watts = printer
        .as_ref()
        .and_then(|p| p.enclosure_watts)
        .unwrap_or(0.0);
    let enclosure_min_hours = printer
        .as_ref()
        .and_then(|p| p.enclosure_min_hours)
        .unwrap_or(0.0);

    let wear_cost_per_hour = args
        .wear_cost_per_hour
        .or_else(|| printer.as_ref().and_then(|p| p.wear_cost_per_hour))
        .unwrap_or(0.0);

    let spool_cost_per_kg = args
        .spool_cost
        .or_else(|| material.as_ref().map(|m| m.cost_per_kg))
        .ok_or_else(|| {
            OmniError::MissingInput(
                "material cost is required: pass --spool-cost or --material <profile>".into(),
            )
        })?;

    let labor_rate = args.labor_rate.unwrap_or(cfg.labor.default_rate);
    let labor_hours = args.labor_hours.unwrap_or(0.0);
    let margin_percent = args.margin_percent.unwrap_or(cfg.margin.default_percent);
    let gst_enabled = cfg.tax.enable_gst && !args.no_gst;

    let mode = match cfg.electricity.mode.as_str() {
        "flat" => ElectricityMode::Flat,
        "slabs" => ElectricityMode::Slabs,
        other => {
            return Err(OmniError::InvalidConfig(format!(
                "electricity.mode must be \"flat\" or \"slabs\", got {:?}",
                other
            )));
        }
    };

    let facts = PrintFacts {
        weight_grams,
        duration_hours,
        power_watts,
        enclosure_watts,
        enclosure_min_hours,
        spool_cost_per_kg,
        wear_cost_per_hour,
        labor_hours,
    };
    let pricing = Pricing {
        labor_rate,
        margin_percent,
        gst_enabled,
        gst_rate_percent: cfg.tax.gst_rate_percent,
        electricity: ElectricityPricing {
            mode,
            flat_rate_per_kwh: cfg.electricity.flat_rate_per_kwh,
            slabs: cfg.electricity.msedcl_slabs.clone(),
        },
    };
    Ok((facts, pricing))
}

/// Rows the renderer shows: every row except those that cost exactly ₹0.
/// A sub-paisa nonzero row still counts in the base cost, so it is shown.
fn visible_rows(e: &Estimate) -> impl Iterator<Item = &engine::EstimateRow> {
    e.rows.iter().filter(|r| r.cost != 0.0)
}

fn render_print3d(cfg: &Config, b: &Estimate, slab_mode: bool) {
    let sym = &cfg.symbol;
    println!(" OmniCost — 3D Print Estimate\n");
    println!("{:<14}{:<30}{:>12}", "Component", "Detail", "Cost");
    println!("{}", "─".repeat(56));
    for row in visible_rows(b) {
        println!(
            "{:<14}{:<30}{:>12}",
            row.label,
            row.detail,
            format_inr(row.cost, sym)
        );
    }
    println!("{}", "─".repeat(56));
    println!("{:<44}{:>12}", "Base cost", format_inr(b.base_cost, sym));
    if b.margin_percent > 0.0 {
        println!(
            "{:<44}{:>12}",
            format!("Margin +{}%", trim_num(b.margin_percent)),
            format_inr(b.margin_amount, sym)
        );
    }
    if b.gst_enabled {
        println!(
            "{:<44}{:>12}",
            format!("GST {}%", trim_num(b.gst_rate_percent)),
            format_inr(b.gst_amount, sym)
        );
    }
    println!("{}", "─".repeat(56));
    println!(
        "{:<44}{:>12}",
        "FINAL PRICE".bold(),
        format_inr(b.final_price, sym).bold().green()
    );
    if slab_mode {
        println!(
            "\n{}",
            "Note: slab mode treats this job's consumption as billable units (telescopic tiers)."
                .yellow()
        );
    }
}

fn trim_num(v: f64) -> String {
    let s = format!("{:.2}", v);
    let s = s.trim_end_matches('0').trim_end_matches('.');
    s.to_string()
}

fn cmd_config_show(path: Option<PathBuf>) -> Result<()> {
    let (cfg, _) = load_config(path.as_ref())?;
    println!("{}", serde_json::to_string_pretty(&cfg)?);
    Ok(())
}

fn cmd_config_set_electricity(
    rate: Option<f64>,
    mode: Option<String>,
    path: Option<PathBuf>,
) -> Result<()> {
    if rate.is_none() && mode.is_none() {
        return Err(
            OmniError::InvalidInput("nothing to set: pass --rate and/or --mode".into()).into(),
        );
    }
    if let Some(r) = rate
        && r < 0.0
    {
        return Err(OmniError::InvalidInput(format!("--rate must be >= 0, got {}", r)).into());
    }
    let (mut cfg, path) = load_config(path.as_ref())?;
    if let Some(r) = rate {
        cfg.electricity.flat_rate_per_kwh = r;
    }
    if let Some(m) = mode {
        config::validate_mode(&m)?;
        if m == "slabs" && cfg.electricity.msedcl_slabs.is_empty() {
            return Err(OmniError::InvalidConfig(
                "cannot switch to slab mode: no msedcl_slabs defined in config".into(),
            )
            .into());
        }
        cfg.electricity.mode = m;
    }
    // Re-validate whole config (slab shapes etc.) before persisting.
    config::validate(&cfg)?;
    config::save(&cfg, &path)?;
    println!("Updated {}", path.display());
    Ok(())
}

// Keep serde types referenced for config round-trip clarity.
#[allow(dead_code)]
fn _type_witness(_: &ElectricityConfig, _: &Slab) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renderer_hides_only_rows_costing_exactly_zero() {
        let row = |label: &str, cost: f64| engine::EstimateRow {
            label: label.into(),
            detail: String::new(),
            cost,
        };
        let e = Estimate {
            rows: vec![
                row("Material", 102.0),
                row("Wear", 0.0),
                row("Energy", 0.001),
                row("Labor", 0.0),
            ],
            base_cost: 102.001,
            margin_percent: 0.0,
            margin_amount: 0.0,
            gst_enabled: false,
            gst_rate_percent: 0.0,
            gst_amount: 0.0,
            final_price: 102.001,
        };
        let shown: Vec<&str> = visible_rows(&e).map(|r| r.label.as_str()).collect();
        assert_eq!(shown, ["Material", "Energy"]);
    }

    fn test_config() -> Config {
        config::default_config()
    }

    fn args(weight: Option<f64>, time: Option<f64>) -> Print3dArgs {
        Print3dArgs {
            weight_grams: weight,
            time_hours: time,
            spool_cost: None,
            power_watts: None,
            wear_cost_per_hour: None,
            labor_hours: None,
            labor_rate: None,
            margin_percent: None,
            printer: None,
            material: None,
            no_gst: false,
            config: None,
        }
    }

    #[test]
    fn profile_lookup_and_flag_override() {
        let cfg = test_config();
        let mut a = args(Some(85.0), Some(4.5));
        a.printer = Some("Ender-3 V2".into());
        a.material = Some("Generic PLA".into());
        let (facts, pricing) = resolve_print3d(&cfg, &a).unwrap();
        assert_eq!(facts.power_watts, 120.0);
        assert_eq!(facts.spool_cost_per_kg, 1000.0);
        assert_eq!(facts.wear_cost_per_hour, 5.0);
        assert_eq!(pricing.labor_rate, 200.0);
        assert_eq!(pricing.margin_percent, cfg.margin.default_percent);
        assert!(pricing.gst_enabled);

        a.power_watts = Some(300.0);
        a.spool_cost = Some(1500.0);
        a.no_gst = true;
        a.labor_rate = Some(350.0);
        a.margin_percent = Some(35.0);
        let (facts, pricing) = resolve_print3d(&cfg, &a).unwrap();
        assert_eq!(facts.power_watts, 300.0);
        assert_eq!(facts.spool_cost_per_kg, 1500.0);
        assert!(!pricing.gst_enabled);
        assert_eq!(pricing.labor_rate, 350.0);
        assert_eq!(pricing.margin_percent, 35.0);
    }

    #[test]
    fn wear_defaults_to_zero_without_profile() {
        let cfg = test_config();
        let mut a = args(Some(85.0), Some(4.5));
        a.power_watts = Some(150.0);
        a.spool_cost = Some(1200.0);
        let (facts, _) = resolve_print3d(&cfg, &a).unwrap();
        assert_eq!(facts.wear_cost_per_hour, 0.0);
    }

    #[test]
    fn enclosure_comes_from_the_printer_profile_and_defaults_to_none() {
        let mut cfg = test_config();
        let mut a = args(Some(85.0), Some(4.5));
        a.printer = Some("Ender-3 V2".into());
        a.material = Some("Generic PLA".into());
        let (facts, _) = resolve_print3d(&cfg, &a).unwrap();
        assert_eq!(facts.enclosure_watts, 0.0);
        assert_eq!(facts.enclosure_min_hours, 0.0);

        cfg.profiles.printers[0].enclosure_watts = Some(200.0);
        cfg.profiles.printers[0].enclosure_min_hours = Some(10.0);
        let (facts, _) = resolve_print3d(&cfg, &a).unwrap();
        assert_eq!(facts.enclosure_watts, 200.0);
        assert_eq!(facts.enclosure_min_hours, 10.0);
    }

    #[test]
    fn missing_required_inputs_error() {
        let cfg = test_config();
        let err = resolve_print3d(&cfg, &args(None, Some(4.5))).unwrap_err();
        assert!(matches!(err, OmniError::MissingInput(_)));
        let err = resolve_print3d(&cfg, &args(Some(85.0), None)).unwrap_err();
        assert!(matches!(err, OmniError::MissingInput(_)));
        let mut a = args(Some(85.0), Some(4.5));
        a.printer = Some("Prusa XL".into());
        let err = resolve_print3d(&cfg, &a).unwrap_err();
        assert!(matches!(err, OmniError::MissingInput(_)));
    }

    #[test]
    fn full_resolution_end_to_end() {
        let cfg = test_config();
        let mut a = args(Some(85.0), Some(4.5));
        a.spool_cost = Some(1200.0);
        a.power_watts = Some(150.0);
        a.wear_cost_per_hour = Some(5.0);
        a.labor_hours = Some(0.5);
        a.labor_rate = Some(200.0);
        a.margin_percent = Some(20.0);
        let (facts, pricing) = resolve_print3d(&cfg, &a).unwrap();
        let b = engine::price(&facts.to_project(), &pricing);
        assert!((b.base_cost - 230.2375).abs() < 1e-9);
        assert!((b.margin_amount - 46.0475).abs() < 1e-9);
        assert!((b.gst_amount - 49.73130).abs() < 1e-6);
        assert!((b.final_price - 326.01630).abs() < 1e-6);
    }
}
