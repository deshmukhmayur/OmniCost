use omnicost::config::EnclosureProfile;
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
        spool_cost_per_kg: 1200.0,
        wear_cost_per_hour: 5.0,
        labor_hours: 0.5,
        enclosure: None,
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

fn print_with_enclosure(duration_hours: f64) -> PrintFacts {
    PrintFacts {
        duration_hours,
        enclosure: Some(EnclosureProfile {
            heater_watts: 100.0,
            heat_after_hours: 5.0,
        }),
        ..reference_print()
    }
}

#[test]
fn long_print_without_enclosure_pays_only_for_the_printer() {
    let long_print = PrintFacts {
        duration_hours: 40.0,
        ..reference_print()
    };
    let e = price(&long_print.to_project(), &reference_pricing());
    let labels: Vec<&str> = e.rows.iter().map(|r| r.label.as_str()).collect();
    assert_eq!(labels, ["Material", "Wear", "Energy", "Labor"]);
    close(e.rows[2].cost, 51.0);
}

#[test]
fn enclosure_adds_its_own_kwh_at_the_makers_rate() {
    // Printer 150 W x 40 h = 6 kWh; heater 100 W x 35 h = 3.5 kWh.
    let project = print_with_enclosure(40.0).to_project();
    close(project.kwh.unwrap(), 9.5);
    let e = price(&project, &reference_pricing());
    assert_eq!(e.rows[2].detail, "9.500 kWh @ ₹8.50/kWh");
    close(e.rows[2].cost, 80.75);
}

#[test]
fn enclosure_heats_only_the_hours_past_its_threshold() {
    let kwh = |hours: f64| print_with_enclosure(hours).to_project().kwh.unwrap();
    close(kwh(4.5), 0.675);
    close(kwh(5.0), 0.75);
    // 0.1 h more: 15 Wh for the printer and 10 Wh for the heater, no jump.
    close(kwh(5.1), 0.775);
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
