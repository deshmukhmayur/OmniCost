use omnicost::config::Slab;
use omnicost::core::engine::{
    CostLine, ElectricityMode, ElectricityPricing, Estimate, Pricing, Project, price,
};

fn close(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-9, "{a} != {b}");
}

fn flat(rate: f64) -> ElectricityPricing {
    ElectricityPricing {
        mode: ElectricityMode::Flat,
        flat_rate_per_kwh: rate,
        slabs: vec![],
    }
}

fn msedcl() -> ElectricityPricing {
    ElectricityPricing {
        mode: ElectricityMode::Slabs,
        flat_rate_per_kwh: 0.0,
        slabs: vec![
            Slab {
                min_units: 0.0,
                max_units: Some(100.0),
                rate: 5.50,
            },
            Slab {
                min_units: 101.0,
                max_units: Some(300.0),
                rate: 8.90,
            },
            Slab {
                min_units: 301.0,
                max_units: None,
                rate: 12.50,
            },
        ],
    }
}

fn pricing(electricity: ElectricityPricing) -> Pricing {
    Pricing {
        labor_rate: 200.0,
        electricity,
        margin_percent: 20.0,
        gst_enabled: true,
        gst_rate_percent: 18.0,
    }
}

fn line(label: &str, quantity: f64, rate: f64, detail: &str) -> CostLine {
    CostLine {
        label: label.into(),
        quantity,
        rate,
        detail: detail.into(),
    }
}

/// Prices a Project with only kWh, keeping just its energy rows.
fn energy_only(kwh: f64, electricity: ElectricityPricing) -> Estimate {
    let mut e = price(
        &Project {
            cost_lines: vec![],
            kwh: Some(kwh),
            labor_hours: 0.0,
        },
        &pricing(electricity),
    );
    e.rows.retain(|r| r.label == "Energy");
    e
}

#[test]
fn cost_lines_are_priced_as_quantity_times_rate_keeping_label_and_detail() {
    let project = Project {
        cost_lines: vec![
            line("Canvas", 2.0, 150.0, "2 sheets"),
            line("Paint", 3.0, 80.0, "3 tubes"),
        ],
        kwh: None,
        labor_hours: 0.0,
    };
    let e = price(&project, &pricing(flat(8.5)));
    assert_eq!(labels(&e), ["Canvas", "Paint", "Labor"]);
    assert_eq!(e.rows[0].label, "Canvas");
    assert_eq!(e.rows[0].detail, "2 sheets");
    close(e.rows[0].cost, 300.0);
    assert_eq!(e.rows[1].label, "Paint");
    close(e.rows[1].cost, 240.0);
}

#[test]
fn flat_mode_gives_one_full_precision_energy_row() {
    let e = energy_only(0.675, flat(8.5));
    assert_eq!(e.rows.len(), 1);
    assert_eq!(e.rows[0].label, "Energy");
    assert_eq!(e.rows[0].detail, "0.675 kWh @ ₹8.50/kWh");
    close(e.rows[0].cost, 5.7375);
}

fn slab_units(kwh: f64, electricity: ElectricityPricing) -> Vec<f64> {
    energy_only(kwh, electricity)
        .rows
        .iter()
        .map(|r| r.cost / rate_of(&r.detail))
        .collect()
}

fn rate_of(detail: &str) -> f64 {
    detail
        .split('₹')
        .nth(1)
        .unwrap()
        .trim_end_matches("/kWh")
        .replace(',', "")
        .parse()
        .unwrap()
}

#[test]
fn slab_mode_gives_one_energy_row_per_slab_used() {
    let e = energy_only(350.0, msedcl());
    let details: Vec<&str> = e.rows.iter().map(|r| r.detail.as_str()).collect();
    assert_eq!(
        details,
        [
            "100.000 kWh @ ₹5.50/kWh",
            "200.000 kWh @ ₹8.90/kWh",
            "50.000 kWh @ ₹12.50/kWh"
        ]
    );
    close(e.rows[0].cost, 550.0);
    close(e.rows[1].cost, 1780.0);
    close(e.rows[2].cost, 625.0);
}

