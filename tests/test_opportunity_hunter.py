import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from opportunity_hunter import candidate_from_issue, cash_reward, scan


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


class ScannerTests(unittest.TestCase):
    def test_explicit_cash_bounty_is_detected(self):
        self.assertEqual(cash_reward("", "Recurring bug bounty: $10"), "$10")

    def test_worker_price_is_detected(self):
        self.assertEqual(cash_reward("", "Worker price: $25"), "$25")

    def test_competition_prize_pool_is_not_a_task_bounty(self):
        body = "DOE GEMS: $300k total prize pool, competitive not guaranteed"
        self.assertIsNone(cash_reward("", body))
        self.assertIsNone(candidate_from_issue(issue(body, title="Innovation Prize Radar")))

    def test_total_prize_pool_is_excluded_even_when_reward_word_is_nearby(self):
        body = "Reward context: $300k total prize pool distributed competitively"
        self.assertIsNone(cash_reward("", body))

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
