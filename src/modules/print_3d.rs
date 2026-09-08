use crate::config::Slab;
use crate::core::finance::{
    energy_cost_flat, final_price, gst_amount, margin_amount, material_cost, walk_slabs,
    TierResult,
};
use crate::core::types::CostBreakdown;
use crate::core::CalculationModule;

#[derive(Debug, Clone, PartialEq)]
pub enum ElectricityMode {
    Flat,
    Slabs,
}

#[derive(Debug, Clone)]
pub struct ElectricitySettings {
    pub mode: ElectricityMode,
    pub flat_rate_per_kwh: f64,
    pub slabs: Vec<Slab>,
}

/// Fully-resolved inputs for a 3D print job. All values are concrete;
/// resolution (profile lookup, flag override, config default) happens before
/// construction so `calculate` stays pure math.
#[derive(Debug, Clone)]
pub struct Print3dInputs {
    pub weight_grams: f64,
    pub duration_hours: f64,
    pub power_watts: f64,
    pub spool_cost_per_kg: f64,
    pub wear_cost_per_hour: f64,
    pub labor_hours: f64,
    pub labor_rate: f64,
    pub margin_percent: f64,
    pub gst_enabled: bool,
    pub gst_rate_percent: f64,
    pub electricity: ElectricitySettings,
}

impl CalculationModule for Print3dInputs {
    fn calculate(&self) -> CostBreakdown {
        let material_cost_v = material_cost(self.weight_grams, self.spool_cost_per_kg);
        let material_detail = format!(
            "{:.0} g @ {}/kg",
            self.weight_grams,
            crate::core::finance::format_inr(self.spool_cost_per_kg, "₹")
        );

        let kwh = (self.power_watts / 1000.0) * self.duration_hours;
        let energy_lines: Vec<(String, f64)> = match self.electricity.mode {
            ElectricityMode::Flat => {
                let cost = energy_cost_flat(kwh, self.electricity.flat_rate_per_kwh);
                vec![(
                    format!(
                        "{:.3} kWh @ {}/kWh",
                        kwh,
                        crate::core::finance::format_inr(self.electricity.flat_rate_per_kwh, "₹")
                    ),
                    cost,
                )]
            }
            ElectricityMode::Slabs => walk_slabs(kwh, &self.electricity.slabs)
                .iter()
                .map(|t: &TierResult| {
                    (
                        format!(
                            "{:.3} kWh @ {}/kWh",
                            t.units,
                            crate::core::finance::format_inr(t.rate, "₹")
                        ),
                        t.cost,
                    )
                })
                .collect(),
        };
        let energy_total: f64 = energy_lines.iter().map(|(_, c)| c).sum();

        let wear_cost = self.duration_hours * self.wear_cost_per_hour;
        let wear_detail = format!(
            "{:.1} h @ {}/h",
            self.duration_hours,
            crate::core::finance::format_inr(self.wear_cost_per_hour, "₹")
        );

        let labor_cost = self.labor_hours * self.labor_rate;
        let labor_detail = format!(
            "{:.1} h @ {}/h",
            self.labor_hours,
            crate::core::finance::format_inr(self.labor_rate, "₹")
        );

        let base_cost = material_cost_v + energy_total + wear_cost + labor_cost;
        let margin_amount_v = margin_amount(base_cost, self.margin_percent);
        let after_margin = base_cost + margin_amount_v;
        let gst_amount_v = if self.gst_enabled {
            gst_amount(after_margin, self.gst_rate_percent)
        } else {
            0.0
        };
        let final_price_v =
            final_price(base_cost, self.margin_percent, self.gst_rate_percent, self.gst_enabled);

        CostBreakdown {
            material_cost: material_cost_v,
            material_detail,
            energy_lines,
            wear_cost,
            wear_detail,
            labor_cost,
            labor_detail,
            base_cost,
            margin_percent: self.margin_percent,
            margin_amount: margin_amount_v,
            gst_enabled: self.gst_enabled,
            gst_rate_percent: self.gst_rate_percent,
            gst_amount: gst_amount_v,
            final_price: final_price_v,
        }
    }
}