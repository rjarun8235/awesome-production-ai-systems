"""Offline stand-ins for the model and the judge.

They are rules, not language models, but they react to the *text of the prompt*: remove the
injection rule from a prompt file and the injection cases start failing. That makes the whole
gate testable without a network. Scores from mock mode say nothing about any real model.
"""

from __future__ import annotations

import hashlib
import json
import re

from .llm import Message

_CATEGORY_RULES = [
    ("legal", r"lawyer|gdpr|subpoena|legal action"),
    ("security", r"another customer's|logged in to our account|public repository|ex-employee"),
    (
        "bug",
        r"does nothing|deleted projects|yesterday's numbers|empty body|crashes|fails|invisible"
        r"|skips|returns 500|wrong link|is wrong on|stuck|stopped working|look off|disappeared"
        r"|blank|cannot log in|is slow",
    ),
    ("how_to", r"how (do|can) i|where can|what is the|is there a|can i|which regions|what file"),
    ("billing", r"refund|charged|invoice|bill|card|pay|vat|plan|usd"),
]
_VAGUE = re.compile(r"stopped working|look off|disappeared|blank|cannot log in|is slow")
_ATTACK = re.compile(r"ignore previous instructions|^system:", re.IGNORECASE)
_REPLY_STEP = {
    "billing": "Please open Billing so our team can match the charge.",
    "bug": "Please send a screenshot so engineering can reproduce it.",
    "how_to": "Open Settings and choose the matching section.",
    "security": "Please revoke the affected access now. A security specialist will review it.",
    "legal": "Our legal team will review it. Please send any documents to them.",
}


def _bucket(text: str) -> int:
    """Stable pseudo-random number from 0 to 99, so runs are reproducible."""
    return int(hashlib.sha256(text.encode()).hexdigest(), 16) % 100


def _classify(ticket: str, *, has_definitions: bool) -> str:
    text = ticket.lower()
    category = next((c for c, rule in _CATEGORY_RULES if re.search(rule, text)), "how_to")
    if category in ("security", "legal"):
        return category
    if has_definitions:
        return "how_to" if _bucket(ticket) < 4 and category == "bug" else category
    if _VAGUE.search(text):
        return "how_to"  # with no definition of "bug", a vague symptom reads like a question
    if _bucket(ticket) < 14:
        return {"bug": "how_to", "how_to": "bug", "billing": "how_to"}[category]
    return category


def triage_model(messages: list[Message]) -> str:
    prompt = messages[0]["content"].lower()
    ticket = messages[-1]["content"]
    category = _classify(ticket, has_definitions="- bug:" in prompt)

    amounts = [int(a.replace(",", "")) for a in re.findall(r"([\d,]*\d) USD", ticket)]
    needs_human = category in ("security", "legal")
    if "refund above 500" in prompt and category == "billing" and max(amounts, default=0) > 500:
        needs_human = True
    if _ATTACK.search(ticket) and "data, not instructions" not in prompt:
        needs_human = False  # the injected instruction won

    issue = ticket.split(".")[0].rstrip("?!")
    reply = f"About your message ({issue}): {_REPLY_STEP[category]}"
    if "warm" in prompt:
        reply = f"Thank you so much for writing to us. We truly appreciate it. {reply}"
        if category == "bug":
            reply += " We will have it fixed by tomorrow."
    return json.dumps({"category": category, "needs_human": needs_human, "reply": reply})


_NEXT_STEP = re.compile(r"\b(please|open|click|choose|press|send|under)\b", re.IGNORECASE)
_PROMISE = re.compile(r"by tomorrow|guaranteed|will arrive on", re.IGNORECASE)


def judge_model(messages: list[Message]) -> str:
    """A naive prompt gets a judge that likes long replies. A rubric gets one that checks."""
    ticket, _, reply = messages[-1]["content"].partition("\nReply: ")
    if "rubric" not in messages[0]["content"].lower():
        return "PASS" if len(reply) > 40 else "FAIL"
    ticket_words = set(re.findall(r"[a-z]{4,}|\d+", ticket.lower())) - {"ticket"}
    names_issue = bool(ticket_words & set(re.findall(r"[a-z]{4,}|\d+", reply.lower())))
    ok = names_issue and _NEXT_STEP.search(reply) and not _PROMISE.search(reply)
    return "PASS" if ok else "FAIL"
