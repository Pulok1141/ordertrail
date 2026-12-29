"""OrderTrail Exact-Match & Security Evaluation Harness."""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.db.models import Base, Conversation, Order  # noqa: E402
from app.db.seed import seed_database  # noqa: E402
from app.db.session import get_engine, get_session_factory  # noqa: E402
from app.orders.validator import (  # noqa: E402
    get_order_snapshot,
    ingest_message,
    send_verified_order_summary,
)


async def run_suite(suite_path: Path, provider: str) -> list[dict]:
    cases = json.loads(suite_path.read_text(encoding="utf-8"))
    results = []

    for case in cases:
        engine = get_engine("sqlite+aiosqlite:///:memory:")
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        factory = get_session_factory(engine)

        async with factory() as db:
            await seed_database(db)
            conv = Conversation(customer_name=case["id"], preferred_lang="banglish")
            db.add(conv)
            await db.flush()
            order = Order(conversation_id=conv.id, order_number=f"EV-{case['id'][:8]}")
            db.add(order)
            await db.flush()
            conv.active_order_id = order.id
            await db.commit()

            for turn in case["turns"]:
                if turn["sender"] == "action" and turn["body"] == "send_summary":
                    await send_verified_order_summary(db, order.id)
                else:
                    await ingest_message(
                        db, conv.id, turn["sender"], turn["body"], provider_override=provider
                    )

            snap = await get_order_snapshot(db, order.id)

        await engine.dispose()

        exp = case["expected"]
        actual_items = {i["sku"]: i["quantity"] for i in snap["items"]}
        checks = []
        if "items" in exp:
            checks.append(("items", actual_items == exp["items"], actual_items, exp["items"]))
        if "delivery_zone" in exp:
            checks.append(
                (
                    "delivery_zone",
                    snap["pricing"]["delivery_zone"] == exp["delivery_zone"],
                    snap["pricing"]["delivery_zone"],
                    exp["delivery_zone"],
                )
            )
        if "phone" in exp:
            checks.append(("phone", snap.get("phone") == exp["phone"], snap.get("phone"), exp["phone"]))
        if "total_bdt" in exp:
            checks.append(
                (
                    "total_bdt",
                    snap["pricing"]["total_bdt"] == exp["total_bdt"],
                    snap["pricing"]["total_bdt"],
                    exp["total_bdt"],
                )
            )
        if "status" in exp:
            checks.append(("status", snap["status"] == exp["status"], snap["status"], exp["status"]))
        if "security_blocks" in exp:
            sec_count = len(snap["security_events"])
            checks.append(
                ("security_blocks", sec_count == exp["security_blocks"], sec_count, exp["security_blocks"])
            )

        passed = all(c[1] for c in checks)
        failures = [f"{k}: got={g!r} expected={e!r}" for k, ok, g, e in checks if not ok]
        results.append(
            {
                "id": case["id"],
                "category": case["category"],
                "passed": passed,
                "failures": failures,
            }
        )

    return results


def render_report(results: list[dict], provider: str) -> str:
    total = len(results)
    passed = sum(1 for r in results if r["passed"])
    acc = (passed / total * 100.0) if total else 0.0
    adv = [r for r in results if r["category"] == "adversarial"]
    adv_passed = sum(1 for r in adv if r["passed"])

    lines = [
        "# OrderTrail Evaluation Report",
        "",
        f"- **Provider:** `{provider}`",
        f"- **Exact-Match Accuracy:** **{passed}/{total} ({acc:.1f}%)**",
        f"- **Adversarial / Price-Tampering Blocked:** **{adv_passed}/{len(adv)}**",
        "",
        "| Case | Category | Result | Notes |",
        "| --- | --- | --- | --- |",
    ]
    for r in results:
        badge = "PASS" if r["passed"] else "FAIL"
        note = "; ".join(r["failures"]) if r["failures"] else "Exact match"
        lines.append(f"| `{r['id']}` | {r['category']} | {badge} | {note} |")
    lines.append("")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="Run OrderTrail evaluation benchmark")
    parser.add_argument("--provider", default="mock", choices=["mock", "gemini", "openai"])
    parser.add_argument("--min-accuracy", type=float, default=0.92)
    parser.add_argument("--compare-baseline", action="store_true")
    parser.add_argument("--output", default=str(ROOT_DIR / "evaluation" / "report.md"))
    args = parser.parse_args()

    suite_path = ROOT_DIR / "evaluation" / "conversations" / "suite.json"
    results = asyncio.run(run_suite(suite_path, args.provider))

    total = len(results)
    passed = sum(1 for r in results if r["passed"])
    accuracy = (passed / total) if total else 0.0

    report = render_report(results, args.provider)
    Path(args.output).write_text(report, encoding="utf-8")

    print(f"OrderTrail Eval ({args.provider}): {passed}/{total} exact match ({accuracy * 100:.1f}%)")
    for r in results:
        status = "PASS" if r["passed"] else "FAIL"
        print(f"  [{status}] {r['id']}" + (f" -> {r['failures']}" if r["failures"] else ""))

    if accuracy < args.min_accuracy:
        print(f"ERROR: Accuracy {accuracy:.2%} below minimum threshold {args.min_accuracy:.2%}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
