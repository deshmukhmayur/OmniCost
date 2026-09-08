use crate::config::Slab;

pub fn format_inr(amount: f64, symbol: &str) -> String {
    let rounded = (amount * 100.0).round() / 100.0;
    let negative = rounded < 0.0;
    let s = format!("{:.2}", rounded.abs());
    let (int_part, dec_part) = s.split_once('.').unwrap();
    let grouped = group_indian(int_part);
    format!("{}{}{}.{}", if negative { "-" } else { "" }, symbol, grouped, dec_part)
}

fn group_indian(digits: &str) -> String {
    let n = digits.len();
    if n <= 3 {
        return digits.to_string();
    }
    let (rest, last3) = digits.split_at(n - 3);
    let mut groups: Vec<String> = Vec::new();
    let bytes = rest.as_bytes();
    let mut i = bytes.len();
    while i > 2 {
        groups.push(String::from_utf8_lossy(&bytes[i - 2..i]).to_string());
        i -= 2;
    }
    if i > 0 {
        groups.push(String::from_utf8_lossy(&bytes[..i]).to_string());
    }
    groups.reverse();
    format!("{},{}", groups.join(","), last3)
}

pub fn material_cost(weight_grams: f64, cost_per_kg: f64) -> f64 {
    (weight_grams / 1000.0) * cost_per_kg
}

pub fn energy_cost_flat(kwh: f64, rate_per_kwh: f64) -> f64 {
    kwh * rate_per_kwh
}

#[derive(Debug, Clone, PartialEq)]
pub struct TierResult {
    pub units: f64,
    pub rate: f64,
    pub cost: f64,
}

/// Telescopic slab walk: each tier's capacity is `max - min` when `min == 0`
/// (a "0-100" tier bills the first 100 units) and `max - min + 1` otherwise
/// (a "101-300" tier bills 200 units). The top tier must be open-ended.
pub fn walk_slabs(kwh: f64, slabs: &[Slab]) -> Vec<TierResult> {
    let mut remaining = kwh;
    let mut out = Vec::new();
    for slab in slabs {
        if remaining <= 0.0 {
            break;
        }
        let capacity = match slab.max_units {
            None => f64::INFINITY,
            Some(max) => {
                let base = max - slab.min_units;
                if slab.min_units == 0.0 {
                    base
                } else {
                    base + 1.0
                }
            }
        };
        let units = remaining.min(capacity);
        if units > 0.0 {
            out.push(TierResult {
                units,
                rate: slab.rate,
                cost: units * slab.rate,
            });
            remaining -= units;
        }
    }
    out
}

pub fn margin_amount(base_cost: f64, margin_percent: f64) -> f64 {
    base_cost * (margin_percent / 100.0)
}

pub fn gst_amount(taxable: f64, gst_rate_percent: f64) -> f64 {
    taxable * (gst_rate_percent / 100.0)
}

/// Corrected spec formula: margin applies to base, then GST on the margined amount.
/// `Final = Base * (1 + margin/100) * (1 + gst/100)`
pub fn final_price(base_cost: f64, margin_percent: f64, gst_rate_percent: f64, gst_enabled: bool) -> f64 {
    let after_margin = base_cost * (1.0 + margin_percent / 100.0);
    if gst_enabled {
        after_margin * (1.0 + gst_rate_percent / 100.0)
    } else {
        after_margin
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indian_grouping() {
        assert_eq!(format_inr(1000.0, "₹"), "₹1,000.00");
        assert_eq!(format_inr(100000.0, "₹"), "₹1,00,000.00");
        assert_eq!(format_inr(1250.5, "₹"), "₹1,250.50");
        assert_eq!(format_inr(102.0, "₹"), "₹102.00");
        assert_eq!(format_inr(12345678.9, "₹"), "₹1,23,45,678.90");
    }

    #[test]
    fn material_cost_grams_to_kg() {
        assert!((material_cost(85.0, 1200.0) - 102.0).abs() < 1e-9);
    }

    #[test]
    fn flat_energy_full_precision() {
        let kwh = 150.0 / 1000.0 * 4.5;
        assert!((energy_cost_flat(kwh, 8.5) - 5.7375).abs() < 1e-9);
    }
}