#[test]
fn slab_boundaries() {
    let u = slab_units(100.0, msedcl());
    assert_eq!(u.len(), 1);
    close(u[0], 100.0);
    let u = slab_units(100.5, msedcl());
    assert_eq!(u.len(), 2);
    close(u[1], 0.5);
    let u = slab_units(301.0, msedcl());
    assert_eq!(u.len(), 3);
    close(u[1], 200.0);
    close(u[2], 1.0);
}

#[test]
fn single_open_ended_slab_bills_everything() {
    let one = ElectricityPricing {
        mode: ElectricityMode::Slabs,
        flat_rate_per_kwh: 0.0,
        slabs: vec![Slab {
            min_units: 0.0,
            max_units: None,
            rate: 7.0,
        }],
    };
    let e = energy_only(1234.0, one);
    assert_eq!(e.rows.len(), 1);
    close(e.rows[0].cost, 8638.0);
}

fn labels(e: &Estimate) -> Vec<&str> {
    e.rows.iter().map(|r| r.label.as_str()).collect()
}

#[test]
fn no_kwh_means_no_energy_row() {
    let none = Project {
        cost_lines: vec![],
        kwh: None,
        labor_hours: 0.0,
    };
    assert_eq!(labels(&price(&none, &pricing(flat(8.5)))), ["Labor"]);
    assert!(energy_only(0.0, flat(8.5)).rows.is_empty());
    assert!(energy_only(0.0, msedcl()).rows.is_empty());
}

#[test]
fn high_consumption_adds_nothing_beyond_its_energy_row() {
    let p = Project {
        cost_lines: vec![],
        kwh: Some(6.0),
        labor_hours: 0.0,
    };
    let e = price(&p, &pricing(flat(8.5)));
    assert_eq!(labels(&e), ["Energy", "Labor"]);
    close(e.base_cost, 51.0);
}

#[test]
fn zero_labor_hours_still_emit_a_zero_cost_labor_row() {
    let p = Project {
        cost_lines: vec![],
        kwh: None,
        labor_hours: 0.0,
    };
    let e = price(&p, &pricing(flat(8.5)));
    assert_eq!(e.rows.len(), 1);
    assert_eq!(e.rows[0].label, "Labor");
    assert_eq!(e.rows[0].cost, 0.0);
}

fn reference_project() -> Project {
    Project {
        cost_lines: vec![
            line("Material", 0.085, 1200.0, "85 g @ ₹1,200.00/kg"),
            line("Wear", 4.5, 5.0, "4.5 h @ ₹5.00/h"),
        ],
        kwh: Some(0.675),
        labor_hours: 0.5,
    }
}

#[test]
fn labor_is_hours_times_rate() {
    let p = Project {
        cost_lines: vec![],
        kwh: None,
        labor_hours: 0.5,
    };
    let e = price(&p, &pricing(flat(8.5)));
    assert_eq!(e.rows.len(), 1);
    assert_eq!(e.rows[0].label, "Labor");
    assert_eq!(e.rows[0].detail, "0.5 h @ ₹200.00/h");
    close(e.rows[0].cost, 100.0);
}

#[test]
fn rows_are_cost_lines_then_energy_then_labor() {
    let e = price(&reference_project(), &pricing(msedcl()));
    let labels: Vec<&str> = e.rows.iter().map(|r| r.label.as_str()).collect();
    assert_eq!(labels, ["Material", "Wear", "Energy", "Labor"]);
}

#[test]
fn reference_project_reproduces_exactly() {
    let e = price(&reference_project(), &pricing(flat(8.5)));
    close(e.base_cost, 230.2375);
    close(e.margin_percent, 20.0);
    close(e.margin_amount, 46.0475);
    assert!(e.gst_enabled);
    close(e.gst_rate_percent, 18.0);
    close(e.gst_amount, 49.73130);
    close(e.final_price, 326.01630);
}

#[test]
fn without_gst_final_is_base_plus_margin() {
    let mut p = pricing(flat(8.5));
    p.gst_enabled = false;
    let e = price(&reference_project(), &p);
    assert!(!e.gst_enabled);
    close(e.gst_amount, 0.0);
    close(e.final_price, 276.285);
}
