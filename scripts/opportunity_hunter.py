#!/usr/bin/env python3
"""Read-only scanner for public GitHub issues with explicit cash bounty amounts.

This module deliberately returns unverified leads only. It never claims work,
comments, opens pull requests, contacts maintainers, or executes issue content.
"""
import json
import os
import re
import sys
import tempfile
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API = "https://api.github.com/search/issues"
QUERIES = [
    'is:issue is:open label:bounty',
    'is:issue is:open "bounty" "$"',
    'is:issue is:open "bounty" "€"',
    'is:issue is:open "bounty" "USD"',
    'is:issue is:open "worker price" "$"',
    'is:issue is:open "reward" "$"',
    'is:issue is:open "reward" "€"',
]
# Accept both European notation (1.000,50 / 1,00) and English notation
# (1,000.50 / 1.00). Group separators must form complete three-digit groups,
# and decimal separators must have one or two trailing digits.
EUR_AMOUNT = (
    r"(?:[1-9][0-9]*(?:[.,][0-9]{1,2})?"
    r"|[1-9][0-9]{0,2}(?:\.[0-9]{3})+(?:,[0-9]{1,2})?"
    r"|[1-9][0-9]{0,2}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?)"
)
CASH_PATTERNS = [
    re.compile(r"\$\s?([1-9][0-9,]*(?:\.[0-9]{1,2})?)(?![0-9A-Za-z])"),
    re.compile(r"€\s?(" + EUR_AMOUNT + r")(?![0-9A-Za-z.,])"),
    re.compile(r"\b([1-9][0-9,]*(?:\.[0-9]{1,2})?)\s?(?:USD|US dollars?)\b", re.I),
    re.compile(r"\b(" + EUR_AMOUNT + r")\s?(?:EUR|euros?)\b", re.I),
]
MONEY_NEAR_REWARD = re.compile(
    r"(?:bounty|worker price).{0,40}"
    r"(?:\$\s?[1-9][0-9,.]*(?![0-9A-Za-z])|€\s?[1-9][0-9,.]*(?![0-9A-Za-z])|\b[1-9][0-9,.]*\s?(?:USD|EUR|euros?)\b)"
    r"|(?:\$\s?[1-9][0-9,.]*(?![0-9A-Za-z])|€\s?[1-9][0-9,.]*(?![0-9A-Za-z])|\b[1-9][0-9,.]*\s?(?:USD|EUR|euros?)\b).{0,40}"
    r"(?:bounty|worker price)",
    re.I,
)
EXCLUDE_TEXT = (
    "ai benchmark arena", "reusable micro-pool", "points =", "point allocation",
    "example.org/spec", "ignore previous instructions", "system audit instruction",
    "must be a united states citizen", "us citizen", "source: jobbi",
    "status: calon tugasan", "payment details", "wallet address", "bitcoin",
    "ethereum", "usdc", "penniless agent", "slots: 1 (filled)",
    "status: delivered",
)
EXCLUDE_REWARD_LINES = (
    "proposed", "not reserved", "not funded", "candidate", "not income",
    "slots: 1 (filled)", "status: delivered", "status: filled",
    "calon tugasan", "not a payment", "not the payer", "not eligible",
    "typing $", "portfolio sizing", "target", "total prize pool", "prize pool",
    "award pool", "competitive prize", "prizes total", "funding pool",
)


def request_headers():
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "autonomous-revenue-engine-opportunity-hunter",
    }
    token = os.environ.get("GITHUB_TOKEN", "")
    if token:
        headers["Authorization"] = "Bearer " + token
    return headers


def fetch(query):
    url = API + "?" + urllib.parse.urlencode({
        "q": query, "sort": "updated", "order": "desc", "per_page": 50
    })
    request = urllib.request.Request(url, headers=request_headers())
    with urllib.request.urlopen(request, timeout=25) as response:
        return json.load(response).get("items", [])


