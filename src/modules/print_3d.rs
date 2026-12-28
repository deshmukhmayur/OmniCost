//! 3D-printing domain module: facts about a print, turned into a Project.

use crate::config::EnclosureProfile;
use crate::core::engine::{CostLine, Project};
use crate::core::finance::format_inr;

/// Facts about one print. Pricing (labor rate, electricity, margin, GST)
/// belongs to the maker and lives in `core::engine::Pricing`.
#[derive(Debug, Clone)]
pub struct PrintFacts {
    pub weight_grams: f64,
    pub duration_hours: f64,
    pub power_watts: f64,
    pub spool_cost_per_kg: f64,
    pub wear_cost_per_hour: f64,
    pub labor_hours: f64,
    /// Absent means no heated enclosure.
    pub enclosure: Option<EnclosureProfile>,
}

impl PrintFacts {
    /// Energy used by the printer and, on long prints, its heated enclosure.
    fn kwh(&self) -> f64 {
        let enclosure_wh = match &self.enclosure {
            Some(e) => e.heater_watts * (self.duration_hours - e.heat_after_hours).max(0.0),
            None => 0.0,
        };
        (self.power_watts * self.duration_hours + enclosure_wh) / 1000.0
    }

    pub fn to_project(&self) -> Project {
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
            kwh: Some(self.kwh()),
            labor_hours: self.labor_hours,
        }
    }
}
