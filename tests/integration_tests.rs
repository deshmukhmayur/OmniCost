use std::process::Command;

fn temp_dir(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("omnicost-it-{}-{}", name, std::process::id()));
    fs_err::create_dir_all(&dir);
    dir
}

mod fs_err {
    use std::fs;
    pub fn create_dir_all(dir: &std::path::Path) {
        fs::create_dir_all(dir).unwrap();
    }
}

fn bin() -> &'static str {
    env!("CARGO_BIN_EXE_omnicost")
}

fn run(config_dir: &std::path::Path, args: &[&str]) -> (i32, String, String) {
    let out = Command::new(bin())
        .args(args)
        .env("OMNICOST_CONFIG", config_dir.join("config.json"))
        .env_remove("NO_COLOR")
        .output()
        .expect("failed to run omnicost");
    (
        out.status.code().unwrap_or(-1),
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
    )
}

const CALC_ARGS: &[&str] = &[
    "calculate",
    "3d-print",
    "--weight-grams",
    "85",
    "--time-hours",
    "4.5",
    "--spool-cost",
    "1200",
    "--power-watts",
    "150",
    "--wear-cost-per-hour",
    "5",
    "--labor-hours",
    "0.5",
    "--labor-rate",
    "200",
    "--margin-percent",
    "20",
];

#[test]
fn calculate_print3d_happy_path() {
    let dir = temp_dir("happy");
    let (code, stdout, stderr) = run(&dir, CALC_ARGS);
    assert_eq!(code, 0, "stderr: {}", stderr);
    assert!(
        stderr.contains("Created default config"),
        "stderr: {}",
        stderr
    );
    assert!(stdout.contains("OmniCost — 3D Print Estimate"));
    assert!(stdout.contains("Material") && stdout.contains("85 g @ ₹1,200.00/kg"));
    assert!(stdout.contains("₹102.00"));
    assert!(stdout.contains("0.675 kWh @ ₹8.50/kWh"));
    assert!(stdout.contains("₹230.24")); // base 230.2375
    assert!(stdout.contains("Margin +20%"));
    assert!(stdout.contains("GST 18%"));
    assert!(stdout.contains("₹326.02")); // final 326.0163
    assert!(stdout.contains("FINAL PRICE"));
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn negative_weight_exit_2() {
    let dir = temp_dir("negweight");
    let (code, _, stderr) = run(
        &dir,
        &[
            "calculate",
            "3d-print",
            "--weight-grams=-5",
            "--time-hours",
            "4.5",
        ],
    );
    assert_eq!(code, 2);
    assert!(stderr.contains("positive"), "stderr: {}", stderr);
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn zero_time_exit_2() {
    let dir = temp_dir("zerotime");
    let (code, _, stderr) = run(
        &dir,
        &[
            "calculate",
            "3d-print",
            "--weight-grams",
            "85",
            "--time-hours",
            "0",
        ],
    );
    assert_eq!(code, 2);
    assert!(stderr.contains("positive"), "stderr: {}", stderr);
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn invalid_slab_error_names_the_slab_and_reason() {
    let dir = temp_dir("badslab");
    let mut cfg = omnicost::config::default_config();
    cfg.electricity.msedcl_slabs[0].max_units = Some(0.0);
    omnicost::config::save(&cfg, &dir.join("config.json")).unwrap();
    let (code, _, stderr) = run(&dir, &["config", "show"]);
    assert_eq!(code, 2, "stderr: {}", stderr);
    assert!(
        stderr.contains("msedcl_slabs[0]: max_units (0) must be greater than min_units (0)"),
        "stderr: {}",
        stderr
    );
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn malformed_json_error_shows_the_parse_error() {
    let dir = temp_dir("badjson");
    std::fs::write(dir.join("config.json"), "{ not json").unwrap();
    let (code, _, stderr) = run(&dir, &["config", "show"]);
    assert_eq!(code, 2, "stderr: {}", stderr);
    assert!(
        stderr.contains("key must be a string at line 1 column 3"),
        "stderr: {}",
        stderr
    );
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn missing_setting_is_not_reported_as_invalid_json() {
    let dir = temp_dir("missingfield");
    std::fs::write(dir.join("config.json"), "{}").unwrap();
    let (code, _, stderr) = run(&dir, &["config", "show"]);
    assert_eq!(code, 2, "stderr: {}", stderr);
    assert!(stderr.contains("missing field"), "stderr: {}", stderr);
    assert!(!stderr.contains("not valid JSON"), "stderr: {}", stderr);
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn config_show_prints_resolved_config() {
    let dir = temp_dir("show");
    let (code, stdout, _) = run(&dir, &["config", "show"]);
    assert_eq!(code, 0);
    assert!(stdout.contains("\"currency\": \"INR\""));
    assert!(stdout.contains("\"flat_rate_per_kwh\": 8.5"));
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn config_set_electricity_persists() {
    let dir = temp_dir("setelec");
    let (code, _, stderr) = run(
        &dir,
        &[
            "config",
            "set-electricity",
            "--rate",
            "10.25",
            "--mode",
            "slabs",
        ],
    );
    assert_eq!(code, 0, "stderr: {}", stderr);
    let saved = std::fs::read_to_string(dir.join("config.json")).unwrap();
    assert!(saved.contains("\"flat_rate_per_kwh\": 10.25"));
    assert!(saved.contains("\"mode\": \"slabs\""));
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn rows_print_material_wear_energy_labor_in_order() {
    let dir = temp_dir("roworder");
    let (code, stdout, stderr) = run(&dir, CALC_ARGS);
    assert_eq!(code, 0, "stderr: {}", stderr);
    let pos = |label: &str| {
        stdout
            .lines()
            .position(|l| l.starts_with(label))
            .unwrap_or_else(|| panic!("no {} row in:\n{}", label, stdout))
    };
    assert!(pos("Material") < pos("Wear"));
    assert!(pos("Wear") < pos("Energy"));
    assert!(pos("Energy") < pos("Labor"));
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn zero_cost_rows_are_hidden() {
    let dir = temp_dir("zerorows");
    let (code, stdout, stderr) = run(
        &dir,
        &[
            "calculate",
            "3d-print",
            "--weight-grams",
            "85",
            "--time-hours",
            "4.5",
            "--spool-cost",
            "1200",
            "--power-watts",
            "150",
        ],
    );
    assert_eq!(code, 0, "stderr: {}", stderr);
    assert!(stdout.lines().any(|l| l.starts_with("Material")));
    assert!(stdout.lines().any(|l| l.starts_with("Energy")));
    assert!(
        !stdout.lines().any(|l| l.starts_with("Wear")),
        "stdout:\n{}",
        stdout
    );
    assert!(
        !stdout.lines().any(|l| l.starts_with("Labor")),
        "stdout:\n{}",
        stdout
    );
    std::fs::remove_dir_all(&dir).ok();
}
