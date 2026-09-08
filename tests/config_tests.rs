use omnicost::config::{default_config, load, save, strip_jsonc, validate, validate_slabs, Slab};
use std::fs;

fn temp_path(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "omnicost-test-{}-{}",
        name,
        std::process::id()
    ));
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
        Slab { min_units: 0.0, max_units: Some(100.0), rate: 5.5 },
        Slab { min_units: 50.0, max_units: None, rate: 8.9 },
    ];
    let err = validate_slabs(&slabs).unwrap_err();
    assert!(matches!(err, omnicost::errors::OmniError::InvalidConfig(_)));
    // gap is also rejected
    let gapped = vec![
        Slab { min_units: 0.0, max_units: Some(100.0), rate: 5.5 },
        Slab { min_units: 150.0, max_units: None, rate: 8.9 },
    ];
    assert!(validate_slabs(&gapped).is_err());
    // non-positive rate rejected
    let bad_rate = vec![Slab { min_units: 0.0, max_units: None, rate: 0.0 }];
    assert!(validate_slabs(&bad_rate).is_err());
    // closed top tier rejected
    let closed = vec![Slab { min_units: 0.0, max_units: Some(100.0), rate: 5.5 }];
    assert!(validate_slabs(&closed).is_err());
}

#[test]
fn jsonc_comments_and_trailing_commas_parse() {
    let path = temp_path("jsonc");
    fs::write(
        &path,
        r#"
// OmniCost config — edit freely
{
  // Maharashtra baselines
  "currency": "INR", /* rupees only */
  "symbol": "₹",
  "tax": {
    "enable_gst": true,
    "gst_rate_percent": 18.0,
  },
  "electricity": {
    "mode": "flat",
    "flat_rate_per_kwh": 8.5,
    "msedcl_slabs": [],
  },
  "labor": { "default_rate": 200.0 },
  "margin": { "default_percent": 0.0 },
}
"#,
    )
    .unwrap();
    let (cfg, _, created) = load(&path).unwrap();
    assert!(!created);
    assert_eq!(cfg.currency, "INR");
    assert!((cfg.electricity.flat_rate_per_kwh - 8.5).abs() < 1e-9);
    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn jsonc_markers_inside_strings_are_preserved() {
    let cleaned = strip_jsonc(r#"{"a": "http://x", "b": "/* not a comment */"}"#);
    let v: serde_json::Value = serde_json::from_str(&cleaned).unwrap();
    assert_eq!(v["a"], "http://x");
    assert_eq!(v["b"], "/* not a comment */");
    // URL after a value outside a string is still a comment
    let cleaned = strip_jsonc(r#"{"a": 1} // http://ignored"#);
    let v: serde_json::Value = serde_json::from_str(&cleaned).unwrap();
    assert_eq!(v["a"], 1);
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
