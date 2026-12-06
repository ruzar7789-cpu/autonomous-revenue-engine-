import test from "node:test";
import assert from "node:assert/strict";
import { qualificationReady, canPrepareOffer, QUALIFICATION_CHECKS } from "../public/qualification.mjs";

const validRef = (value) => typeof value === "string" && value.trim().length >= 5 && !["TBD","pending","test"].includes(value.trim().toLowerCase());
const complete = {
  funded:true, available:true, eligibility:true, payout:true, criteria:true, deviceFit:true,
  evidenceByCheck:Object.fromEntries(QUALIFICATION_CHECKS.map((key)=>[key,"evidence-"+key]))
};

test("qualification requires six affirmative checks and six individual evidence references",()=>{
 assert.equal(qualificationReady(complete,validRef),true);
});
test("a missing device compatibility evidence reference blocks qualification",()=>{
 const value=structuredClone(complete); delete value.evidenceByCheck.deviceFit;
 assert.equal(qualificationReady(value,validRef),false);
});
test("a generic placeholder cannot qualify a deal",()=>{
 const value=structuredClone(complete); value.evidenceByCheck.funded="TBD";
 assert.equal(qualificationReady(value,validRef),false);
});
test("an unchecked criterion blocks qualification even with evidence",()=>{
 const value=structuredClone(complete); value.deviceFit=false;
 assert.equal(qualificationReady(value,validRef),false);
});
test("legacy single evidence field cannot bypass individual evidence requirements",()=>{
 const value={funded:true,available:true,eligibility:true,payout:true,criteria:true,evidence:"one-general-link"};
 assert.equal(qualificationReady(value,validRef),false);
});
test("invalid validator fails closed",()=>{
 assert.equal(qualificationReady(complete,null),false);
});


test("offer preparation requires all evidence plus a passing feasibility decision", () => {
  const verification = {funded:true,available:true,eligibility:true,payout:true,criteria:true,deviceFit:true,evidenceByCheck:Object.fromEntries(["funded","available","eligibility","payout","criteria","deviceFit"].map(key=>[key,"https://example.com/"+key]))};
  const valid = value => typeof value === "string" && value.startsWith("https://");
  assert.equal(canPrepareOffer(verification,{decision:"manual_review_required"},valid),true);
  assert.equal(canPrepareOffer(verification,{decision:"verification_incomplete"},valid),false);
  assert.equal(canPrepareOffer(verification,{decision:"below_minimum_rate"},valid),false);
  assert.equal(canPrepareOffer(verification,{decision:"capacity_not_feasible"},valid),false);
  assert.equal(canPrepareOffer(verification,{decision:"insufficient_inputs"},valid),false);
  assert.equal(canPrepareOffer(verification,{decision:"manual_review_required"},valid,"blocked_canonical_reward_unreliable"),false);
  assert.equal(canPrepareOffer(verification,{decision:"manual_review_required"},valid,"blocked_canonical_source_claimed"),false);
  assert.equal(canPrepareOffer(verification,{decision:"manual_review_required"},valid,"duplicate_review_required"),false);
  assert.equal(canPrepareOffer(verification,{decision:"manual_review_required"},valid,"candidate_not_in_latest_scan"),false);
});

test("Android and Termux execution evidence is mandatory",()=>{
 const value=structuredClone(complete);
 value.deviceFit=false;
 assert.equal(qualificationReady(value,validRef),false);
 value.deviceFit=true;
 value.evidenceByCheck.deviceFit="https://example.com/android-termux-compatibility";
 assert.equal(qualificationReady(value,validRef),true);
});
