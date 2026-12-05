import { isValidEvidenceReference } from "./deal-evidence.mjs";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const validHttps = (value) => {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
};

export function scoreOpportunityPriority(deal) {
  const d = deal && typeof deal === "object" ? deal : {};
  const readiness = Number.isFinite(Number(d.readinessScore))
    ? clamp(Number(d.readinessScore), 0, 100) : 0;
  const readinessPoints = readiness * 0.25;
  const sourcePoints = validHttps(d.sourceUrl) ? 10 : 0;

  const metrics = d.feasibility?.metrics;
  const decision = d.feasibility?.decision;
  let economicsPoints = 0;
  if (metrics && Number.isFinite(Number(metrics.effectiveHourlyRate)) &&
      Number.isFinite(Number(metrics.minimumHourlyRate)) &&
      Number(metrics.netBeforeTax) >= 0 &&
      !["capacity_not_feasible", "below_minimum_rate", "insufficient_inputs"].includes(decision)) {
    const floor = Number(metrics.minimumHourlyRate);
    const rate = Number(metrics.effectiveHourlyRate);
    economicsPoints = floor > 0 ? 25 * clamp(rate / floor, 0, 1) : 25;
  }

  const evidenceKeys = ["funded", "available", "eligibility", "payout", "criteria"];
  const evidence = d.verification && typeof d.verification === "object" ? d.verification : {};
  const refs = evidence.evidenceByCheck && typeof evidence.evidenceByCheck === "object"
    ? evidence.evidenceByCheck : {};
  const evidenceCount = evidenceKeys.filter(key =>
    evidence[key] === true && isValidEvidenceReference(refs[key])
  ).length;
  const evidencePoints = evidenceCount * 6;

  let reliabilityPoints = d.rewardVerified === true ? 10 : 0;
  if (d.scannerStatus && d.scannerStatus === "unverified_manual_review_required") reliabilityPoints += 0;
  let riskPenalty = 0;
  const status = String(d.scannerStatus || "");
  if (["blocked_canonical_source_closed", "blocked_canonical_source_claimed", "blocked_opire_claimed_or_in_progress", "blocked_canonical_reward_unreliable"].includes(status)) riskPenalty += 40;
  if (status === "multiple_canonical_sources_review_required") riskPenalty += 20;
  if (status === "duplicate_review_required") riskPenalty += 15;
  if (status === "canonical_source_lookup_failed") riskPenalty += 20;
  if (d.rewardMismatch === true) riskPenalty += 15;
  if (Array.isArray(d.riskFlags)) riskPenalty += d.riskFlags.length * 5;

  const rawScore = sourcePoints + readinessPoints + economicsPoints + evidencePoints + reliabilityPoints - riskPenalty;
  const score = Math.round(clamp(rawScore, 0, 100));
  const band = score >= 75 ? "high_manual_review" : score >= 50 ? "medium_manual_review" : "low_manual_review";
  const components = {
    source: sourcePoints,
    readiness: readinessPoints,
    economics: economicsPoints,
    evidence: evidencePoints,
    reliability: reliabilityPoints,
    riskPenalty
  };
  return {
    score,
    band,
    components,
    evidenceCount,
    label: band === "high_manual_review" ? "Vysoká priorita ruční kontroly" :
      band === "medium_manual_review" ? "Střední priorita ruční kontroly" : "Nízká priorita ruční kontroly",
    disclaimer: "Pořadí pouze pomáhá určit, co ručně prověřit dříve. Neověřuje skutečnou zakázku, financování, dostupnost ani výplatu a nikdy nepřijímá práci."
  };
}