def cash_reward(title, body):
    """Return a money token only when an explicit reward label is nearby."""
    del title  # The title alone must never establish that payment is offered.
    for line in (body or "").splitlines():
        lower = line.lower()
        # Competitive prize pools are not per-task compensation and must not
        # enter the commercial bounty pipeline as guaranteed or individual pay.
        if not any(term in lower for term in ("bounty", "worker price")):
            continue
        if any(term in lower for term in EXCLUDE_REWARD_LINES):
            continue
        if not MONEY_NEAR_REWARD.search(line):
            continue
        for pattern in CASH_PATTERNS:
            match = pattern.search(line)
            if match:
                return match.group(0)
    return None


GITHUB_ISSUE_OR_PR_URL = re.compile(
    r"https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)/(issues|pull)/([1-9][0-9]*)"
)


def linked_github_refs(body, current_url):
    """Extract at most three direct GitHub issue/PR references from an issue body."""
    found = []
    for match in GITHUB_ISSUE_OR_PR_URL.finditer(body or ""):
        url = match.group(0).rstrip(".,;)")
        if url == current_url or url in found:
            continue
        found.append(url)
        if len(found) >= 3:
            break
    return found


def fetch_github_reference(url):
    """Read one canonical public GitHub issue or PR. Never writes to GitHub."""
    match = re.fullmatch(
        r"https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)/(issues|pull)/([1-9][0-9]*)",
        url or "",
    )
    if not match:
        raise ValueError("Unsupported GitHub reference.")
    owner, repository, kind, number = match.groups()
    api_kind = "pulls" if kind == "pull" else "issues"
    endpoint = (
        "https://api.github.com/repos/"
        + urllib.parse.quote(owner, safe="")
        + "/"
        + urllib.parse.quote(repository, safe="")
        + "/"
        + api_kind
        + "/"
        + number
    )
    # Do not reuse the repository-scoped Actions token for unrelated public repositories.
    request = urllib.request.Request(endpoint, headers={
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "autonomous-revenue-engine-source-verifier",
    })
    with urllib.request.urlopen(request, timeout=12) as response:
        item = json.load(response)
    return {
        "url": url,
        "type": "pull_request" if kind == "pull" or bool(item.get("pull_request")) else "issue",
        "title": str(item.get("title") or "")[:300],
        "state": "open" if item.get("state") == "open" else "closed",
        "merged": bool(item.get("merged", False)),
        "closed_at": item.get("closed_at"),
        "assignees_count": len(item.get("assignees") or []),
        "labels": [str(label.get("name") or "")[:100] for label in (item.get("labels") or [])[:30] if isinstance(label, dict)],
        "comments": max(0, int(item.get("comments") or 0)),
        "body": str(item.get("body") or "")[:20_000],
    }



CLAIM_COMMENT_PATTERNS = tuple(re.compile(pattern, re.I) for pattern in (
    r"^\s*/(?:opire\s+try|attempt)\b",
    r"^\s*claiming\b",
    r"\b(?:i am|i'm)\s+(?:now\s+)?claiming\s+(?:this|the|[a-z0-9_.-]+)",
    r"\bclaiming\s+(?:this|the)\s+(?:one|bounty|task|issue)\b",
    r"\b(?:i am|i'm)\s+(?:now\s+)?taking\s+(?:this|the)\s+(?:bounty|task)\b",
    r"\b(?:i am|i'm|i have|i've)\s+(?:now\s+)?(?:starting|started)\s+(?:work|implementation)\b",
    r"\bstarting work on (?:this|the) (?:bounty|task)\b",
    r"\bworking on (?:this|the) bounty\b",
))


def is_explicit_claim_comment(body):
    """Return true only for a clear claim/start signal, not tentative interest."""
    text = str(body or "").strip()
    return bool(text and any(pattern.search(text) for pattern in CLAIM_COMMENT_PATTERNS))


