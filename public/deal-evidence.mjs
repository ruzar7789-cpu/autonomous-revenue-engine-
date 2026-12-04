const QA_KEYS = ["scope", "acceptance", "tests", "manual", "security", "responsive", "quality", "handover"];
const VALID_STAGES = new Set(["new","verifying","qualified","offer_draft","offer_sent","accepted","in_progress","qa","ready","delivered","paid","rejected"]);
const LATE_STAGES = new Set(["accepted","in_progress","qa","ready","delivered","paid"]);
const QA_STAGES = new Set(["ready","delivered","paid"]);
const DELIVERY_STAGES = new Set(["delivered","paid"]);

export function isValidEvidenceReference(value) {
  const ref = String(value ?? "").trim();
  if (ref.length < 6 || ref.length > 500) return false;
  if (/^(?:n\/?a|none|null|unknown|tbd|todo|test|placeholder|pending|not provided|missing)$/i.test(ref)) return false;
  if (/[\u0000-\u001f<>]/.test(ref)) return false;
  if (/^https?:\/\//i.test(ref)) {
    try {
      const url = new URL(ref);
      return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password;
    } catch {
      return false;
    }
  }
  return /^[A-Za-z0-9][A-Za-z0-9 ._:/#?=&%+@-]{5,499}$/.test(ref);
}

function hasValidDate(value) {
  const date = String(value ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function allQaPassed(deal) {
  return deal.qaPassed === true &&
    QA_KEYS.every(key => deal.qa?.[key] === true) &&
    String(deal.qaNotes ?? "").trim().length >= 5;
}

function hasAcceptedOrder(deal) {
  return deal.acceptanceConfirmed === true &&
    isValidEvidenceReference(deal.buyerAcceptanceRef) &&
    isValidEvidenceReference(deal.fundingTermsRef);
}

function hasSentOffer(deal) {
  return isValidEvidenceReference(deal.offerSentRef);
}

function hasDelivered(deal) {
  return deal.deliveryConfirmed === true && isValidEvidenceReference(deal.deliveryRef);
}

function hasReceivedPayment(deal) {
  return deal.paymentConfirmed === true &&
    isValidEvidenceReference(deal.paymentRef) &&
    Number.isFinite(Number(deal.paidAmount)) &&
    Number(deal.paidAmount) > 0 &&
    hasValidDate(deal.paidAt);
}

export function normalizeDealEvidence(input) {
  const deal = input && typeof input === "object" && !Array.isArray(input) ? { ...input } : {};
  const from = VALID_STAGES.has(deal.status) ? deal.status : "new";
  let to = from;
  let reason = "";
  const lower = (stage, why) => {
    to = stage;
    reason = why;
  };

  if (["offer_sent", ...LATE_STAGES].includes(to) && !hasSentOffer(deal)) {
    lower("offer_draft", "Chybí platná reference skutečně odeslané nabídky");
  }
  if (LATE_STAGES.has(to) && !hasAcceptedOrder(deal)) {
    lower(hasSentOffer(deal) ? "offer_sent" : "offer_draft", "Chybí potvrzené písemné přijetí nebo reference ověřených platebních podmínek");
  }
  if (["qa", "ready", "delivered", "paid"].includes(to)) {
    const tasks = Array.isArray(deal.tasks) ? deal.tasks : [];
    if (!tasks.length || tasks.some(task => task?.done !== true)) {
      lower("in_progress", "Realizační plán není dokončen");
    }
  }
  if (QA_STAGES.has(to) && !allQaPassed(deal)) {
    lower("qa", "Chybí potvrzení všech QA kontrol nebo zápis výsledků");
  }
  if (DELIVERY_STAGES.has(to) && !hasDelivered(deal)) {
    lower("ready", "Chybí potvrzení skutečného předání nebo platná reference výstupu");
  }
  if (to === "paid" && !hasReceivedPayment(deal)) {
    lower("delivered", "Chybí potvrzení skutečně přijaté platby, částka, datum nebo reference transakce");
  }

  deal.status = to;
  return { deal, from, to, changed: from !== to, reason };
}
