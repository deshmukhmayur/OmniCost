# OmniCost

Estimating the true cost of a creative project (3D printing today; art and illustration later) for Indian makers, including electricity, labor, margin and GST.

## Language

### Inputs

**Project**:
One piece of work being costed: its cost lines, the electricity it uses (if any), and the labor hours it takes.
_Avoid_: Job, piece, print

**Cost line**:
One domain-specific cost of a project, priced as a quantity times a rate (filament by the kg, wear by the hour, canvas by the sheet).
_Avoid_: Component, item

**Domain module**:
The part of OmniCost that knows one craft (3D printing, traditional art, digital art) and describes a project in its terms.
_Avoid_: Plugin, calculator

### Pricing

**Pricing**:
The maker's rates and rules that apply to every project: labor rate, electricity rates, profit margin, and whether GST applies.
_Avoid_: Settings, rates

**Slab**:
One tier of a telescopic electricity tariff (e.g. MSEDCL's 0–100 units), billing the units that fall inside it at its own rate.
_Avoid_: Band, bracket

**Cost engine**:
The craft-independent part of OmniCost that prices a project under the maker's pricing.
_Avoid_: Calculator, finance module

### Output

**Estimate**:
The priced result for a project: every priced line, the base cost, margin, GST, and final price.
_Avoid_: Breakdown, quote, invoice

**Base cost**:
The sum of all priced lines for a project, before margin and GST.
_Avoid_: Subtotal, cost price

**Final price**:
The base cost with margin added, then GST applied to the margined amount.
_Avoid_: Total, selling price
