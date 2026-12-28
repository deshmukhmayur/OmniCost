use omnicost::core::engine::{ElectricityMode, ElectricityPricing, Pricing, price};
use omnicost::core::finance::format_inr;
use omnicost::modules::print_3d::PrintFacts;

fn close(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-9, "{a} != {b}");
}

fn reference_print() -> PrintFacts {
    PrintFacts {
        weight_grams: 85.0,
        duration_hours: 4.5,
        power_watts: 150.0,
        enclosure_watts: 0.0,
        spool_cost_per_kg: 1200.0,
        wear_cost_per_hour: 5.0,
        labor_hours: 0.5,
    }
}

fn reference_pricing() -> Pricing {
    Pricing {
        labor_rate: 200.0,
        electricity: ElectricityPricing {
            mode: ElectricityMode::Flat,
            flat_rate_per_kwh: 8.5,
            slabs: vec![],
        },
        margin_percent: 20.0,
        gst_enabled: true,
        gst_rate_percent: 18.0,
    }
}

#[test]
fn print_becomes_material_wear_energy_labor_rows() {
    let e = price(&reference_print().to_project(), &reference_pricing());
    let labels: Vec<&str> = e.rows.iter().map(|r| r.label.as_str()).collect();
    assert_eq!(labels, ["Material", "Wear", "Energy", "Labor"]);
    assert_eq!(e.rows[0].detail, "85 g @ ₹1,200.00/kg");
    close(e.rows[0].cost, 102.0);
    assert_eq!(e.rows[1].detail, "4.5 h @ ₹5.00/h");
    close(e.rows[1].cost, 22.5);
}

#[test]
fn kwh_is_watts_times_hours_over_1000() {
    let project = reference_print().to_project();
    close(project.kwh.unwrap(), 0.675);
    let e = price(&project, &reference_pricing());
    assert_eq!(e.rows[2].detail, "0.675 kWh @ ₹8.50/kWh");
    close(e.rows[2].cost, 5.7375);
}

#[test]
fn enclosure_heating_is_billed_as_energy_at_the_configured_rate() {
    let print = PrintFacts {
        duration_hours: 40.0,
        power_watts: 120.0,
        enclosure_watts: 100.0,
        ..reference_print()
    };
    let project = print.to_project();
    close(project.kwh.unwrap(), 8.8);
    let e = price(&project, &reference_pricing());
    let labels: Vec<&str> = e.rows.iter().map(|r| r.label.as_str()).collect();
    assert_eq!(labels, ["Material", "Wear", "Energy", "Labor"]);
    assert_eq!(e.rows[2].detail, "8.800 kWh @ ₹8.50/kWh");
    close(e.rows[2].cost, 74.8);
}

#[test]
fn reference_print_reproduces_reference_totals() {
    let e = price(&reference_print().to_project(), &reference_pricing());
    close(e.base_cost, 230.2375);
    close(e.margin_amount, 46.0475);
    assert!((e.gst_amount - 49.73130).abs() < 1e-6);
    assert!((e.final_price - 326.01630).abs() < 1e-6);
}

#[test]
fn inr_formatter() {
    assert_eq!(format_inr(1000.0, "₹"), "₹1,000.00");
    assert_eq!(format_inr(100000.0, "₹"), "₹1,00,000.00");
    assert_eq!(format_inr(1250.5, "₹"), "₹1,250.50");
    // paise rounding at display only: 5.7375 -> ₹5.74
    assert_eq!(format_inr(5.7375, "₹"), "₹5.74");
}
