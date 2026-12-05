import test from "node:test";
import assert from "node:assert/strict";
import { scoreOpportunityReadiness } from "../public/opportunity-readiness.mjs";

const now = new Date("2026-12-05T12:00:00Z");
const complete = {
  sourceUrl:"https://github.com/example/repo/issues/1",
  description:"A sufficiently detailed scope that explains the required work, constraints, context, and expected behavior for the implementation.",
  deliverables:"Working implementation, tests, and handover notes",
  amount:500,
  currency:"EUR",
  deadline:"2026-12-20"
};

test("complete input reaches 100 but remains manual review", () => {
  const result = scoreOpportunityReadiness(complete, now);
  assert.equal(result.score, 100);
  assert.equal(result.label, "complete_for_manual_review");
  assert.match(result.disclaimer, /does not verify funding/);
});
test("missing source link loses source points", () => {
  const result = scoreOpportunityReadiness({...complete, sourceUrl:""}, now);
  assert.equal(result.score, 85);
  assert.ok(result.missing.includes("source"));
});
test("scanner candidates with zero confirmed amount do not receive budget points", () => {
  const result = scoreOpportunityReadiness({...complete, amount:0}, now);
  assert.equal(result.score, 80);
  assert.ok(result.missing.includes("budget"));
});
test("invalid currency blocks budget points", () => {
  assert.equal(scoreOpportunityReadiness({...complete, currency:"EURO"}, now).score, 80);
});
test("past and malformed deadlines both fail closed", () => {
  assert.equal(scoreOpportunityReadiness({...complete, deadline:"2026-12-01"}, now).score, 80);
  assert.equal(scoreOpportunityReadiness({...complete, deadline:"soon"}, now).score, 80);
});
test("thin scope and deliverables are marked missing", () => {
  const result = scoreOpportunityReadiness({...complete, description:"Short", deliverables:"No"}, now);
  assert.equal(result.score, 55);
  assert.deepEqual(result.missing.sort(), ["deliverables","scope"]);
});
test("malformed and non-HTTPS sources are rejected", () => {
  assert.equal(scoreOpportunityReadiness({...complete, sourceUrl:"http://example.com"}, now).score, 85);
  assert.equal(scoreOpportunityReadiness({...complete, sourceUrl:"not a URL"}, now).score, 85);
});
test("null input returns zero and all missing checks", () => {
  const result = scoreOpportunityReadiness(null, now);
  assert.equal(result.score, 0);
  assert.equal(result.missing.length, 5);
});
