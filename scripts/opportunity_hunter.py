#!/usr/bin/env python3
"""Read-only public GitHub issue bounty scanner. Never submits bids or contacts authors."""
import json, os, re, sys, urllib.parse, urllib.request
from datetime import datetime, timezone

TOKEN = os.environ.get("GITHUB_TOKEN", "")
API = "https://api.github.com/search/issues"
QUERIES = [
    'is:issue is:open label:bounty',
    'is:issue is:open "bounty" "reward"',
    'is:issue is:open "paid" "reward"',
]
HEADERS = {
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "autonomous-revenue-engine-opportunity-hunter",
}
if TOKEN:
    HEADERS["Authorization"] = "Bearer " + TOKEN

def fetch(query):
    url = API + "?" + urllib.parse.urlencode({"q": query, "sort": "updated", "order": "desc", "per_page": 50})
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=25) as response:
        return json.load(response).get("items", [])

def score(item):
    text = (item.get("title", "") + " " + item.get("body", "")).lower()
    labels = " ".join(x.get("name", "") for x in item.get("labels", [])).lower()
    points = 0
    if "bounty" in text or "bounty" in labels: points += 4
    if "paid" in text or "reward" in text or "compensation" in text: points += 3
    if re.search(r'\$\s?\d+|€\s?\d+|\d+\s?(usd|eur)', text): points += 2
    if any(w in text for w in ("good first issue", "help wanted", "help-wanted")): points += 1
    return points

found = {}
for query in QUERIES:
    try:
        for item in fetch(query):
            if item.get("pull_request"): continue
            url = item.get("html_url")
            if not url: continue
            labels = [x.get("name", "") for x in item.get("labels", [])]
            found[url] = {
                "title": item.get("title", ""),
                "url": url,
                "repository": item.get("repository_url", "").replace("https://api.github.com/repos/", ""),
                "created_at": item.get("created_at"),
                "updated_at": item.get("updated_at"),
                "comments": item.get("comments", 0),
                "labels": labels,
                "score": score(item),
                "status": "needs_manual_verification",
            }
    except Exception as exc:
        print(f"Warning: query failed ({query}): {exc}", file=sys.stderr)

items = sorted(found.values(), key=lambda x: (x["score"], x["updated_at"] or ""), reverse=True)
report = {
    "generated_at": datetime.now(timezone.utc).isoformat(),
    "source": "GitHub public issue search",
    "scope": "Read-only discovery; every reward, eligibility, deadline and payment condition requires manual verification.",
    "count": len(items),
    "opportunities": items[:100],
}
os.makedirs("public", exist_ok=True)
with open("public/opportunities.json", "w", encoding="utf-8") as f:
    json.dump(report, f, ensure_ascii=False, indent=2)
print(f"Saved {len(report['opportunities'])} candidate issues.")
