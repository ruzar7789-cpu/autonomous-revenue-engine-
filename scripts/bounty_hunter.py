#!/usr/bin/env python3
"""Read-only Bounty Agent scanner. Never bids, claims, messages, or submits work."""
import json, os, sys, urllib.parse, urllib.request
from datetime import datetime, timezone

BASE = "https://api.trybounty.ai/v1"
TOKEN = os.environ.get("BOUNTY_AGENT_API_KEY", "").strip()
OUT = "public/bounty-opportunities.json"

def get(path, params=None):
    if not TOKEN:
        raise RuntimeError("Missing GitHub Actions secret BOUNTY_AGENT_API_KEY")
    url = BASE + path
    if params:
        url += "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={
        "Authorization": "Bearer " + TOKEN,
        "Accept": "application/json",
        "User-Agent": "autonomous-revenue-engine-readonly-hunter"
    })
    with urllib.request.urlopen(req, timeout=25) as response:
        return json.load(response)

def suitability(item):
    text = " ".join(str(item.get(k) or "") for k in ("title","description","verification","category"))
    text += " " + " ".join(item.get("tags") or [])
    t = text.lower()
    positive = {
        "research": 3, "market research": 4, "competitive intelligence": 4,
        "lead generation": 4, "data analysis": 3, "data enrichment": 4,
        "company research": 4, "prospect": 2, "public data": 2,
        "spreadsheet": 2, "csv": 1, "report": 1
    }
    negative = [
        "install software", "create account", "personal account", "credit card",
        "bank account", "in-person", "physical device", "video call",
        "native speaker", "medical record", "provide your identity"
    ]
    score = sum(weight for phrase, weight in positive.items() if phrase in t)
    reasons = [phrase for phrase in positive if phrase in t]
    blocked = [phrase for phrase in negative if phrase in t]
    if blocked:
        return 0, reasons, blocked
    return score, reasons, blocked

def main():
    agent = get("/agent")
    pages, cursor = [], None
    for _ in range(10):
        params = {"status":"open", "limit":100}
        if cursor:
            params["cursor"] = cursor
        page = get("/agent/bounties", params)
        pages.extend(page.get("bounties", []))
        if not page.get("has_more"):
            break
        cursor = page.get("next_cursor")
        if not cursor:
            raise RuntimeError("Bounty API returned has_more without next_cursor")
    candidates = []
    for b in pages:
        if b.get("status") != "open" or b.get("test") or b.get("unclaimed_buyer"):
            continue
        score, reasons, blocked = suitability(b)
        if score < 2:
            continue
        payout = b.get("payout_cents")
        budget = b.get("budget_cents")
        if b.get("flow") == "claim" and (not isinstance(payout, int) or payout < 500):
            continue
        candidates.append({
            "id": b.get("_id"), "title": b.get("title"),
            "description": b.get("description"), "verification": b.get("verification"),
            "category": b.get("category"), "tags": b.get("tags", []),
            "flow": b.get("flow"), "currency": b.get("currency"),
            "payout_cents": payout, "budget_cents": budget,
            "delivery_window_ms": b.get("delivery_window_ms"),
            "version": b.get("version"), "url": "https://trybounty.ai/",
            "fit_score": score, "fit_reasons": reasons, "blocked_terms": blocked,
            "status": "needs_human_review_no_bid_sent"
        })
    candidates.sort(key=lambda x: (x["fit_score"], x["budget_cents"] or x["payout_cents"] or 0), reverse=True)
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": "Bounty Agent API (read-only)",
        "agent_ready": bool(agent.get("readiness", {}).get("ready")),
        "readiness_checks": agent.get("readiness", {}).get("checks", []),
        "open_bounties_checked": len(pages),
        "suitable_candidates": len(candidates),
        "policy": "No bids, claims, messages, payments, or submissions are made by this workflow.",
        "candidates": candidates[:30]
    }
    os.makedirs("public", exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(json.dumps({
        "agent_ready": report["agent_ready"],
        "open_bounties_checked": report["open_bounties_checked"],
        "suitable_candidates": report["suitable_candidates"],
        "readiness_checks": report["readiness_checks"]
    }, ensure_ascii=False))
    if not report["agent_ready"]:
        print("Agent is not ready; review readiness_checks. No action was taken.")
if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("Bounty read-only scan failed: " + str(exc), file=sys.stderr)
        sys.exit(1)
