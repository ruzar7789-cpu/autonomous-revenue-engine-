export const READINESS_WEIGHTS = Object.freeze({
  source: 15,
  scope: 25,
  deliverables: 20,
  budget: 20,
  deadline: 20
});

const validCurrency = (value) => typeof value === "string" && /^[A-Z]{3}$/.test(value);
const validHttps = (value) => {
  try { return new URL(value).protocol === "https:"; }
  catch { return false; }
};

export function scoreOpportunityReadiness(deal, now = new Date()) {
  const d = deal && typeof deal === "object" ? deal : {};
  const checks = {
    source: validHttps(d.sourceUrl),
    scope: typeof d.description === "string" && d.description.trim().length >= 80,
    deliverables: typeof d.deliverables === "string" && d.deliverables.trim().length >= 20,
    budget: Number.isFinite(Number(d.amount)) && Number(d.amount) > 0 && validCurrency(d.currency),
    deadline: typeof d.deadline === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.deadline) &&
      Number.isFinite(Date.parse(d.deadline + "T23:59:59Z")) &&
      Date.parse(d.deadline + "T23:59:59Z") >= now.getTime()
  };
  const missing = Object.entries(checks).filter(([, passed]) => !passed).map(([key]) => key);
  const score = Object.entries(checks).reduce((total, [key, passed]) =>
    total + (passed ? READINESS_WEIGHTS[key] : 0), 0);
  return {
    score,
    checks,
    missing,
    label: score === 100 ? "complete_for_manual_review" : score >= 60 ? "needs_review" : "insufficient_information",
    disclaimer: "Readiness score only. It does not verify funding, availability, eligibility, payout, acceptance, or guarantee income."
  };
}
