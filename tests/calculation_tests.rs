use omnicost::config::{default_config, Slab};
use omnicost::core::finance::{
    final_price, format_inr, gst_amount, margin_amount, material_cost, walk_slabs,
};
use omnicost::modules::print_3d::{ElectricityMode, ElectricitySettings, Print3dInputs};
use omnicost::core::CalculationModule;

fn slabs() -> Vec<Slab> {
    default_config().electricity.msedcl_slabs
}

fn make_inputs(mode: ElectricitySettings) -> Print3dInputs {
    Print3dInputs {
        weight_grams: 85.0,
        duration_hours: 4.5,
        power_watts: 150.0,
        spool_cost_per_kg: 1200.0,
        wear_cost_per_hour: 5.0,
        labor_hours: 0.5,
        labor_rate: 200.0,
        margin_percent: 20.0,
        gst_enabled: true,
        gst_rate_percent: 18.0,
        electricity: mode,
    }
}

#[test]
fn material_cost_math() {
    assert!((material_cost(85.0, 1200.0) - 102.0).abs() < 1e-9);
}

#[test]
fn energy_flat_full_precision() {
    let b = make_inputs(ElectricitySettings {
        mode: ElectricityMode::Flat,
        flat_rate_per_kwh: 8.5,
        slabs: vec![],
    })
    .calculate();
    // 150 W x 4.5 h = 0.675 kWh @ 8.50 = 5.7375 (no rounding inside)
    assert!((b.energy_lines[0].1 - 5.7375).abs() < 1e-9);
    assert!((b.material_cost - 102.0).abs() < 1e-9);
    assert!((b.wear_cost - 22.5).abs() < 1e-9);
    assert!((b.labor_cost - 100.0).abs() < 1e-9);
    assert!((b.base_cost - 230.2375).abs() < 1e-9);
    assert!((b.margin_amount - 46.0475).abs() < 1e-9);
    assert!((b.gst_amount - 49.73130).abs() < 1e-6);
    assert!((b.final_price - 326.01630).abs() < 1e-6);
    // Corrected formula: Base * 1.2 * 1.18
    assert!((b.final_price - b.base_cost * 1.2 * 1.18).abs() < 1e-9);
}

#[test]
fn slab_walker_telescopic_split() {
    let tiers = walk_slabs(350.0, &slabs());
    assert_eq!(tiers.len(), 3);
    assert!((tiers[0].units - 100.0).abs() < 1e-9);
    assert!((tiers[0].rate - 5.5).abs() < 1e-9);
    assert!((tiers[1].units - 200.0).abs() < 1e-9);
    assert!((tiers[1].rate - 8.9).abs() < 1e-9);
    assert!((tiers[2].units - 50.0).abs() < 1e-9);
    assert!((tiers[2].rate - 12.5).abs() < 1e-9);
}

#[test]
fn slab_walker_boundaries() {
    // exactly 100 units: single tier
    let tiers = walk_slabs(100.0, &slabs());
    assert_eq!(tiers.len(), 1);
    assert!((tiers[0].units - 100.0).abs() < 1e-9);
    // fractional spill into second tier
    let tiers = walk_slabs(100.5, &slabs());
    assert_eq!(tiers.len(), 2);
    assert!((tiers[0].units - 100.0).abs() < 1e-9);
    assert!((tiers[1].units - 0.5).abs() < 1e-9);
    // 301 boundary: exactly 100 + 200 + 1
    let tiers = walk_slabs(301.0, &slabs());
    assert_eq!(tiers.len(), 3);
    assert!((tiers[2].units - 1.0).abs() < 1e-9);
    // single-tier config
    let single = vec![Slab { min_units: 0.0, max_units: None, rate: 7.0 }];
    let tiers = walk_slabs(42.0, &single);
    assert_eq!(tiers.len(), 1);
    assert!((tiers[0].units - 42.0).abs() < 1e-9);
    assert!((tiers[0].cost - 294.0).abs() < 1e-9);
}

#[test]
fn margin_and_gst_order() {
    // Final = Base * (1 + m) * (1 + gst); assert intermediates separately
    let base = 228.21;
    let m = margin_amount(base, 20.0);
    assert!((m - 45.642).abs() < 1e-9);
    let g = gst_amount(base + m, 18.0);
    assert!((g - 49.29336).abs() < 1e-6);
    assert!((final_price(base, 20.0, 18.0, true) - (base * 1.2 * 1.18)).abs() < 1e-9);
    assert!((final_price(base, 20.0, 18.0, false) - (base * 1.2)).abs() < 1e-9);
}

#[test]
fn inr_formatter() {
    assert_eq!(format_inr(1000.0, "₹"), "₹1,000.00");
    assert_eq!(format_inr(100000.0, "₹"), "₹1,00,000.00");
    assert_eq!(format_inr(1250.5, "₹"), "₹1,250.50");
    // paise rounding at display only: 5.7375 -> ₹5.74
    assert_eq!(format_inr(5.7375, "₹"), "₹5.74");
}

#[test]
fn slab_mode_produces_energy_rows() {
    let b = make_inputs(ElectricitySettings {
        mode: ElectricityMode::Slabs,
        flat_rate_per_kwh: 8.5,
        slabs: slabs(),
    })
    .calculate();
    // 0.675 kWh falls entirely in the first tier
    assert_eq!(b.energy_lines.len(), 1);
    assert!((b.energy_lines[0].1 - 0.675 * 5.5).abs() < 1e-9);
}
