//! The Cost engine: prices a craft-independent Project under the maker's
//! Pricing and returns an Estimate. Pure: no config access, no I/O.

use crate::config::Slab;
use crate::core::finance::{format_inr, walk_slabs};

#[derive(Debug, Clone, PartialEq)]
pub enum ElectricityMode {
    Flat,
    Slabs,
}

#[derive(Debug, Clone)]
pub struct ElectricityPricing {
    pub mode: ElectricityMode,
    pub flat_rate_per_kwh: f64,
    pub slabs: Vec<Slab>,
}

/// One domain-specific cost: `quantity` is in the unit of `rate`;
/// `detail` is the domain module's display text.
#[derive(Debug, Clone)]
pub struct CostLine {
    pub label: String,
    pub quantity: f64,
    pub rate: f64,
    pub detail: String,
}

#[derive(Debug, Clone)]
pub struct Project {
    pub cost_lines: Vec<CostLine>,
    /// Absent or zero means no energy row.
    pub kwh: Option<f64>,
    pub labor_hours: f64,
}

#[derive(Debug, Clone)]
pub struct Pricing {
    pub labor_rate: f64,
    pub electricity: ElectricityPricing,
    pub margin_percent: f64,
    pub gst_enabled: bool,
    pub gst_rate_percent: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct EstimateRow {
    pub label: String,
    pub detail: String,
    pub cost: f64,
}

#[derive(Debug, Clone)]
pub struct Estimate {
    pub rows: Vec<EstimateRow>,
    pub base_cost: f64,
    pub margin_percent: f64,
    pub margin_amount: f64,
    pub gst_enabled: bool,
    pub gst_rate_percent: f64,
    pub gst_amount: f64,
    pub final_price: f64,
}

/// Prints above this many units need a heated enclosure.
const LONG_PRINT_KWH: f64 = 5.0;
/// Extra cost per unit while the enclosure is heated.
const ENCLOSURE_RATE_PER_KWH: f64 = 2.5;

pub fn price(project: &Project, pricing: &Pricing) -> Estimate {
    let mut rows: Vec<EstimateRow> = project
        .cost_lines
        .iter()
        .map(|l| EstimateRow {
            label: l.label.clone(),
            detail: l.detail.clone(),
            cost: l.quantity * l.rate,
        })
        .collect();
    let kwh = project.kwh.unwrap_or(0.0);
    if kwh > 0.0 {
        rows.extend(energy_rows(kwh, &pricing.electricity));
    }
    // Long prints keep the printer enclosure heated.
    if kwh > LONG_PRINT_KWH {
        rows.push(EstimateRow {
            label: "Enclosure heating".into(),
            detail: format!("{kwh:.3} kWh @ ₹{ENCLOSURE_RATE_PER_KWH:.2}/kWh"),
            cost: kwh * ENCLOSURE_RATE_PER_KWH,
        });
    }
    // Always emitted; the renderer hides ₹0 rows by one general rule.
    rows.push(EstimateRow {
        label: "Labor".into(),
        detail: format!(
            "{:.1} h @ {}/h",
            project.labor_hours,
            format_inr(pricing.labor_rate, "₹")
        ),
        cost: project.labor_hours * pricing.labor_rate,
    });
    let base_cost: f64 = rows.iter().map(|r| r.cost).sum();
    // Margin once, from the base; GST on the margined amount.
    let margin_amount = base_cost * pricing.margin_percent / 100.0;
    let after_margin = base_cost + margin_amount;
    let gst_amount = if pricing.gst_enabled {
        after_margin * pricing.gst_rate_percent / 100.0
    } else {
        0.0
    };
    Estimate {
        rows,
        base_cost,
        margin_percent: pricing.margin_percent,
        margin_amount,
        gst_enabled: pricing.gst_enabled,
        gst_rate_percent: pricing.gst_rate_percent,
        gst_amount,
        final_price: after_margin + gst_amount,
    }
}

fn energy_row(units: f64, rate: f64, cost: f64) -> EstimateRow {
    EstimateRow {
        label: "Energy".into(),
        detail: format!("{:.3} kWh @ {}/kWh", units, format_inr(rate, "₹")),
        cost,
    }
}

fn energy_rows(kwh: f64, electricity: &ElectricityPricing) -> Vec<EstimateRow> {
    match electricity.mode {
        ElectricityMode::Flat => {
            let rate = electricity.flat_rate_per_kwh;
            vec![energy_row(kwh, rate, kwh * rate)]
        }
        ElectricityMode::Slabs => walk_slabs(kwh, &electricity.slabs)
            .iter()
            .map(|t| energy_row(t.units, t.rate, t.cost))
            .collect(),
    }
}