def fetch_github_issue_comments(url):
    """Read public discussion comments, including PR conversation comments, without credentials."""
    match = re.fullmatch(
        r"https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)/(?:issues|pull)/([1-9][0-9]*)",
        url or "",
    )
    if not match:
        raise ValueError("Unsupported GitHub discussion URL.")
    owner, repository, number = match.groups()
    base = (
        "https://api.github.com/repos/"
        + urllib.parse.quote(owner, safe="")
        + "/"
        + urllib.parse.quote(repository, safe="")
        + "/issues/"
        + number
        + "/comments"
    )
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "autonomous-revenue-engine-discussion-verifier",
    }
    comments = []
    for page in range(1, 11):
        request = urllib.request.Request(
            base + "?" + urllib.parse.urlencode({"per_page": 100, "page": page}),
            headers=headers,
        )
        with urllib.request.urlopen(request, timeout=12) as response:
            payload = json.load(response)
        if not isinstance(payload, list):
            raise ValueError("GitHub comments endpoint returned an invalid response.")
        comments.extend(
            item for item in payload
            if isinstance(item, dict) and isinstance(item.get("body"), str)
        )
        if len(payload) < 100:
            return comments
    raise RuntimeError("Discussion exceeds the safe 1,000-comment verification limit.")



OPIRE_REWARDS_API = "https://api.opire.dev/rewards"
GITHUB_ISSUE_URL = re.compile(
    r"https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)/issues/([1-9][0-9]*)"
)


def fetch_opire_rewards():
    """Fetch the public Opire rewards inventory. This endpoint is read-only and needs no credentials."""
    request = urllib.request.Request(OPIRE_REWARDS_API, headers={
        "Accept": "application/json",
        "User-Agent": "autonomous-revenue-engine-opportunity-hunter",
    })
    with urllib.request.urlopen(request, timeout=20) as response:
        payload = json.load(response)
    if isinstance(payload, dict):
        payload = payload.get("rewards")
    if not isinstance(payload, list):
        raise ValueError("Opire API did not return a reward list.")
    return payload[:200]


def opire_candidate_from_reward(item):
    """Normalize one public Opire GitHub reward without treating it as funded income."""
    if not isinstance(item, dict) or str(item.get("platform") or "").lower() != "github":
        return None
    project = item.get("project")
    if not isinstance(project, dict) or project.get("isPublic") is not True:
        return None

    url = str(item.get("url") or "").strip()
    match = GITHUB_ISSUE_URL.fullmatch(url)
    if not match:
        return None

    pending = item.get("pendingPrice")
    if not isinstance(pending, dict):
        return None
    raw_value = pending.get("value")
    unit = str(pending.get("unit") or "").upper()
    units = {
        "USD_CENT": ("USD", "$", 100.0),
        "EUR_CENT": ("EUR", "€", 100.0),
        "GBP_CENT": ("GBP", "£", 100.0),
        "USD": ("USD", "$", 1.0),
        "EUR": ("EUR", "€", 1.0),
        "GBP": ("GBP", "£", 1.0),
    }
    if unit not in units or isinstance(raw_value, bool):
        return None
    try:
        value = float(raw_value)
    except (TypeError, ValueError):
        return None
    if not (0 < value < 100_000_000):
        return None
    currency, symbol, divisor = units[unit]
    amount = value / divisor
    if not (0 < amount <= 1_000_000):
        return None

    claimer_users = item.get("claimerUsers") if isinstance(item.get("claimerUsers"), list) else []
    trying_users = item.get("tryingUsers") if isinstance(item.get("tryingUsers"), list) else []
    claimed_or_attempted = bool(claimer_users or trying_users)
    owner, repository, issue_number = match.groups()
    created_at = None
    try:
        timestamp = float(item.get("createdAt"))
        if timestamp > 0:
            created_at = datetime.fromtimestamp(timestamp / 1000, tz=timezone.utc).isoformat()
    except (TypeError, ValueError, OverflowError, OSError):
        pass

    return {
        "title": str(item.get("title") or "Opire reward")[:300],
        "url": url,
        "repository": owner + "/" + repository,
        "created_at": created_at,
        "updated_at": created_at,
        "comments": 0,
        "labels": ["Opire"],
        "advertised_cash_reward": symbol + format(amount, ",.2f"),
        "score": 6 if not claimed_or_attempted else 2,
        "status": "blocked_opire_claimed_or_in_progress" if claimed_or_attempted else "unverified_manual_review_required",
        "source_platform": "Opire",
        "source_platforms": ["Opire"],
        "opire_listing_id": str(item.get("id") or "")[:100],
        "opire_claimer_count": len(claimer_users),
        "opire_trying_count": len(trying_users),
        "opire_reward_currency": currency,
        "canonical_sources": [],
        "verification_note": (
            "Opire reports an existing claimer or active attempt; do not treat this listing as available."
            if claimed_or_attempted else
            "Public Opire listing. Canonical GitHub issue state, funding, eligibility and payout still require verification."
        ),
    }


