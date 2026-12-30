use omnicost::config::{Config, Slab, default_config, load, save, validate, validate_slabs};
use std::fs;

fn temp_path(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("omnicost-test-{}-{}", name, std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    dir.join("config.json")
}

#[test]
fn missing_file_writes_defaults() {
    let path = temp_path("defaults");
    let _ = fs::remove_file(&path);
    let (cfg, loaded_path, created) = load(&path).unwrap();
    assert!(created);
    assert_eq!(loaded_path, path);
    assert_eq!(cfg.currency, "INR");
    assert_eq!(cfg.symbol, "₹");
    assert!((cfg.electricity.flat_rate_per_kwh - 8.5).abs() < 1e-9);
    assert!((cfg.profiles.materials[0].cost_per_kg - 1000.0).abs() < 1e-9);
    assert!((cfg.tax.gst_rate_percent - 18.0).abs() < 1e-9);
    // second load is not a fresh write
    let (_, _, created2) = load(&path).unwrap();
    assert!(!created2);
    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn bad_json_is_clean_error() {
    let path = temp_path("badjson");
    fs::write(&path, "{ not json }").unwrap();
    let err = load(&path).unwrap_err();
    assert!(matches!(err, omnicost::errors::OmniError::InvalidConfig(_)));
    assert_eq!(err.exit_code(), 2);
    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn non_inr_currency_rejected() {
    let mut cfg = default_config();
    cfg.currency = "USD".into();
    let err = validate(&cfg).unwrap_err();
    assert!(matches!(err, omnicost::errors::OmniError::Unsupported(_)));
    assert!(err.to_string().contains("not supported yet"));
}

#[test]
fn overlapping_slabs_rejected() {
    let slabs = vec![
        Slab {
            min_units: 0.0,
            max_units: Some(100.0),
            rate: 5.5,
        },
        Slab {
            min_units: 50.0,
            max_units: None,
            rate: 8.9,
        },
    ];
    let err = validate_slabs(&slabs).unwrap_err();
    assert!(matches!(err, omnicost::errors::OmniError::InvalidConfig(_)));
    // gap is also rejected
    let gapped = vec![
        Slab {
            min_units: 0.0,
            max_units: Some(100.0),
            rate: 5.5,
        },
        Slab {
            min_units: 150.0,
            max_units: None,
            rate: 8.9,
        },
    ];
    assert!(validate_slabs(&gapped).is_err());
    // non-positive rate rejected
    let bad_rate = vec![Slab {
        min_units: 0.0,
        max_units: None,
        rate: 0.0,
    }];
    assert!(validate_slabs(&bad_rate).is_err());
    // closed top tier rejected
    let closed = vec![Slab {
        min_units: 0.0,
        max_units: Some(100.0),
        rate: 5.5,
    }];
    assert!(validate_slabs(&closed).is_err());
}

#[test]
fn save_then_load_roundtrip() {
    let path = temp_path("roundtrip");
    let mut cfg = default_config();
    cfg.electricity.mode = "slabs".into();
    save(&cfg, &path).unwrap();
    let (loaded, _, created) = load(&path).unwrap();
    assert!(!created);
    assert_eq!(loaded.electricity.mode, "slabs");
    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn bad_profile_numbers_rejected_naming_profile_and_field() {
    type SetField = fn(&mut Config, f64);
    let fields: [(&str, &str, SetField); 3] = [
        ("Ender-3 V2", "power_watts", |c, v| {
            c.profiles.printers[0].power_watts = v
        }),
        ("Ender-3 V2", "wear_cost_per_hour", |c, v| {
            c.profiles.printers[0].wear_cost_per_hour = Some(v)
        }),
        ("Generic PLA", "cost_per_kg", |c, v| {
            c.profiles.materials[0].cost_per_kg = v
        }),
    ];
    for (profile, field, set) in fields {
        for bad in [-1.0, f64::NAN, f64::INFINITY] {
            let mut cfg = default_config();
            set(&mut cfg, bad);
            let err = validate(&cfg).unwrap_err();
            assert!(matches!(err, omnicost::errors::OmniError::InvalidConfig(_)));
            let msg = err.to_string();
            assert!(msg.contains(profile) && msg.contains(field), "{msg}");
        }
        let mut cfg = default_config();
        set(&mut cfg, 0.0);
        validate(&cfg).unwrap();
    }
    let mut cfg = default_config();
    cfg.profiles.printers[0].wear_cost_per_hour = None;
    validate(&cfg).unwrap();
}
