import json
import sys
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from opportunity_hunter import candidate_from_issue, cash_reward, fetch_github_reference, is_explicit_claim_comment, linked_github_refs, merge_opire_metadata, opire_candidate_from_reward, scan, verify_canonical_sources, write_report


def issue(body, title="[bounty] Example issue", **overrides):
    data = {
        "title": title,
        "body": body,
        "html_url": "https://github.com/example/project/issues/1",
        "repository_url": "https://api.github.com/repos/example/project",
        "state": "open",
        "assignees": [],
        "comments": 1,
        "labels": [{"name": "bounty"}],
        "created_at": "2026-12-01T10:00:00Z",
        "updated_at": "2026-12-02T10:00:00Z",
    }
    data.update(overrides)
    return data




def opire_reward(**overrides):
    data = {
        "id": "01TESTOPIRE0000000000000000",
        "title": "Fix a reproducible TypeScript bug",
        "url": "https://github.com/example/project/issues/42",
        "platform": "GitHub",
        "claimerUsers": [],
        "tryingUsers": [],
        "createdAt": 1796450900000,
        "pendingPrice": {"value": 12500, "unit": "USD_CENT"},
        "project": {"name": "project", "isPublic": True},
    }
    data.update(overrides)
    return data


class ScannerTests(unittest.TestCase):
    def test_issue_endpoint_detects_pull_request_payload(self):
        payload = {
            "title": "Windows support research",
            "state": "open",
            "assignees": [],
            "labels": [],
            "comments": 120,
            "body": "Research implementation.",
            "pull_request": {
                "url": "https://api.github.com/repos/example/project/pulls/3",
                "html_url": "https://github.com/example/project/pull/3",
            },
        }
        response = BytesIO(json.dumps(payload).encode("utf-8"))
        with patch("opportunity_hunter.urllib.request.urlopen") as urlopen:
            urlopen.return_value.__enter__.return_value = response
            source = fetch_github_reference("https://github.com/example/project/issues/3")
        self.assertEqual(source["type"], "pull_request")
        candidate = {
            "url": "https://github.com/example/project/issues/3",
            "advertised_cash_reward": "$42",
        }
        verified = verify_canonical_sources(
            candidate,
            candidate["url"],
            reference_fetcher=lambda url: source,
            include_candidate_url=True,
        )
        self.assertEqual(verified["status"], "duplicate_review_required")

    def test_opire_reward_is_normalized_from_cents_and_limited_to_public_github_issues(self):
        candidate = opire_candidate_from_reward(opire_reward())
        self.assertIsNotNone(candidate)
        self.assertEqual(candidate["advertised_cash_reward"], "$125.00")
        self.assertEqual(candidate["source_platform"], "Opire")
        self.assertEqual(candidate["repository"], "example/project")
        self.assertEqual(candidate["status"], "unverified_manual_review_required")
        self.assertEqual(candidate["opire_claimer_count"], 0)

    def test_duplicate_github_and_opire_rewards_compare_numeric_amounts(self):
        same = merge_opire_metadata(
            {"advertised_cash_reward": "$125.00", "status": "unverified_manual_review_required"},
            opire_candidate_from_reward(opire_reward()),
        )
        self.assertEqual(same["status"], "unverified_manual_review_required")
        self.assertEqual(same["advertised_cash_reward"], "$125.00")
        self.assertEqual(same["opire_advertised_cash_reward"], "$125.00")

    def test_duplicate_github_and_opire_rewards_with_different_amounts_are_blocked(self):
        incoming = opire_candidate_from_reward(opire_reward(
            pendingPrice={"value": 15000, "unit": "USD_CENT"}
        ))
        merged = merge_opire_metadata(
            {"advertised_cash_reward": "$125.00", "status": "unverified_manual_review_required"},
            incoming,
        )
        self.assertEqual(merged["status"], "blocked_canonical_reward_unreliable")
        self.assertIn("different advertised reward amounts", merged["verification_note"])

    def test_opire_claimers_and_attempts_block_the_listing(self):
        claimed = opire_candidate_from_reward(opire_reward(claimerUsers=[{"username": "worker"}]))
        attempted = opire_candidate_from_reward(opire_reward(tryingUsers=[{"username": "worker"}]))
        self.assertEqual(claimed["status"], "blocked_opire_claimed_or_in_progress")
        self.assertEqual(attempted["status"], "blocked_opire_claimed_or_in_progress")

    def test_opire_rejects_private_projects_non_github_platforms_and_unknown_price_units(self):
        self.assertIsNone(opire_candidate_from_reward(opire_reward(project={"isPublic": False})))
        self.assertIsNone(opire_candidate_from_reward(opire_reward(platform="Other")))
        self.assertIsNone(opire_candidate_from_reward(opire_reward(pendingPrice={"value": 12500, "unit": "BTC"})))
        self.assertIsNone(opire_candidate_from_reward(opire_reward(url="https://evil.example/issue/42")))

    def test_scan_import_candidates_from_opire_only_after_canonical_issue_check(self):
        report = scan(
            fetcher=lambda query: [],
            reference_fetcher=lambda url: {
                "url": url,
                "type": "issue",
                "title": "Fix a reproducible TypeScript bug",
                "state": "open",
                "merged": False,
                "closed_at": None,
                "assignees_count": 0,
                "labels": [],
                "comments": 4,
                "body": "Bounty reward: $125 USD after accepted work.",
            },
            opire_fetcher=lambda: [opire_reward()],
        )
        self.assertEqual(report["count"], 1)
        candidate = report["opportunities"][0]
        self.assertEqual(candidate["source_platform"], "Opire")
        self.assertEqual(candidate["status"], "unverified_manual_review_required")
        self.assertEqual(candidate["canonical_sources"][0]["state"], "open")
        self.assertEqual(candidate["comments"], 4)
        self.assertEqual(candidate["advertised_cash_reward"], "$125.00")


    def test_explicit_cash_bounty_is_detected(self):
        self.assertEqual(cash_reward("", "Recurring bug bounty: $10"), "$10")

    def test_worker_price_is_detected(self):
        self.assertEqual(cash_reward("", "Worker price: $25"), "$25")

    def test_euro_amounts_accept_european_and_english_formats(self):
        valid_amounts = [
            ("€1,00", "€1,00"),
            ("1,00 EUR", "1,00 EUR"),
            ("€1.000,50", "€1.000,50"),
            ("1.000,50 EUR", "1.000,50 EUR"),
            ("€1,000.50", "€1,000.50"),
            ("1,000.50 EUR", "1,000.50 EUR"),
            ("€1234,56", "€1234,56"),
            ("€1234.56", "€1234.56"),
        ]
        for amount, expected in valid_amounts:
            with self.subTest(amount=amount):
                self.assertEqual(cash_reward("", "Bounty reward: " + amount), expected)

    def test_malformed_euro_amount_grouping_is_rejected(self):
        invalid_amounts = [
            "€1,00,00",
            "1.000,000 EUR",
            "€1..000",
            "€1,00.50",
        ]
        for amount in invalid_amounts:
            with self.subTest(amount=amount):
                self.assertIsNone(cash_reward("", "Bounty reward: " + amount))

    def test_competition_prize_pool_is_not_a_task_bounty(self):
        body = "DOE GEMS: $300k total prize pool, competitive not guaranteed"
        self.assertIsNone(cash_reward("", body))
        self.assertIsNone(candidate_from_issue(issue(body, title="Innovation Prize Radar")))

    def test_total_prize_pool_is_excluded_even_when_reward_word_is_nearby(self):
        body = "Reward context: $300k total prize pool distributed competitively"
        self.assertIsNone(cash_reward("", body))

    def test_competition_prize_is_not_a_fixed_cash_bounty(self):
        self.assertIsNone(cash_reward("", "Prize: $150"))
        self.assertIsNone(cash_reward("", "Reward: $150"))

    def test_compact_thousand_suffix_is_not_truncated_to_a_smaller_bounty(self):
        self.assertIsNone(cash_reward("", "Bug bounty: $300k"))

    def test_title_only_amount_is_not_a_reward(self):
        self.assertIsNone(cash_reward("[bounty] $500 issue", "A bug report without reward terms."))

    def test_unrelated_amount_near_program_link_is_not_a_reward(self):
        body = "The $500 portfolio sizing field behaves incorrectly; please consider this bug bounty."
        self.assertIsNone(cash_reward("", body))

    def test_candidate_remains_unverified(self):
        candidate = candidate_from_issue(issue("Bounty reward: $15"))
        self.assertIsNotNone(candidate)
        self.assertEqual(candidate["status"], "unverified_manual_review_required")
        self.assertEqual(candidate["advertised_cash_reward"], "$15")

    def test_linked_source_extractor_accepts_only_direct_github_issue_and_pr_urls(self):
        body = (
            "Source: https://github.com/original/project/issues/42 "
            "PR: https://github.com/original/project/pull/99 "
            "External: https://evil.example/issue/7"
        )
        self.assertEqual(
            linked_github_refs(body, "https://github.com/mirror/board/issues/4"),
            [
                "https://github.com/original/project/issues/42",
                "https://github.com/original/project/pull/99",
            ],
        )

    def test_canonical_reward_currency_mismatch_blocks_mirror_amount(self):
        mirror_body = (
            "Bounty reward: $420\\n"
            "Original source: https://github.com/original/project/issues/42"
        )
        candidate = candidate_from_issue(issue(mirror_body))
        verified = verify_canonical_sources(
            candidate,
            mirror_body,
            reference_fetcher=lambda url: {
                "url": url,
                "type": "issue",
                "title": "Original bounty",
                "state": "open",
                "body": "### Bounty Reward:\\n\\n420 Vietnamese Dong will be paid out.",
                "merged": False,
                "closed_at": None,
            },
        )
        self.assertEqual(verified["status"], "blocked_canonical_reward_unreliable")
        self.assertEqual(verified["canonical_sources"][0]["reward_currencies"], ["VND"])
        self.assertIn("currency conflicts", verified["verification_note"])

    def test_canonical_reward_amount_mismatch_blocks_mirror_amount(self):
        mirror_body = (
            "Bounty reward: $150\\n"
            "Original source: https://github.com/original/project/issues/42"
        )
        candidate = candidate_from_issue(issue(mirror_body))
        verified = verify_canonical_sources(
            candidate,
            mirror_body,
            reference_fetcher=lambda url: {
                "url": url,
                "type": "issue",
                "title": "Original bounty",
                "state": "open",
                "body": "### Bounty Reward:\\n\\n$200 USD will be paid after accepted work.",
                "merged": False,
                "closed_at": None,
            },
        )
        self.assertEqual(verified["status"], "blocked_canonical_reward_unreliable")
        self.assertIn("payout amount conflicts", verified["verification_note"])
        self.assertEqual(
            verified["canonical_sources"][0]["reward_signatures"],
            [{"currency": "USD", "amount": 200.0}],
        )

    def test_canonical_reward_amount_match_still_requires_manual_review(self):
        mirror_body = (
            "Bounty reward: $150\\n"
            "Original source: https://github.com/original/project/issues/42"
        )
        candidate = candidate_from_issue(issue(mirror_body))
        verified = verify_canonical_sources(
            candidate,
            mirror_body,
            reference_fetcher=lambda url: {
                "url": url,
                "type": "issue",
                "title": "Original bounty",
                "state": "open",
                "body": "### Bounty Reward:\\n\\n$150 USD will be paid after accepted work.",
                "merged": False,
                "closed_at": None,
            },
        )
        self.assertEqual(verified["status"], "unverified_manual_review_required")

    def test_canonical_source_payment_disclaimer_blocks_mirror_amount(self):
        mirror_body = (
            "Bounty reward: $420\\n"
            "Original source: https://github.com/original/project/issues/42"
        )
        candidate = candidate_from_issue(issue(mirror_body))
        verified = verify_canonical_sources(
            candidate,
            mirror_body,
            reference_fetcher=lambda url: {
                "url": url,
                "type": "issue",
                "title": "Original bounty",
                "state": "open",
                "body": "Bounty Reward: $420 USD\\nI might not feel like paying you at all.",
                "merged": False,
                "closed_at": None,
            },
        )
        self.assertEqual(verified["status"], "blocked_canonical_reward_unreliable")
        self.assertTrue(verified["canonical_sources"][0]["payment_commitment_warning"])
        self.assertIn("questions whether payment", verified["verification_note"])

    def test_consistent_canonical_reward_still_requires_manual_review(self):
        mirror_body = (
            "Bounty reward: $420\\n"
            "Original source: https://github.com/original/project/issues/42"
        )
        candidate = candidate_from_issue(issue(mirror_body))
        verified = verify_canonical_sources(
            candidate,
            mirror_body,
            reference_fetcher=lambda url: {
                "url": url,
                "type": "issue",
                "title": "Original bounty",
                "state": "open",
                "body": "Bounty Reward: $420 USD after accepted merge.",
                "merged": False,
                "closed_at": None,
            },
        )
        self.assertEqual(verified["status"], "unverified_manual_review_required")
        
    def test_explicit_discussion_claim_blocks_open_canonical_issue(self):
        body = "Original source: https://github.com/original/project/issues/42"
        candidate = candidate_from_issue(issue("Bounty reward: $150"))
        verified = verify_canonical_sources(
            candidate,
            body,
            reference_fetcher=lambda url: {
                "url": url, "type": "issue", "title": "Original bounty",
                "state": "open", "merged": False, "closed_at": None,
                "assignees_count": 0, "labels": [], "comments": 1,
            },
            comments_fetcher=lambda url: [
                {"body": "I am claiming this bounty.", "html_url": url + "#comment", "user": {"login": "contributor"}}
            ],
        )
        self.assertEqual(verified["status"], "blocked_canonical_source_claimed")
        self.assertTrue(verified["canonical_sources"][0]["discussion_claim_detected"])

    def test_tentative_interest_is_not_a_discussion_claim(self):
        self.assertFalse(is_explicit_claim_comment("I would like to apply if this is approved."))
        self.assertFalse(is_explicit_claim_comment("Could you confirm whether this is still available?"))
        self.assertTrue(is_explicit_claim_comment("/opire try"))
        self.assertTrue(is_explicit_claim_comment("I'm claiming this task."))
        self.assertTrue(is_explicit_claim_comment("Hi — claiming this one per BOUNTIES.md."))
        self.assertTrue(is_explicit_claim_comment("I am starting work on the bounty now."))

    def test_pull_request_linked_in_discussion_requires_duplicate_review(self):
        body = "Original source: https://github.com/original/project/issues/42"
        candidate = candidate_from_issue(issue("Bounty reward: $150"))
        def reference_fetcher(url):
            if url.endswith("/issues/42"):
                return {
                    "url": url, "type": "issue", "title": "Original bounty",
                    "state": "open", "merged": False, "closed_at": None,
                    "assignees_count": 0, "labels": [], "comments": 1,
                }
            return {
                "url": url, "type": "pull_request", "title": "Implementation",
                "state": "open", "merged": False, "closed_at": None,
            }
        verified = verify_canonical_sources(
            candidate,
            body,
            reference_fetcher=reference_fetcher,
            comments_fetcher=lambda url: [
                {"body": "Implementation submitted: https://github.com/original/project/pull/99"}
            ],
        )
        self.assertEqual(verified["status"], "duplicate_review_required")
        self.assertEqual(
            verified["canonical_sources"][0]["discussion_pull_requests"][0]["url"],
            "https://github.com/original/project/pull/99",
        )

    def test_comment_lookup_failure_blocks_opportunity(self):
        body = "Original source: https://github.com/original/project/issues/42"
        candidate = candidate_from_issue(issue("Bounty reward: $150"))
        verified = verify_canonical_sources(
            candidate,
            body,
            reference_fetcher=lambda url: {
                "url": url, "type": "issue", "title": "Original bounty",
                "state": "open", "merged": False, "closed_at": None,
                "assignees_count": 0, "labels": [], "comments": 0,
            },
            comments_fetcher=lambda url: (_ for _ in ()).throw(RuntimeError("rate limited")),
        )
        self.assertEqual(verified["status"], "canonical_source_comments_lookup_failed")

    def test_closed_canonical_source_blocks_open_mirror_listing(self):
        body = "Original source: https://github.com/original/project/issues/42"
        candidate = candidate_from_issue(issue("Bounty reward: $150"))
        verified = verify_canonical_sources(
            candidate,
            body,
            reference_fetcher=lambda url: {
                "url": url,
                "type": "issue",
                "title": "Original bounty",
                "state": "closed",
                "merged": False,
                "closed_at": "2026-11-17T23:40:12Z",
            },
        )
        self.assertEqual(verified["status"], "blocked_canonical_source_closed")
        self.assertEqual(verified["canonical_sources"][0]["url"], "https://github.com/original/project/issues/42")

    def test_missing_canonical_source_blocks_automatic_import(self):
        candidate = candidate_from_issue(issue("Bounty reward: $150"))
        verified = verify_canonical_sources(candidate, "No direct GitHub source link here.")
        self.assertEqual(verified["status"], "canonical_source_missing")
        self.assertIn("manual source review", verified["verification_note"])

    def test_unavailable_canonical_source_blocks_automatic_import(self):
        body = "Original: https://github.com/original/project/issues/42"
        candidate = candidate_from_issue(issue("Bounty reward: $150"))
        verified = verify_canonical_sources(
            candidate,
            body,
            reference_fetcher=lambda url: (_ for _ in ()).throw(RuntimeError("rate limited")),
        )
        self.assertEqual(verified["status"], "canonical_source_lookup_failed")
        self.assertIn("do not auto-import", verified["verification_note"])

    def test_multiple_canonical_tasks_require_manual_split(self):
        body = (
            "Task A: https://github.com/original/a/issues/1 "
            "Task B: https://github.com/original/b/issues/2"
        )
        candidate = candidate_from_issue(issue("Bounty reward: $200"))
        verified = verify_canonical_sources(
            candidate,
            body,
            reference_fetcher=lambda url: {
                "url": url, "type": "issue", "state": "open",
                "title": "Open task", "merged": False, "closed_at": None,
            },
        )
        self.assertEqual(verified["status"], "multiple_canonical_sources_review_required")
        self.assertIn("split and qualify", verified["verification_note"])

    def test_assigned_canonical_issue_blocks_open_mirror_bounty(self):
        body = "Original source: https://github.com/original/project/issues/42"
        candidate = candidate_from_issue(issue("Bounty reward: $150"))
        verified = verify_canonical_sources(
            candidate,
            body,
            reference_fetcher=lambda url: {
                "url": url, "type": "issue", "title": "Original bounty",
                "state": "open", "merged": False, "closed_at": None,
                "assignees_count": 1, "labels": [], "comments": 2,
            },
        )
        self.assertEqual(verified["status"], "blocked_canonical_source_claimed")
        self.assertIn("assigned or marked claimed", verified["verification_note"])

    def test_claimed_label_on_canonical_issue_blocks_import(self):
        body = "Original source: https://github.com/original/project/issues/42"
        candidate = candidate_from_issue(issue("Bounty reward: $150"))
        verified = verify_canonical_sources(
            candidate,
            body,
            reference_fetcher=lambda url: {
                "url": url, "type": "issue", "title": "Original bounty",
                "state": "open", "merged": False, "closed_at": None,
                "assignees_count": 0, "labels": ["claimed"], "comments": 2,
            },
        )
        self.assertEqual(verified["status"], "blocked_canonical_source_claimed")

    def test_existing_linked_pull_request_requires_duplicate_review(self):
        body = "Implementation: https://github.com/original/project/pull/99"
        candidate = candidate_from_issue(issue("Bounty reward: $150"))
        verified = verify_canonical_sources(
            candidate,
            body,
            reference_fetcher=lambda url: {
                "url": url,
                "type": "pull_request",
                "title": "Front adapter implementation",
                "state": "closed",
                "merged": False,
                "closed_at": "2026-12-01T06:03:49Z",
            },
        )
        self.assertEqual(verified["status"], "duplicate_review_required")

    def test_scan_verifies_canonical_sources_and_keeps_source_closed_candidate_blocked(self):
        item = issue(
            "Bounty reward: $150\nOriginal source: https://github.com/original/project/issues/42"
        )
        report = scan(
            fetcher=lambda query: [item],
            reference_fetcher=lambda url: {
                "url": url, "type": "issue", "state": "closed",
                "title": "Original bounty", "merged": False,
                "closed_at": "2026-11-17T23:40:12Z",
            },
        )
        self.assertEqual(report["count"], 1)
        self.assertEqual(report["opportunities"][0]["status"], "blocked_canonical_source_closed")

    def test_closed_issue_is_rejected(self):
        self.assertIsNone(candidate_from_issue(issue("Bounty reward: $15", state="closed")))

    def test_assigned_issue_is_rejected(self):
        self.assertIsNone(candidate_from_issue(issue("Bounty reward: $15", assignees=[{"login": "someone"}])))

    def test_closed_issue_is_rejected(self):
        self.assertIsNone(candidate_from_issue(issue("Bounty reward: $15", state="closed")))

    def test_filled_or_crypto_aggregator_is_rejected(self):
        body = "Worker price: $10\nSlots: 1 (filled)\nPayment details: wallet address"
        self.assertIsNone(candidate_from_issue(issue(body)))

    def test_issue_with_too_many_comments_is_rejected(self):
        self.assertIsNone(candidate_from_issue(issue("Bounty reward: $15", comments=51)))

    def test_write_report_skips_timestamp_only_changes(self):
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "opportunities.json"
            first = {
                "generated_at": "2026-12-04T07:00:00Z",
                "count": 1,
                "opportunities": [{"url": "https://github.com/example/project/issues/1"}],
            }
            second = {**first, "generated_at": "2026-12-04T08:00:00Z"}
            self.assertTrue(write_report(first, destination))
            original = destination.read_text(encoding="utf-8")
            self.assertFalse(write_report(second, destination))
            self.assertEqual(destination.read_text(encoding="utf-8"), original)

    def test_write_report_updates_when_candidate_content_changes(self):
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "opportunities.json"
            first = {
                "generated_at": "2026-12-04T07:00:00Z",
                "count": 1,
                "opportunities": [{"url": "https://github.com/example/project/issues/1"}],
            }
            second = {
                "generated_at": "2026-12-04T08:00:00Z",
                "count": 2,
                "opportunities": [
                    {"url": "https://github.com/example/project/issues/1"},
                    {"url": "https://github.com/example/project/issues/2"},
                ],
            }
            self.assertTrue(write_report(first, destination))
            self.assertTrue(write_report(second, destination))
            saved = json.loads(destination.read_text(encoding="utf-8"))
            self.assertEqual(saved["count"], 2)

    def test_scan_deduplicates_same_issue(self):
        item = issue("Bounty reward: $15")
        report = scan(fetcher=lambda query: [item])
        self.assertEqual(report["count"], 1)
        self.assertEqual(report["queries_succeeded"], 7)

    def test_scan_does_not_replace_report_if_all_queries_fail(self):
        def fail(_query):
            raise RuntimeError("offline")
        with self.assertRaises(RuntimeError):
            scan(fetcher=fail)


if __name__ == "__main__":
    unittest.main()