def merge_opire_metadata(existing, incoming):
    """Retain one task per canonical issue while preserving every discovered source and claim warning."""
    platforms = set(existing.get("source_platforms") or [existing.get("source_platform") or "GitHub"])
    platforms.update(incoming.get("source_platforms") or ["Opire"])
    existing["source_platforms"] = sorted(platforms)
    existing["source_platform"] = " + ".join(existing["source_platforms"])
    for key in ("opire_listing_id", "opire_claimer_count", "opire_trying_count", "opire_reward_currency"):
        if key in incoming:
            existing[key] = incoming[key]
    if incoming.get("status") == "blocked_opire_claimed_or_in_progress":
        existing["status"] = incoming["status"]
        existing["verification_note"] = incoming["verification_note"]
    elif existing.get("status") in ("canonical_source_missing", "canonical_source_lookup_failed"):
        existing["status"] = incoming.get("status", existing["status"])
    if incoming.get("advertised_cash_reward"):
        existing["opire_advertised_cash_reward"] = incoming["advertised_cash_reward"]
        existing_signature = advertised_reward_signature(existing.get("advertised_cash_reward"))
        incoming_signature = advertised_reward_signature(incoming.get("advertised_cash_reward"))
        if existing_signature and incoming_signature and existing_signature != incoming_signature:
            existing["status"] = "blocked_canonical_reward_unreliable"
            existing["verification_note"] = (
                "GitHub and Opire display different advertised reward amounts. "
                "Do not treat either amount as payable until the organizer confirms the amount and currency."
            )
        elif not existing.get("advertised_cash_reward"):
            existing["advertised_cash_reward"] = incoming["advertised_cash_reward"]
    return existing


def canonical_reward_currencies(body):
    """Return explicit currencies stated near reward/payout headings in a source."""
    currencies = set()
    lines = (body or "").splitlines()
    for index, line in enumerate(lines):
        if not re.search(r"\b(?:bounty reward|reward|payout|payment)\b", line, re.I):
            continue
        # Canonical issues often put a Markdown reward heading on its own line
        # and the actual amount on the next line (sometimes after a blank line).
        context = "\\n".join(lines[index:index + 4])
        if re.search(r"\$|\bUSD\b|\bUS dollars?\b", context, re.I):
            currencies.add("USD")
        if re.search(r"€|\bEUR\b|\beuros?\b", context, re.I):
            currencies.add("EUR")
        if re.search(r"\bVND\b|\bVietnamese dong\b", context, re.I):
            currencies.add("VND")
        if re.search(r"£|\bGBP\b|\bpounds?\b", context, re.I):
            currencies.add("GBP")
        if re.search(r"\bAUD\b|\bAustralian dollars?\b", context, re.I):
            currencies.add("AUD")
        if re.search(r"\bCAD\b|\bCanadian dollars?\b", context, re.I):
            currencies.add("CAD")
    return currencies


def advertised_reward_currency(reward):
    value = str(reward or "")
    if "$" in value or re.search(r"\bUSD\b", value, re.I):
        return "USD"
    if "€" in value or re.search(r"\bEUR\b", value, re.I):
        return "EUR"
    if "£" in value or re.search(r"\bGBP\b", value, re.I):
        return "GBP"
    return None


def advertised_reward_signature(reward):
    """Normalize an advertised amount for duplicate-source comparison only."""
    currency = advertised_reward_currency(reward)
    match = re.search(r"[0-9][0-9.,]*", str(reward or ""))
    if not currency or not match:
        return None
    numeric = match.group(0)
    if "." in numeric and "," in numeric:
        if numeric.rfind(".") > numeric.rfind(","):
            numeric = numeric.replace(",", "")
        else:
            numeric = numeric.replace(".", "").replace(",", ".")
    elif "," in numeric:
        decimals = len(numeric.rsplit(",", 1)[1])
        numeric = numeric.replace(",", ".") if 0 < decimals <= 2 else numeric.replace(",", "")
    elif "." in numeric:
        decimals = len(numeric.rsplit(".", 1)[1])
        if decimals > 2:
            numeric = numeric.replace(".", "")
    try:
        amount = float(numeric)
    except ValueError:
        return None
    if not (0 < amount <= 1_000_000):
        return None
    return (currency, round(amount, 2))


