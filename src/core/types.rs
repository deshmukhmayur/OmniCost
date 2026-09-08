#[derive(Debug, Clone)]
pub struct CostBreakdown {
    pub material_cost: f64,
    pub material_detail: String,
    pub energy_lines: Vec<(String, f64)>,
    pub wear_cost: f64,
    pub wear_detail: String,
    pub labor_cost: f64,
    pub labor_detail: String,
    pub base_cost: f64,
    pub margin_percent: f64,
    pub margin_amount: f64,
    pub gst_enabled: bool,
    pub gst_rate_percent: f64,
    pub gst_amount: f64,
    pub final_price: f64,
}
