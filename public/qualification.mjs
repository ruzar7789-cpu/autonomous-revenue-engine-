export const QUALIFICATION_CHECKS = ["funded","available","eligibility","payout","criteria"];

export function qualificationReady(verification, isValidReference) {
  const value = verification && typeof verification === "object" ? verification : {};
  if (typeof isValidReference !== "function") return false;
  return QUALIFICATION_CHECKS.every((key) =>
    value[key] === true &&
    isValidReference(value.evidenceByCheck && value.evidenceByCheck[key])
  );
}

export function canPrepareOffer(verification, feasibility, isValidReference) {
  return qualificationReady(verification, isValidReference) &&
    feasibility && feasibility.decision === "manual_review_required";
}
