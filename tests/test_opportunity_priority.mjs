import test from "node:test";
import assert from "node:assert/strict";
import { scoreOpportunityPriority } from "../public/opportunity-priority.mjs";

const complete = {
  sourceUrl: "https://github.com/example/project/issues/1",
  readinessScore: 100,
  feasibility: {
    decision: "manual_review_required",
    metrics: {effectiveHourlyRate: 30, minimumHourlyRate: 20, netBeforeTax: 500}
  },
  verification: {
    funded: true, available: true, eligibility: true, payout: true, criteria: true,
    evidenceByCheck: {
      funded: "https://example.com/funding",
      available: "https://example.com/available",
      eligibility: "https://example.com/eligibility",
      payout: "https://example.com/payout",
      criteria: "https://example.com/criteria"
    }
  },
  rewardVerified: true
};

test("scores a fully evidenced, economically viable case as high manual-review priority", () => {
  const result = scoreOpportunityPriority(complete);
  assert.equal(result.score, 100);
  assert.equal(result.band, "high_manual_review");
  assert.equal(result.evidenceCount, 5);
});
test("missing source and evidence never receive their points", () => {
  const result = scoreOpportunityPriority({});
  assert.equal(result.score, 0);
  assert.equal(result.components.source, 0);
  assert.equal(result.components.evidence, 0);
});
test("readiness contributes only its weighted share", () => {
  const result = scoreOpportunityPriority({readinessScore: 80});
  assert.equal(result.components.readiness, 20);
});
test("unverified evidence references do not count", () => {
  const result = scoreOpportunityPriority({
    verification: {funded: true, evidenceByCheck: {funded: "pending"}}
  });
  assert.equal(result.evidenceCount, 0);
});
test("false verification flags do not count even with URLs", () => {
  const result = scoreOpportunityPriority({
    verification: {funded: false, evidenceByCheck: {funded: "https://example.com/evidence"}}
  });
  assert.equal(result.evidenceCount, 0);
});
test("economics points require valid metrics and no hard feasibility blocker", () => {
  const good = scoreOpportunityPriority({feasibility: {decision: "manual_review_required", metrics: {effectiveHourlyRate: 25, minimumHourlyRate: 20, netBeforeTax: 100}}});
  const bad = scoreOpportunityPriority({feasibility: {decision: "below_minimum_rate", metrics: {effectiveHourlyRate: 5, minimumHourlyRate: 20, netBeforeTax: 10}}});
  assert.equal(good.components.economics, 25);
  assert.equal(bad.components.economics, 0);
});
test("verification-incomplete feasibility receives no economics points", () => {
  const result = scoreOpportunityPriority({feasibility: {decision: "verification_incomplete", metrics: {effectiveHourlyRate: 30, minimumHourlyRate: 20, netBeforeTax: 500}}});
  assert.equal(result.components.economics, 0);
});
test("blocked and duplicate scanner states reduce priority", () => {
  const blocked = scoreOpportunityPriority({...complete, scannerStatus: "blocked_canonical_source_claimed"});
  const duplicate = scoreOpportunityPriority({...complete, scannerStatus: "duplicate_review_required"});
  assert.ok(blocked.score < scoreOpportunityPriority(complete).score && duplicate.score < scoreOpportunityPriority(complete).score);
});
test("unreliable canonical reward status receives a high-risk penalty", () => {
  const result = scoreOpportunityPriority({...complete, scannerStatus: "blocked_canonical_reward_unreliable"});
  assert.equal(result.components.riskPenalty, 40);
  assert.equal(result.score, 60);
});

test("reward mismatch applies a risk penalty", () => {
  const result = scoreOpportunityPriority({...complete, rewardMismatch: true});
  assert.equal(result.components.riskPenalty, 15);
  assert.equal(result.score, 85);
});
test("risk flags are penalized and score remains bounded", () => {
  const result = scoreOpportunityPriority({readinessScore: 100, riskFlags: Array(30).fill("risk")});
  assert.equal(result.score, 0);
});
test("the output explicitly remains manual review, not automatic acceptance", () => {
  const result = scoreOpportunityPriority(complete);
  assert.match(result.label, /ruční kontroly/);
  assert.match(result.disclaimer, /nikdy nepřijímá práci/);
});
