import test from "node:test";
import assert from "node:assert/strict";
import { qualificationReady, QUALIFICATION_CHECKS } from "../public/qualification.mjs";

const validRef = (value) => typeof value === "string" && value.trim().length >= 5 && !["TBD","pending","test"].includes(value.trim().toLowerCase());
const complete = {
  funded:true, available:true, eligibility:true, payout:true, criteria:true,
  evidenceByCheck:Object.fromEntries(QUALIFICATION_CHECKS.map((key)=>[key,"evidence-"+key]))
};

test("qualification requires five affirmative checks and five individual evidence references",()=>{
 assert.equal(qualificationReady(complete,validRef),true);
});
test("a single missing evidence reference blocks qualification",()=>{
 const value=structuredClone(complete); delete value.evidenceByCheck.payout;
 assert.equal(qualificationReady(value,validRef),false);
});
test("a generic placeholder cannot qualify a deal",()=>{
 const value=structuredClone(complete); value.evidenceByCheck.funded="TBD";
 assert.equal(qualificationReady(value,validRef),false);
});
test("an unchecked criterion blocks qualification even with evidence",()=>{
 const value=structuredClone(complete); value.eligibility=false;
 assert.equal(qualificationReady(value,validRef),false);
});
test("legacy single evidence field cannot bypass individual evidence requirements",()=>{
 const value={funded:true,available:true,eligibility:true,payout:true,criteria:true,evidence:"one-general-link"};
 assert.equal(qualificationReady(value,validRef),false);
});
test("invalid validator fails closed",()=>{
 assert.equal(qualificationReady(complete,null),false);
});
