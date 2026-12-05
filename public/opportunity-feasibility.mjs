const hasNumericValue = (value) => value !== null && value !== undefined && String(value).trim() !== "" && Number.isFinite(Number(value));
const finiteNonNegative = (value) => hasNumericValue(value) && Number(value) >= 0;
const validCurrency = (value) => typeof value === "string" && /^[A-Z]{3}$/.test(value);

export function evaluateOpportunityFeasibility(input) {
  const d = input && typeof input === "object" ? input : {};
  const amountValid = finiteNonNegative(d.grossAmount) && Number(d.grossAmount) > 0;
  const hoursValid = hasNumericValue(d.estimatedHours) && Number(d.estimatedHours) > 0;
  const costValid = finiteNonNegative(d.directCosts);
  const feeValid = hasNumericValue(d.platformFeePercent) &&
    Number(d.platformFeePercent) >= 0 && Number(d.platformFeePercent) <= 100;
  const currencyValid = validCurrency(d.currency) &&
    validCurrency(d.dealCurrency) && d.dealCurrency === d.currency &&
    (d.costCurrency === undefined || d.costCurrency === d.currency);
  const capacityValid = finiteNonNegative(d.availableHours);
  const rateFloorValid = finiteNonNegative(d.minimumHourlyRate);
  const deadlineValid = finiteNonNegative(d.daysUntilDeadline) && finiteNonNegative(d.hoursPerDay);

  const checks = {
    amount: amountValid,
    estimate: hoursValid,
    costs: costValid,
    platformFee: feeValid,
    currency: currencyValid,
    capacity: capacityValid,
    minimumRate: rateFloorValid,
    deadline: deadlineValid
  };
  const missing = Object.entries(checks).filter(([, ok]) => !ok).map(([key]) => key);
  if (missing.length) {
    return {
      decision: "insufficient_inputs",
      checks,
      missing,
      metrics: null,
      blockers: ["Complete all numeric, currency, and deadline inputs before estimating feasibility."],
      disclaimer: "Estimate only; not a quote, tax calculation, payment confirmation, or acceptance of work."
    };
  }

  const gross = Number(d.grossAmount);
  const fee = gross * Number(d.platformFeePercent) / 100;
  const netBeforeTax = gross - fee - Number(d.directCosts);
  const hours = Number(d.estimatedHours);
  const effectiveHourlyRate = netBeforeTax / hours;
  const deadlineCapacity = Number(d.daysUntilDeadline) * Number(d.hoursPerDay);
  const usableCapacity = Math.min(Number(d.availableHours), deadlineCapacity);
  const capacityPass = hours <= usableCapacity;
  const ratePass = netBeforeTax >= 0 && effectiveHourlyRate >= Number(d.minimumHourlyRate);
  const verification = {
    funding: d.fundingVerified === true,
    availability: d.availabilityVerified === true,
    payout: d.payoutVerified === true,
    eligibility: d.eligibilityVerified === true,
    scope: d.scopeConfirmed === true
  };
  const unverified = Object.entries(verification).filter(([, ok]) => !ok).map(([key]) => key);
  const blockers = [];
  if (!capacityPass) blockers.push("Estimated effort exceeds available hours or deadline capacity.");
  if (!ratePass) blockers.push("Net hourly estimate is below the operator's minimum rate or net proceeds are negative.");
  if (unverified.length) blockers.push("Manual verification remains incomplete: " + unverified.join(", ") + ".");

  let decision = "manual_review_required";
  if (!capacityPass) decision = "capacity_not_feasible";
  else if (!ratePass) decision = "below_minimum_rate";
  else if (unverified.length) decision = "verification_incomplete";

  return {
    decision,
    checks,
    verification,
    missingVerification: unverified,
    blockers,
    metrics: {
      grossAmount: gross,
      platformFee: fee,
      directCosts: Number(d.directCosts),
      netBeforeTax,
      estimatedHours: hours,
      effectiveHourlyRate,
      minimumHourlyRate: Number(d.minimumHourlyRate),
      deadlineCapacityHours: deadlineCapacity,
      availableHours: Number(d.availableHours),
      usableCapacityHours: usableCapacity,
      currency: d.currency
    },
    disclaimer: "Net before tax only: excludes taxes, insurance, overhead, unpaid communication, revisions, and other indirect costs. Estimates depend on operator-entered inputs and do not verify actual payment or guarantee income."
  };
}
