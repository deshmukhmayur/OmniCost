pub mod finance;
pub mod types;
pub mod engine;

pub use finance::*;
pub use types::CostBreakdown;

/// A pluggable domain module. Implementations hold fully-resolved inputs
/// (no config lookups inside) and produce a pure cost breakdown.
pub trait CalculationModule {
    fn calculate(&self) -> CostBreakdown;
}