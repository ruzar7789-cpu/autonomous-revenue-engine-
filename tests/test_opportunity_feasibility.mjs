import test from "node:test";
import assert from "node:assert/strict";
import { evaluateOpportunityFeasibility } from "../public/opportunity-feasibility.mjs";

const base = {
  grossAmount: 600,
  currency: "EUR",
  dealCurrency: "EUR",
  costCurrency: "EUR",
  estimatedHours: 20,
  directCosts: 40,
  platformFeePercent: 10,
  availableHours: 30,
  daysUntilDeadline: 10,
  hoursPerDay: 3,
  minimumHourlyRate: 20,
  fundingVerified: true,
  availabilityVerified: true,
  payoutVerified: true,
  eligibilityVerified: true,
  scopeConfirmed: true
};

test("computes net-before-tax and effective hourly rate", () => {
  const result = evaluateOpportunityFeasibility(base);
  assert.equal(result.metrics.platformFee, 60);
  assert.equal(result.metrics.netBeforeTax, 500);
  assert.equal(result.metrics.effectiveHourlyRate, 25);
  assert.equal(result.decision, "manual_review_required");
});
test("blocks when available hours are below estimated effort", () => {
  const result = evaluateOpportunityFeasibility({...base, availableHours: 10});
  assert.equal(result.decision, "capacity_not_feasible");
});
test("blocks when deadline capacity is too small", () => {
  const result = evaluateOpportunityFeasibility({...base, daysUntilDeadline: 2, hoursPerDay: 4});
  assert.equal(result.decision, "capacity_not_feasible");
});
test("blocks when net hourly rate is below operator floor", () => {
  const result = evaluateOpportunityFeasibility({...base, minimumHourlyRate: 30});
  assert.equal(result.decision, "below_minimum_rate");
});
test("negative net proceeds are not feasible", () => {
  const result = evaluateOpportunityFeasibility({...base, directCosts: 700});
  assert.equal(result.decision, "below_minimum_rate");
  assert.ok(result.metrics.netBeforeTax < 0);
});
test("unverified funding, payout, eligibility or scope prevents green light", () => {
  const result = evaluateOpportunityFeasibility({...base, fundingVerified: false, payoutVerified: false});
  assert.equal(result.decision, "verification_incomplete");
  assert.deepEqual(result.missingVerification, ["funding", "payout"]);
});
test("unverified availability also prevents manual-review readiness", () => {
  const result = evaluateOpportunityFeasibility({...base, availabilityVerified: false});
  assert.equal(result.decision, "verification_incomplete");
  assert.deepEqual(result.missingVerification, ["availability"]);
});
test("currency mismatch fails closed", () => {
  const dealMismatch = evaluateOpportunityFeasibility({...base, dealCurrency: "USD"});
  assert.equal(dealMismatch.decision, "insufficient_inputs");
  assert.ok(dealMismatch.missing.includes("currency"));
  const result = evaluateOpportunityFeasibility({...base, costCurrency: "USD"});
  assert.equal(result.decision, "insufficient_inputs");
  assert.ok(result.missing.includes("currency"));
});
test("invalid fee, hours, amount and deadline are rejected", () => {
  for (const patch of [
    {platformFeePercent: 101},
    {estimatedHours: 0},
    {grossAmount: 0},
    {daysUntilDeadline: -1},
    {minimumHourlyRate: -1}
  ]) {
    assert.equal(evaluateOpportunityFeasibility({...base, ...patch}).decision, "insufficient_inputs");
  }
});
test("unknown verification never defaults to verified", () => {
  const input = {...base};
  delete input.fundingVerified;
  const result = evaluateOpportunityFeasibility(input);
  assert.equal(result.decision, "verification_incomplete");
  assert.ok(result.missingVerification.includes("funding"));
});
test("does not claim to include taxes or guarantee income", () => {
  const result = evaluateOpportunityFeasibility(base);
  assert.match(result.disclaimer, /excludes taxes/);
  assert.match(result.disclaimer, /do not verify actual payment/);
});

test("blank and null numeric inputs are rejected rather than coerced to zero", () => {
  for (const patch of [
    {estimatedHours: ""},
    {grossAmount: null},
    {directCosts: ""},
    {platformFeePercent: ""},
    {availableHours: null},
    {daysUntilDeadline: ""},
    {hoursPerDay: null},
    {minimumHourlyRate: ""}
  ]) {
    assert.equal(evaluateOpportunityFeasibility({...base, ...patch}).decision, "insufficient_inputs");
  }
});
