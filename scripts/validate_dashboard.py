#!/usr/bin/env python3
"""Static dashboard integrity check for CI; no external dependencies."""
import re
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ROOT_HTML = ROOT / "index.html"
PUBLIC_HTML = ROOT / "public" / "index.html"

def main():
    root = ROOT_HTML.read_text(encoding="utf-8")
    public = PUBLIC_HTML.read_text(encoding="utf-8")
    if root != public:
        raise SystemExit("index.html and public/index.html are out of sync")

    required = [
        'id="metrics"', 'id="tabs"', 'id="page"', 'opportunities.json', '/api/scanner',
        "function pagePipeline()", "function pageDelivery()", "function pageQA()",
        "function pageFinance()", "function pageAI()", "function verificationWorkspace(d)",
        "function buildOffer(d,language)", "function defaultTasks(d)", "scoreOpportunityReadiness", "scoreOpportunityPriority", "Priorita:", "Skóre připravenosti", "evidenceByCheck", "blocked_canonical_reward_unreliable", "ODMĚNA NESOUHLASÍ", "canPrepareOffer", "availabilityVerified", "fundingVerified", "eligibilityVerified", "payoutVerified", "scopeConfirmed", "loginGitHub", "logoutGitHub", "runAI", "are_ops_v3",
    ]
    missing = [term for term in required if term not in root]
    if missing:
        raise SystemExit("Dashboard is missing required workflow elements: " + ", ".join(missing))

    scripts = re.findall(r"<script(?:\s[^>]*)?>(.*?)</script>", root, flags=re.I | re.S)
    if not scripts:
        raise SystemExit("No inline dashboard script found")
    for number, script in enumerate(scripts, start=1):
        with tempfile.NamedTemporaryFile("w", suffix=".mjs", encoding="utf-8", delete=False) as handle:
            handle.write(script)
            path = handle.name
        try:
            subprocess.run(["node", "--check", path], check=True, capture_output=True, text=True)
        except subprocess.CalledProcessError as exc:
            raise SystemExit("JavaScript syntax failure in inline script " + str(number) + ":\n" + exc.stderr)
        finally:
            Path(path).unlink(missing_ok=True)

    api_files = sorted((ROOT / "api").glob("*.mjs"))
    required_api = {"agent.mjs", "health.mjs", "auth-start.mjs", "auth-callback.mjs", "auth-status.mjs", "auth-logout.mjs", "scanner.mjs"}
    present_api = {path.name for path in api_files}
    if not required_api.issubset(present_api):
        raise SystemExit("Missing server-side API functions: " + ", ".join(sorted(required_api - present_api)))
    for api_file in api_files:
        subprocess.run(["node", "--check", str(api_file)], check=True, capture_output=True, text=True)
    subprocess.run(["node", "--check", str(ROOT / "public" / "deal-evidence.mjs")], check=True, capture_output=True, text=True)
    subprocess.run(["node", "--check", str(ROOT / "public" / "qualification.mjs")], check=True, capture_output=True, text=True)
    subprocess.run(["node", "--check", str(ROOT / "public" / "opportunity-readiness.mjs")], check=True, capture_output=True, text=True)
    subprocess.run(["node", "--check", str(ROOT / "public" / "opportunity-feasibility.mjs")], check=True, capture_output=True, text=True)
    subprocess.run(["node", "--check", str(ROOT / "public" / "opportunity-priority.mjs")], check=True, capture_output=True, text=True)

    print("Dashboard integrity OK: mirrored entrypoints, evidence gates, AI routes, and JavaScript syntax verified.")

if __name__ == "__main__":
    main()
