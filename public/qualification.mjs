export const QUALIFICATION_CHECKS = ["funded","available","eligibility","payout","criteria","deviceFit"];

export function qualificationReady(verification, isValidReference) {
  const value = verification && typeof verification === "object" ? verification : {};
  if (typeof isValidReference !== "function") return false;
  return QUALIFICATION_CHECKS.every((key) =>
    value[key] === true &&
    isValidReference(value.evidenceByCheck && value.evidenceByCheck[key])
  );
}

const BLOCKED_SOURCE_STATES = new Set([
  "blocked_canonical_source_closed",
  "blocked_canonical_source_claimed",
  "blocked_opire_claimed_or_in_progress",
  "blocked_canonical_reward_unreliable",
  "duplicate_review_required",
  "multiple_canonical_sources_review_required",
  "canonical_source_lookup_failed",
  "canonical_source_missing",
  "candidate_not_in_latest_scan"
]);

export function canPrepareOffer(verification, feasibility, isValidReference, sourceStatus) {
  return qualificationReady(verification, isValidReference) &&
    feasibility && feasibility.decision === "manual_review_required" &&
    !BLOCKED_SOURCE_STATES.has(String(sourceStatus || ""));
}