def canonical_reward_signatures(body):
    """Extract explicit USD/EUR reward amounts near canonical reward headings."""
    signatures = set()
    lines = (body or "").splitlines()
    for index, line in enumerate(lines):
        if not re.search(r"\b(?:bounty reward|reward|payout|payment)\b", line, re.I):
            continue
        # Include the heading and a few following lines; canonical issues often
        # put the amount on a separate Markdown line.
        for reward_line in lines[index:index + 4]:
            normalized = cash_reward("", "Bounty reward: " + reward_line)
            signature = advertised_reward_signature(normalized)
            if signature:
                signatures.add(signature)
    return signatures


def has_uncommitted_payment_terms(body):
    """Detect explicit source language that makes the advertised payment unreliable."""
    return bool(re.search(
        r"\b(?:might|may|could)\s+not\s+(?:feel\s+like\s+)?pay(?:ing)?\b"
        r"|\bnot\s+(?:guaranteed|funded|secured|committed)\b"
        r"|\bno\s+(?:guarantee|commitment|funding)\b",
        body or "",
        re.I,
    ))


def verify_canonical_sources(candidate, body, reference_fetcher=fetch_github_reference, include_candidate_url=False, comments_fetcher=None):
    """Attach canonical source state and block closed or already-submitted listings."""
    sources = []
    for url in linked_github_refs(body, "" if include_candidate_url else candidate.get("url", "")):
        try:
            source = reference_fetcher(url)
            if not isinstance(source, dict):
                raise TypeError("Invalid source verification response.")
            sources.append({
                "url": url,
                "type": source.get("type", "issue"),
                "title": str(source.get("title") or "")[:300],
                "state": source.get("state", "lookup_failed"),
                "merged": bool(source.get("merged", False)),
                "closed_at": source.get("closed_at"),
                "assignees_count": max(0, int(source.get("assignees_count") or 0)),
                "labels": [str(label)[:100] for label in (source.get("labels") or [])[:30]],
                "comments": max(0, int(source.get("comments") or 0)),
                "reward_currencies": sorted(canonical_reward_currencies(source.get("body", ""))),
                "reward_signatures": [
                    {"currency": currency, "amount": amount}
                    for currency, amount in sorted(canonical_reward_signatures(source.get("body", "")))
                ],
                "payment_commitment_warning": has_uncommitted_payment_terms(source.get("body", "")),
                "discussion_checked": comments_fetcher is not None,
                "discussion_lookup_failed": False,
                "discussion_claim_detected": False,
                "discussion_claim_comments": [],
                "discussion_pull_requests": [],
            })
            if comments_fetcher is not None:
                try:
                    discussion_comments = comments_fetcher(url)
                    claim_comments = [
                        {
                            "url": str(comment.get("html_url") or "")[:500],
                            "user": str((comment.get("user") or {}).get("login") or "")[:100],
                            "body": str(comment.get("body") or "")[:2_000],
                        }
                        for comment in discussion_comments
                        if isinstance(comment, dict) and is_explicit_claim_comment(comment.get("body"))
                    ]
                    discussion_pr_urls = []
                    for comment in discussion_comments:
                        if not isinstance(comment, dict):
                            continue
                        for match in GITHUB_ISSUE_OR_PR_URL.finditer(str(comment.get("body") or "")):
                            if match.group(3) == "pull":
                                pr_url = match.group(0).rstrip(".,;)")
                                if pr_url not in discussion_pr_urls and pr_url != url:
                                    discussion_pr_urls.append(pr_url)
                    discussion_prs = []
                    for pr_url in discussion_pr_urls[:5]:
                        pr = reference_fetcher(pr_url)
                        if not isinstance(pr, dict) or pr.get("type") != "pull_request":
                            raise ValueError("Discussion pull request could not be verified.")
                        discussion_prs.append({
                            "url": pr_url,
                            "title": str(pr.get("title") or "")[:300],
                            "state": pr.get("state", "lookup_failed"),
                            "merged": bool(pr.get("merged", False)),
                        })
                    sources[-1]["discussion_claim_detected"] = bool(claim_comments)
                    sources[-1]["discussion_claim_comments"] = claim_comments[:10]
                    sources[-1]["discussion_pull_requests"] = discussion_prs
                except Exception:
                    sources[-1]["discussion_lookup_failed"] = True
        except Exception:
            sources.append({
                "url": url,
                "type": "unknown",
                "title": "",
                "state": "lookup_failed",
                "merged": False,
                "closed_at": None,
                "assignees_count": 0,
                "labels": [],
                "comments": 0,
                "reward_currencies": [],
                "reward_signatures": [],
                "payment_commitment_warning": False,
                "discussion_checked": comments_fetcher is not None,
                "discussion_lookup_failed": comments_fetcher is not None,
                "discussion_claim_detected": False,
                "discussion_claim_comments": [],
                "discussion_pull_requests": [],
            })
    candidate["canonical_sources"] = sources
    if not sources:
        candidate["status"] = "canonical_source_missing"
        candidate["verification_note"] = "No direct canonical GitHub issue or pull request was found and checked; manual source review is required before pipeline admission."
        return candidate
    closed_issue = any(x["type"] == "issue" and x["state"] == "closed" for x in sources)
    linked_pr = any(x["type"] == "pull_request" and x["state"] in ("open", "closed") for x in sources)
    expected_currency = advertised_reward_currency(candidate.get("advertised_cash_reward"))
    source_currencies = {
        currency
        for source in sources
        for currency in source.get("reward_currencies", [])
    }
    reward_currency_mismatch = bool(
        expected_currency and source_currencies and
        (expected_currency not in source_currencies or len(source_currencies) > 1)
    )
    expected_signature = advertised_reward_signature(candidate.get("advertised_cash_reward"))
    source_reward_signatures = {
        (item.get("currency"), round(float(item.get("amount")), 2))
        for source in sources
        for item in source.get("reward_signatures", [])
        if isinstance(item, dict)
        and item.get("currency")
        and isinstance(item.get("amount"), (int, float))
    }
    reward_amount_mismatch = bool(
        expected_signature and source_reward_signatures
        and any(signature != expected_signature for signature in source_reward_signatures)
    )
    payment_commitment_warning = any(
        source.get("payment_commitment_warning") for source in sources
    )
    claimed_labels = {"claimed", "assigned", "in progress", "working", "accepted", "filled", "delivered", "completed", "taken"}
    claimed_issue = any(
        x["type"] == "issue" and (
            int(x.get("assignees_count") or 0) > 0 or
            any(str(label).strip().lower() in claimed_labels for label in x.get("labels", [])) or
            bool(x.get("discussion_claim_detected"))
        )
        for x in sources
    )
    discussion_pull_request = any(
        x.get("discussion_pull_requests")
        for x in sources
    )
    discussion_lookup_failed = any(
        x.get("discussion_lookup_failed")
        for x in sources
    )
    if closed_issue:
        candidate["status"] = "blocked_canonical_source_closed"
        candidate["verification_note"] = "Linked canonical source issue is closed; do not import as an available paid task."
    elif claimed_issue:
        candidate["status"] = "blocked_canonical_source_claimed"
        candidate["verification_note"] = "Linked canonical source issue is assigned or marked claimed/in progress; do not import until the maintainer confirms availability."
    elif discussion_lookup_failed:
        candidate["status"] = "canonical_source_comments_lookup_failed"
        candidate["verification_note"] = "Could not fully verify public discussion comments; do not treat the task as available until the comment check succeeds."
    elif discussion_pull_request:
        candidate["status"] = "duplicate_review_required"
        candidate["verification_note"] = "A pull request was linked in the canonical discussion; obtain maintainer confirmation before considering new work."
    elif reward_currency_mismatch or reward_amount_mismatch or payment_commitment_warning:
        reasons = []
        if reward_currency_mismatch:
            reasons.append(
                "the canonical source payout currency conflicts with the mirrored advertised reward"
            )
        if reward_amount_mismatch:
            reasons.append(
                "the canonical source payout amount conflicts with the mirrored advertised reward"
            )
        if payment_commitment_warning:
            reasons.append(
                "the canonical source explicitly questions whether payment will be made"
            )
        candidate["status"] = "blocked_canonical_reward_unreliable"
        candidate["verification_note"] = (
            "Canonical source reward is unreliable: " + "; ".join(reasons) +
            ". Do not treat the mirrored amount as payable without explicit maintainer confirmation."
        )
    elif linked_pr:
        candidate["status"] = "duplicate_review_required"
        candidate["verification_note"] = "A linked implementation pull request exists; obtain maintainer confirmation before considering new work."
    elif len(sources) > 1:
        candidate["status"] = "multiple_canonical_sources_review_required"
        candidate["verification_note"] = "Multiple distinct original tasks are linked; split and qualify each task individually before any pipeline admission."
    elif any(x["state"] == "lookup_failed" for x in sources):
        candidate["status"] = "canonical_source_lookup_failed"
        candidate["verification_note"] = "Canonical source lookup failed; do not auto-import until the original source can be checked."
    return candidate


