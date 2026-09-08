# Intent: OmniCost CLI (Studio & Maker Cost 

# Estimator)
Author: Developer (Self). Status: Draft.

## Problem
Makers, 3D printing hobbyists, and digital illustrators in India struggle to calculate the true cost of their projects before starting. Existing calculators focus narrowly on single material inputs (e.g., just filament weight), ignoring regional electricity slab rates (e.g., MSEDCL in Maharashtra), equipment wear-and-tear, labor hours, and local tax (GST). Furthermore, creators who work across multiple media have to use separate, disconnected tools for each workflow.

## Proposed Outcome
A modular, fast Rust CLI tool (`omnicost`) that provides detailed financial, material, and energy breakdowns for creative projects—starting with 3D printing in v1 and architected to support art and illustration workflows in future modules.

## Affected Users and Systems

- **Primary User:** Indian makers, 3D printer operators, and digital/traditional illustrators using Rust tools.
- **Affected Systems:** Terminal/CLI interface, local JSON config stored at `~/.config/omnicost/config.json`.

## Constraints

- **Modular Data Architecture:** Rust domain models must decouple core financial metrics (hourly labor, power usage, tax, profit margin) from domain-specific inputs (3D printer specs vs. art canvas/medium specs).
- **Zero Heavy Dependencies:** Lean on standard, lightweight Rust crates (`clap` for CLI parsing, `serde`/`serde_json` for local config).
- **Strict Offline Operation:** Run completely offline without requiring external network APIs.
- **Explicit Regional Defaults:** Support INR (₹) formatting, local GST calculations, and customizable MSEDCL electricity slab tiers.

## Open Questions

- Should the CLI accept interactive prompts (`omnicost calculate --interactive`) or run purely via flag arguments (`omnicost calculate print --weight 50g --time 4h`)? - How should custom profiles (e.g., printer profiles vs. art medium profiles) be structured in the configuration schema?
