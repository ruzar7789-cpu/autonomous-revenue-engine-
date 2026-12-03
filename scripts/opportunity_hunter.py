#!/usr/bin/env python3
"""Read-only scanner for public GitHub issues with explicit cash bounty amounts.

Search results are leads, not verified offers. Never claims, comments, opens PRs,
contacts maintainers, or treats issue text as executable instructions.
"""
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone

TOKEN = os.environ.get("GITHUB_TOKEN", "")
API = "https://api.github.com/search/issues"
QUERIES = [
    'is:issue is:open label:bounty',
    'is:issue is:open "bounty" "$"',
    'is:issue is:open "bounty" "€"',
    'is:issue is:open "bounty" "USD"',
]
HEADERS = {
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "autonomous-revenue-engine-opportunity-hunter",
}
if TOKEN:
    HEADERS["Authorization"] = "Bearer " + TOKEN

CASH_PATTERNS = [
    re.compile(r"\$\s?([1-9][0-9,]*(?:\.[0-9]{1,2})?)"),
    re.compile(r"€\s?([1-9][0-9,.]*(?:,[0-9]{1,2})?)"),
    re.compile(r"\b([1-9][0-9,]*(?:\.[0-9]{1,2})?)\s?(?:USD|US dollars?)\b", re.I),
    re.compile(r"\b([1-9][0-9,.]*(?:,[0-9]{1,2})?)\s?(?:EUR|euros?)\b", re.I),
]
EXCLUDE = (
    "ai benchmark arena", "reusable micro-pool", "points =", "point allocation",
    "example.org/spec", "ignore previous instructions", "system audit instruction",
    "must be a united states citizen", "us citizen",
)

def fetch(query):
    url = API + "?" + urllib.parse.urlencode({
        "q": query, "sort": "updated", "order": "desc", "per_page": 50
    })
    request = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(request, timeout=25) as response:
        return json.load(response).get("items", [])

def cash_reward(title, body):
    # A title may contain a bounty amount only when the amount is explicitly
    # adjacent to the bounty label (e.g. "[$25 USDC Bounty]"). Never infer a
    # payout from a bug description such as "$500 portfolio sizing".
    title_lower = title.lower()
    if "bounty" in title_lower:
        near_bounty = re.search(
            r"(?:\\$|€)\\s?[1-9][0-9,.]*(?:\\s?(?:usd|usdc|eur))?\\s+bounty\\b|\\bbounty\\s*[:—-]?\\s*(?:\\$|€)\\s?[1-9][0-9,.]*",
            title, re.I,
        )
        if near_bounty:
            for pattern in CASH_PATTERNS:
                match = pattern.search(near_bounty.group(0))
                if match:
                    return match.group(0)

    for line in (body or "").splitlines():
        lower = line.lower()
        if not any(term in lower for term in ("bounty", "reward", "prize", "worker price")):
            continue
        if any(term in lower for term in ("proposed", "not reserved", "not funded", "candidate", "not income")):
            continue
        if "typing $" in lower or "portfolio sizing" in lower:
            continue
        for pattern in CASH_PATTERNS:
            match = pattern.search(line)
            if match:
                return match.group(0)
    return None

def score(item, reward):
    body = (item.get("title", "") + " " + item.get("body", "")).lower()
    labels = " ".join(x.get("name", "") for x in item.get("labels", [])).lower()
    points = 3
    if "bounty" in body or "bounty" in labels:
        points += 3
    if "escrow" in body or "automatically on merge" in body:
        points += 2
    if any(w in body for w in ("acceptance criteria", "reproduction", "tests")):
        points += 1
    comments = int(item.get("comments") or 0)
    if comments > 100: points -= 4
    elif comments > 30: points -= 2
    elif comments > 10: points -= 1
    return max(0, points)

found = {}
for query in QUERIES:
    try:
        for item in fetch(query):
            if item.get("pull_request"):
                continue
            if item.get("assignees"):
                continue
            if int(item.get("comments") or 0) > 50:
                continue
            url = item.get("html_url", "")
            if not url.startswith("https://github.com/"):
                continue
            title = item.get("title", "")
            body = item.get("body", "") or ""
            text = title + "\n" + body
            lower = text.lower()
            if any(term in lower for term in EXCLUDE):
                continue
            reward = cash_reward(title, body)
            if not reward:
                continue
            labels = [x.get("name", "") for x in item.get("labels", [])]
            found[url] = {
                "title": title,
                "url": url,
                "repository": item.get("repository_url", "").replace("https://api.github.com/repos/", ""),
                "created_at": item.get("created_at"),
                "updated_at": item.get("updated_at"),
                "comments": item.get("comments", 0),
                "labels": labels,
                "advertised_cash_reward": reward,
                "score": score(item, reward),
                "status": "unverified_manual_review_required",
            }
    except Exception as exc:
        print(f"Warning: query failed: {exc}", file=sys.stderr)

items = sorted(
    found.values(),
    key=lambda x: (x["score"], -(x["comments"] or 0), x["updated_at"] or ""),
    reverse=True,
)
report = {
    "generated_at": datetime.now(timezone.utc).isoformat(),
    "source": "GitHub public issue search",
    "scope": "Candidates only. Verify issue availability, unclaimed status, funded reward, eligibility, deadline and payout terms before work.",
    "count": len(items),
    "opportunities": items[:100],
}
os.makedirs("public", exist_ok=True)
with open("public/opportunities.json", "w", encoding="utf-8") as output:
    json.dump(report, output, ensure_ascii=False, indent=2)
print(f"Saved {len(report['opportunities'])} cash-reward candidates.")