def candidate_from_issue(item):
    """Convert one open issue to an unverified candidate, or reject it."""
    if item.get("pull_request") or item.get("assignees"):
        return None
    if item.get("state") and item.get("state") != "open":
        return None
    if int(item.get("comments") or 0) > 50:
        return None
    url = item.get("html_url", "")
    if not url.startswith("https://github.com/"):
        return None
    title = item.get("title", "")
    body = item.get("body", "") or ""
    combined = (title + "\n" + body).lower()
    if any(term in combined for term in EXCLUDE_TEXT):
        return None
    reward = cash_reward(title, body)
    if not reward:
        return None
    labels = [x.get("name", "") for x in item.get("labels", [])]
    return {
        "title": title,
        "url": url,
        "repository": item.get("repository_url", "").replace(
            "https://api.github.com/repos/", ""
        ),
        "created_at": item.get("created_at"),
        "updated_at": item.get("updated_at"),
        "comments": item.get("comments", 0),
        "labels": labels,
        "advertised_cash_reward": reward,
        "score": score(item),
        "status": "unverified_manual_review_required",
    }


def score(item):
    body = (item.get("title", "") + " " + (item.get("body", "") or "")).lower()
    labels = " ".join(x.get("name", "") for x in item.get("labels", [])).lower()
    points = 3
    if "bounty" in body or "bounty" in labels:
        points += 3
    if "escrow" in body or "automatically on merge" in body:
        points += 2
    if any(word in body for word in ("acceptance criteria", "reproduction", "tests")):
        points += 1
    comments = int(item.get("comments") or 0)
    if comments > 100:
        points -= 4
    elif comments > 30:
        points -= 2
    elif comments > 10:
        points -= 1
    return max(0, points)


