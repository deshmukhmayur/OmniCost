# Plan: OmniCost CLI (`plan.md`)

**Derived from:** `spec.md` (Stage 2) + `intent.md`, revised after design grilling session
**Status:** Approved for Implementation

---

## 0. Decisions from grilling (binding for this plan)

- **MSEDCL slabs are in v1.** Telescopic tiers applied to the job's kWh; a yellow caveat line prints in slab mode ("treats job consumption as billable units").
- **Spec formula corrected.** Margin applies to base cost, then GST applies on the margined amount:
  `Final = Base × (1 + margin/100) × (1 + GST/100)`
  (spec.md's `Final = (Base + GST) × (1 + margin)` — tax before margin — is wrong and is overridden by this plan.)
- **Profiles + flags:** `--printer <name>` / `--material <name>` resolve from config; individual flags override profile values; `--wear-cost-per-hour` defaults to 0 when no printer profile provides one.
- **Config defaults for labor and margin** (`labor.default_rate`, `margin.default_percent`); flags override; weight/time remain required with clear errors if missing.
- **Per-run GST toggle:** `--no-gst` flag; rate itself stays in config (no `--gst-rate`).
- **Precision:** full `f64` through the whole chain; round to 2 decimals only at display.
- **INR-only in v1:** Indian-grouping formatter is fixed; a non-INR `currency` in config errors with "not supported yet".
- **Config access:** `--config <path>` flag and `OMNICOST_CONFIG` env var (flag wins) so tests never touch the real `~/.config/omnicost/config.json`. First run writes the default config.json with a "created defaults" message.
- **Resolution in `main`:** `main.rs` merges config + CLI flags into a complete `Print3dInputs`; `CalculationModule::calculate` stays pure math (trivially testable). Resolution logic gets its own unit tests.
- **Interactive mode deferred to v1.1**; non-INR currency deferred; no slab-editor subcommand (hand-edit config.json, validated on load).
- **Errors:** hand-rolled error enum + `anyhow` (justified: stable error handling as error surface grows), explicit exit codes (1 = runtime, 2 = bad input), no panics.

## 1. Dependencies

`clap` (derive), `serde`/`serde_json`, `colored` (final price + warnings), `comfy-table` (output layout), `anyhow` (error handling). All offline; no HTTP-capable crates.

## 2. Directory & Module Architecture

```
omnicost/
├── Cargo.toml
├── src/
│   ├── main.rs        # Entry point, CLI routing (clap), config+flag resolution → Print3dInputs
│   ├── config.rs      # Config load/validate/defaults, --config & OMNICOST_CONFIG override, first-run write
│   ├── errors.rs      # Hand-rolled error enum, exit codes
│   ├── core/
│   │   ├── mod.rs     # trait CalculationModule
│   │   ├── finance.rs # GST, margin, slab walker, Indian currency formatter
│   │   └── types.rs   # CostBreakdown (material, energy tiers, wear, labor, base, margin, gst, final)
│   └── modules/
│       ├── mod.rs     # Register active modules
│       └── print_3d.rs# Print3dInputs + impl CalculationModule (pure)
└── tests/
    ├── config_tests.rs
    ├── calculation_tests.rs
    └── integration_tests.rs
```

## 3. Config Schema (v1)

```json
{
  "currency": "INR",
  "symbol": "₹",
  "tax": { "enable_gst": true, "gst_rate_percent": 18.0 },
  "electricity": {
    "mode": "flat",
    "flat_rate_per_kwh": 8.50,
    "msedcl_slabs": [
      { "min_units": 0,   "max_units": 100,  "rate": 5.50 },
      { "min_units": 101, "max_units": 300,  "rate": 8.90 },
      { "min_units": 301, "max_units": null, "rate": 12.50 }
    ]
  },
  "labor":   { "default_rate": 200.0 },
  "margin":  { "default_percent": 0.0 },
  "profiles": {
    "printers":  [ { "name": "Ender-3 V2", "power_watts": 120.0, "wear_cost_per_hour": 5.0 } ],
    "materials": [ { "name": "Generic PLA", "cost_per_kg": 1000.0 } ]
  }
}
```

- Defaults (used on first run / missing file): Maharashtra baselines — ₹8.50/kWh flat, PLA ₹1,000/kg, GST 18%.
- Non-INR `currency` → clean error. Malformed JSON / invalid slab ranges (overlaps, gaps, non-positive rates) → clean error naming the offending field.

## 4. Order of Implementation

### Phase 1: Core Foundation & Configuration
1. `cargo init --bin`; add dependencies (§1).
2. `src/core/types.rs`: `CostBreakdown` — per-tier energy lines (Vec), wear, labor, base, margin, gst, final.
3. `src/core/finance.rs`:
   * Indian numbering formatter (`1250.5` → `₹1,250.50`; `100000` → `₹1,00,000.00`).
   * Pure formula functions: material cost, energy cost (flat), slab walker (telescopic), base cost, GST, margin — full precision in, no rounding inside.
4. `src/config.rs`: loader with `--config`/`OMNICOST_CONFIG` precedence, validation, defaults, first-run write.
5. `src/errors.rs`: error enum + `anyhow` wiring + exit codes.

### Phase 2: Trait & 3D Print Module
6. `src/core/mod.rs`: `trait CalculationModule { fn calculate(&self, config: &Config) -> CostBreakdown; }`.
7. `src/modules/print_3d.rs`: `Print3dInputs` (weight_grams, duration_hours, power_watts, spool_cost_per_kg, wear_cost_per_hour, labor_hours, labor_rate, margin_percent, gst_enabled, gst_rate, electricity mode/rate/slabs — resolved values, no config lookup inside).
8. Resolution logic (in `main.rs`, unit-tested): profile lookup → flag override → config default → hard error if required missing.

### Phase 3: CLI & Output
9. `src/main.rs`:
   * `omnicost calculate 3d-print` flags: `--weight-grams` (required), `--time-hours` (required), `--spool-cost`, `--power-watts`, `--wear-cost-per-hour`, `--labor-hours`, `--labor-rate`, `--margin-percent`, `--printer`, `--material`, `--no-gst`, `--config`.
   * `omnicost config show`, `omnicost config set-electricity --rate <r> [--mode flat|slabs]`.
   * Positive-value validation at parse; negative/zero weight or time → exit 2 with clean message (guards division by zero).
10. Output rendering (`comfy-table` minimal preset, Option B):

```
 OmniCost — 3D Print Estimate

 Component      Detail                       Cost
 ─────────────────────────────────────────────────────
 Material       85 g @ ₹1,200.00/kg        ₹102.00
 Energy 0–0.675 kWh @ ₹5.50                ₹3.71
 Wear           4.5 h @ ₹5.00/h             ₹22.50
 Labor          0.5 h @ ₹200.00/h          ₹100.00
 ─────────────────────────────────────────────────────
 Base cost                                 ₹228.21
 Margin +20%                                ₹45.64
 GST 18%                                    ₹49.29
 ─────────────────────────────────────────────────────
 FINAL PRICE                              ₹323.15
```

   * Slab mode: one Energy row per tier; yellow caveat line. `colored`: bold/green FINAL PRICE, yellow warnings. Flat mode shows a single Energy row.

## 5. Test & Verification Plan

### Unit — `tests/calculation_tests.rs`
* Material: 85 g @ ₹1,200/kg = ₹102.00.
* Energy flat: 150 W × 4.5 h = 0.675 kWh @ ₹8.50 = ₹5.7375 (assert full precision; display rounds to ₹5.74).
* Slab walker: telescopic split across tiers (e.g. 350 kWh → 100@5.50 + 200@8.90 + 50@12.50); tier boundaries (100, 101, 301); single-tier case.
* GST & margin use corrected order: Final = Base × 1.2 × 1.18 (assert intermediate margin and GST amounts separately).
* Formatter: `1000` → `₹1,000.00`, `100000` → `₹1,00,000.00`, `1250.5` → `₹1,250.50`, paise rounding at display only.
* Resolution: profile + override precedence; missing required input error.

### Config — `tests/config_tests.rs`
* Missing file → defaults created and written (to a temp path via `--config`/`OMNICOST_CONFIG`).
* Overrides: flag beats config default; `--no-gst` beats `enable_gst: true`.
* Invalid config: bad JSON, non-INR currency, overlapping slabs → clean errors, exit codes, no panic.

### Integration — `tests/integration_tests.rs`
* `calculate 3d-print --weight-grams 85 --time-hours 4.5 ...` with `OMNICOST_CONFIG` pointing at temp file → exit 0, expected rows present.
* Negative weight / zero time → exit 2, readable message, no panic.
* `config show` prints resolved config; `config set-electricity --rate` persists to the temp config.

## 6. Risks & Proof

* **Division by zero / overflow** in per-gram or per-hour costs → positive-value checks at CLI parse (exit 2).
* **Slab edge cases** (boundary units, open-ended top tier) → dedicated walker unit tests.
* **Environment:** `cargo` is not installed in this environment — install via rustup before building/testing; state this rather than silently skipping verification.
* **Proof:** `cargo test` clean across all suites before committing diffs. Zero network calls (no HTTP-capable deps).
