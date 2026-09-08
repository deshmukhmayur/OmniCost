use omnicost::config::{
    default_config, load, parse_config_str, save, set_number_field, set_string_field,
    strip_jsonc, validate, validate_slabs, Slab,
};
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
fn field_edits_preserve_comments() {
    let raw = "// billing\n{\n  \"currency\": \"INR\",\n  \"symbol\": \"₹\",\n  \"tax\": {\"enable_gst\": true, \"gst_rate_percent\": 18.0},\n  \"labor\": {\"default_rate\": 200.0},\n  \"margin\": {\"default_percent\": 0.0},\n  // electricity settings { mode: flat }\n  \"electricity\": {\n    \"mode\": \"flat\", // keep me\n    \"flat_rate_per_kwh\": 8.5,\n  },\n}\n";
    let edited = set_number_field(raw, "flat_rate_per_kwh", 10.25);
    assert!(edited.contains("// billing"));
    assert!(edited.contains("// electricity settings { mode: flat }"));
    assert!(edited.contains("// keep me"));
    assert!(edited.contains("10.25"));
    let cfg = parse_config_str(&edited).unwrap();
    assert!((cfg.electricity.flat_rate_per_kwh - 10.25).abs() < 1e-9);

    let edited = set_string_field(&edited, "mode", "slabs");
    assert!(edited.contains("\"mode\": \"slabs\""));
    assert!(edited.contains("// keep me"));
    let cfg = parse_config_str(&edited).unwrap();
    assert_eq!(cfg.electricity.mode, "slabs");
}

#[test]
fn field_edit_appends_when_key_missing() {
    // config without a "symbol" field: set_string_field must append it
    let raw = "{\n  \"currency\": \"INR\",\n  \"tax\": {\"enable_gst\": true, \"gst_rate_percent\": 18.0},\n  \"electricity\": {\"mode\": \"flat\", \"flat_rate_per_kwh\": 8.5, \"msedcl_slabs\": []},\n  \"labor\": {\"default_rate\": 200.0},\n  \"margin\": {\"default_percent\": 0.0}\n}";
    let edited = set_string_field(raw, "symbol", "₹");
    let cfg = parse_config_str(&edited).unwrap();
    assert_eq!(cfg.symbol, "₹");
    assert_eq!(cfg.currency, "INR");
    let edited2 = set_number_field(&edited, "flat_rate_per_kwh", 9.0);
    let cfg2 = parse_config_str(&edited2).unwrap();
    assert!((cfg2.electricity.flat_rate_per_kwh - 9.0).abs() < 1e-9);
    assert_eq!(cfg2.symbol, "₹");
}

#[test]
fn key_mentioned_in_comment_is_not_edited() {
    let raw = "// \"flat_rate_per_kwh\": 999 (old rate)\n{\"currency\": \"INR\", \"symbol\": \"₹\", \"tax\": {\"enable_gst\": true, \"gst_rate_percent\": 18.0}, \"labor\": {\"default_rate\": 200.0}, \"margin\": {\"default_percent\": 0.0}, \"electricity\": {\"mode\": \"flat\", \"flat_rate_per_kwh\": 8.5}}";
    let edited = set_number_field(raw, "flat_rate_per_kwh", 11.0);
    let cfg = parse_config_str(&edited).unwrap();
    assert!((cfg.electricity.flat_rate_per_kwh - 11.0).abs() < 1e-9);
    assert!(edited.contains("(old rate)"));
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