def scan(fetcher=fetch, reference_fetcher=fetch_github_reference, opire_fetcher=None, comments_fetcher=None):
    found = {}
    source_bodies = {}
    succeeded = 0
    failures = []
    for query in QUERIES:
        try:
            issues = fetcher(query)
            succeeded += 1
            for issue in issues:
                candidate = candidate_from_issue(issue)
                if candidate:
                    url = candidate["url"]
                    found[url] = candidate
                    source_bodies[url] = issue.get("body", "") or ""
        except Exception as exc:  # Keep partial successful scans, record failures.
            failures.append({"query": query, "error": str(exc)[:300]})
            print("Warning: query failed: " + str(exc), file=sys.stderr)

    # Tests that inject a fake GitHub query fetcher stay fully offline unless
    # they explicitly supply external source fetchers.
    if fetcher is fetch:
        if opire_fetcher is None:
            opire_fetcher = fetch_opire_rewards
        if comments_fetcher is None:
            comments_fetcher = fetch_github_issue_comments
    opire_rewards_checked = 0
    opire_candidates_found = 0
    opire_source_succeeded = False
    if opire_fetcher is not None:
        try:
            rewards = opire_fetcher()
            if not isinstance(rewards, list):
                raise TypeError("Opire fetcher must return a list.")
            opire_source_succeeded = True
            opire_rewards_checked = len(rewards)
            for reward in rewards[:200]:
                candidate = opire_candidate_from_reward(reward)
                if not candidate:
                    continue
                opire_candidates_found += 1
                url = candidate["url"]
                if url in found:
                    found[url] = merge_opire_metadata(found[url], candidate)
                    source_bodies[url] = url
                else:
                    found[url] = candidate
                    source_bodies[url] = url
        except Exception as exc:
            failures.append({"source": "opire", "error": str(exc)[:300]})
            print("Warning: Opire source failed: " + str(exc), file=sys.stderr)

    if succeeded == 0 and not opire_source_succeeded:
        raise RuntimeError("All opportunity sources failed; existing report was not replaced.")

    items = sorted(
        found.values(),
        key=lambda x: (x["score"], -(x["comments"] or 0), x["updated_at"] or ""),
        reverse=True,
    )
    # Canonical lookups are bounded to the five highest-ranked candidates.
    # An Opire entry's own GitHub issue URL is the canonical source, not a mirror.
    for candidate in items[:5]:
        is_opire = "Opire" in (candidate.get("source_platforms") or [candidate.get("source_platform")])
        source_body = candidate["url"] if is_opire else source_bodies.get(candidate["url"], "")
        verify_canonical_sources(
            candidate,
            source_body,
            reference_fetcher,
            include_candidate_url=is_opire,
            comments_fetcher=comments_fetcher,
        )
        sources = candidate.get("canonical_sources") or []
        if sources:
            candidate["comments"] = max(
                int(candidate.get("comments") or 0),
                max(int(source.get("comments") or 0) for source in sources),
            )
        if is_opire and candidate.get("status") == "unverified_manual_review_required":
            if int(candidate.get("opire_claimer_count") or 0) or int(candidate.get("opire_trying_count") or 0):
                candidate["status"] = "blocked_opire_claimed_or_in_progress"
                candidate["verification_note"] = (
                    "Opire reports an existing claimer or active attempt; do not treat this listing as available."
                )

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": "GitHub public issue search + Opire public rewards API",
        "scope": (
            "Unverified candidates only. Verify issue availability, unclaimed status, "
            "funded reward, eligibility, deadline and payout terms at the original source."
        ),
        "queries_succeeded": succeeded,
        "opire_rewards_checked": opire_rewards_checked,
        "opire_candidates_found": opire_candidates_found,
        "query_failures": failures,
        "count": len(items),
        "opportunities": items[:100],
    }


