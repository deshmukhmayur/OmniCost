use crate::config::Slab;

pub fn format_inr(amount: f64, symbol: &str) -> String {
    let rounded = (amount * 100.0).round() / 100.0;
    let negative = rounded < 0.0;
    let s = format!("{:.2}", rounded.abs());
    let (int_part, dec_part) = s.split_once('.').unwrap();
    let grouped = group_indian(int_part);
    format!(
        "{}{}{}.{}",
        if negative { "-" } else { "" },
        symbol,
        grouped,
        dec_part
    )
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
}
