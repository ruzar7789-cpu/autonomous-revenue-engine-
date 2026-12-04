import test from "node:test";
import assert from "node:assert/strict";
import { isValidEvidenceReference, normalizeDealEvidence } from "../public/deal-evidence.mjs";

const valid = {
  status: "paid",
  offerSentRef: "proposal-thread-2026-11",
  acceptanceConfirmed: true,
  buyerAcceptanceRef: "signed-order-2026-11",
  fundingTermsRef: "escrow-milestone-2026-11",
  tasks: [{ id: "1", done: true }],
  qa: { scope: true, acceptance: true, tests: true, manual: true, security: true, responsive: true, quality: true, handover: true },
  qaPassed: true,
  qaNotes: "All acceptance checks and smoke tests passed.",
  deliveryConfirmed: true,
  deliveryRef: "delivery-ticket-2026-11",
  paymentConfirmed: true,
  paymentRef: "bank-transfer-2026-11",
  paidAmount: 125,
  paidAt: "2026-11-28"
};

test("evidence references reject blanks, placeholders, unsafe URLs and control characters", () => {
  for (const value of ["", "TBD", "pending", "test", "https://", "http://example.com", "abc\n123", "none"]) {
    assert.equal(isValidEvidenceReference(value), false, String(value));
  }
  assert.equal(isValidEvidenceReference("order-2026-11-29"), true);
  assert.equal(isValidEvidenceReference("https://example.com/orders/123456"), true);
});

test("a complete, confirmed delivery and payment record can remain paid", () => {
  const result = normalizeDealEvidence(valid);
  assert.equal(result.changed, false);
  assert.equal(result.deal.status, "paid");
});

test("legacy imported paid record without confirmation flags cannot count as revenue", () => {
  const imported = { ...valid };
  delete imported.acceptanceConfirmed;
  delete imported.qaPassed;
  delete imported.deliveryConfirmed;
  delete imported.paymentConfirmed;
  const result = normalizeDealEvidence(imported);
  assert.equal(result.changed, true);
  assert.equal(result.to, "offer_sent");
});

test("paid status without transaction reference and confirmation falls back to delivered", () => {
  const result = normalizeDealEvidence({ ...valid, paymentConfirmed: false, paymentRef: "TBD" });
  assert.equal(result.to, "delivered");
});

test("delivered status without delivery confirmation falls back to ready", () => {
  const result = normalizeDealEvidence({ ...valid, status: "delivered", deliveryConfirmed: false });
  assert.equal(result.to, "ready");
});

test("ready or paid status without a complete QA checklist falls back to QA", () => {
  const result = normalizeDealEvidence({ ...valid, qa: { tests: true }, qaPassed: true });
  assert.equal(result.to, "qa");
});

test("implementation stages without an approved customer acceptance fall back to offer_sent", () => {
  const result = normalizeDealEvidence({ ...valid, acceptanceConfirmed: false });
  assert.equal(result.to, "offer_sent");
});

test("implementation and QA status cannot skip unfinished delivery tasks", () => {
  const result = normalizeDealEvidence({ ...valid, tasks: [{ id: "1", done: false }] });
  assert.equal(result.to, "in_progress");
});

test("invalid dates and zero-value payment evidence cannot mark a deal paid", () => {
  assert.equal(normalizeDealEvidence({ ...valid, paidAt: "2026-02-31" }).to, "delivered");
  assert.equal(normalizeDealEvidence({ ...valid, paidAmount: 0 }).to, "delivered");
});