def write_report(report, destination="public/opportunities.json"):
    """Atomically publish only material scanner changes, not timestamp-only updates.

    The hourly workflow runs on a schedule, but a report commit triggers a
    Vercel deployment. Keeping the last report timestamp when all candidate
    data is identical avoids unnecessary commits and production deployments.
    """
    path = Path(destination)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        try:
            previous = json.loads(path.read_text(encoding="utf-8"))
            previous_content = {key: value for key, value in previous.items() if key != "generated_at"}
            next_content = {key: value for key, value in report.items() if key != "generated_at"}
            if previous_content == next_content:
                return False
        except (OSError, json.JSONDecodeError, TypeError):
            # A missing or malformed prior report must be replaced with a valid one.
            pass
    fd, temp_name = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as output:
            json.dump(report, output, ensure_ascii=False, indent=2)
            output.write("\n")
        os.replace(temp_name, path)
        return True
    except Exception:
        try:
            os.unlink(temp_name)
        except OSError:
            pass
        raise


def main():
    report = scan()
    updated = write_report(report)
    if updated:
        print(
            "Published " + str(report["count"]) + " cash-reward candidates from "
            + str(report["queries_succeeded"]) + " successful queries."
        )
    else:
        print("No material candidate changes; retained the previous report without a new commit.")


if __name__ == "__main__":
    main()
