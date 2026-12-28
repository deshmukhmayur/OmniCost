//! 3D-printing domain module: facts about a print, turned into a Project.

use crate::core::engine::{CostLine, Project};
use crate::core::finance::format_inr;

/// Facts about one print. Pricing (labor rate, electricity, margin, GST)
/// belongs to the maker and lives in `core::engine::Pricing`.
#[derive(Debug, Clone)]
pub struct PrintFacts {
    pub weight_grams: f64,
    pub duration_hours: f64,
    pub power_watts: f64,
    /// Enclosure heater draw, on top of `power_watts`; zero means no heater.
    pub enclosure_watts: f64,
    /// Shorter prints leave the enclosure heater off.
    pub enclosure_min_hours: f64,
    pub spool_cost_per_kg: f64,
    pub wear_cost_per_hour: f64,
    pub labor_hours: f64,
}

impl PrintFacts {
    pub fn to_project(&self) -> Project {
        let enclosure_hours = if self.duration_hours >= self.enclosure_min_hours {
            self.duration_hours
        } else {
            0.0
        };
        let printer_wh = self.power_watts * self.duration_hours;
        let enclosure_wh = self.enclosure_watts * enclosure_hours;
        Project {
            cost_lines: vec![
                CostLine {
                    label: "Material".into(),
                    quantity: self.weight_grams / 1000.0,
                    rate: self.spool_cost_per_kg,
                    detail: format!(
                        "{:.0} g @ {}/kg",
                        self.weight_grams,
                        format_inr(self.spool_cost_per_kg, "₹")
                    ),
                },
                CostLine {
                    label: "Wear".into(),
                    quantity: self.duration_hours,
                    rate: self.wear_cost_per_hour,
                    detail: format!(
                        "{:.1} h @ {}/h",
                        self.duration_hours,
                        format_inr(self.wear_cost_per_hour, "₹")
                    ),
                },
            ],
            kwh: Some((printer_wh + enclosure_wh) / 1000.0),
            labor_hours: self.labor_hours,
        }
    }
}
