"""Message safety screening.

Blocks the clearest scam pattern outright (asking someone for an OTP, PIN or
password) and flags other risk signals so the recipient sees a warning and can
report with one tap. Flags are advisory — they never silently drop messages.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

_SENSITIVE = re.compile(
    r"\b(otp|one[\s-]?time[\s-]?(pass(word|code)?|pin|code)|verification code|upi pin|atm pin|"
    r"m-?pin|pin|password|passcode|cvv|card number|net ?banking)\b",
    re.I,
)
_ASK = re.compile(r"\b(send|share|tell|give|forward|provide|type|enter|read out|what'?s|what is)\b", re.I)
_NEGATION = re.compile(r"\b(don'?t|do not|never|no one|nobody)\b", re.I)
_URL = re.compile(
    r"(https?://\S+|www\.\S+|\b[a-z0-9-]{2,}\.(com|in|net|org|io|xyz|top|link|app|me|ly|co|info|site|online|shop|cc|gd)\b(/\S*)?)",
    re.I,
)
_SHORTENER = re.compile(r"\b(bit\.ly|tinyurl\.com|t\.co|goo\.gl|cutt\.ly|rb\.gy|is\.gd|shorturl\.at|tiny\.cc|t\.me|wa\.me)\b", re.I)
_PAYMENT_DIVERSION = re.compile(
    r"\b(advance payment|pay (first|in advance|before (meeting|delivery))|processing fee|registration fee|"
    r"token amount|gift ?cards?|crypto|bitcoin|usdt|western union|payment link|collect request|"
    r"scan (this|the|my) qr|refund link|lottery|courier charges?)\b",
    re.I,
)
_PAYMENT_PROOF = re.compile(
    r"\b(payment (done|sent|successful|completed)|already (paid|sent)|paid already|screenshot|"
    r"transaction id|utr( number| no)?)\b",
    re.I,
)
_ABUSE = re.compile(
    r"\b(idiot|stupid|moron|loser|shut up|kill you|hurt you|i will find you|go to hell|bastard|scum|worthless)\b", re.I
)
_IMPERSONATION = re.compile(
    r"\b(campcart (team|support|admin|staff|official)|(i am|i'm|this is) (from|with) (campcart|the admin|university admin))\b",
    re.I,
)

FLAG_LABELS = {
    "link": "Contains a link — only open links you trust.",
    "suspicious_link": "Contains a shortened or external messaging link often used in scams.",
    "payment_diversion": "Mentions advance payments, fees or payment links. Pay only when you meet in person.",
    "payment_proof_claim": "CampCart can't verify payment screenshots. Check your own bank/UPI app before handing anything over.",
    "abusive_language": "This message may be abusive. You can report or block this user.",
    "impersonation": "CampCart staff never contact you through chat.",
    "sensitive_mention": "Never share OTPs, PINs or passwords with anyone.",
}


@dataclass
class Screening:
    blocked: bool = False
    block_reason: str | None = None
    flags: list[str] = field(default_factory=list)


def screen_message(text: str | None, has_image: bool = False) -> Screening:
    result = Screening()
    if not text:
        return result
    if _SENSITIVE.search(text):
        if _ASK.search(text) and not _NEGATION.search(text):
            result.blocked = True
            result.block_reason = (
                "For your safety, messages asking for OTPs, PINs or passwords can't be sent. "
                "Nobody on CampCart ever needs them."
            )
            return result
        result.flags.append("sensitive_mention")
    if _SHORTENER.search(text):
        result.flags.append("suspicious_link")
    elif _URL.search(text):
        result.flags.append("link")
    if _PAYMENT_DIVERSION.search(text):
        result.flags.append("payment_diversion")
    if _PAYMENT_PROOF.search(text) or (has_image and re.search(r"\b(paid|payment)\b", text, re.I)):
        result.flags.append("payment_proof_claim")
    if _ABUSE.search(text):
        result.flags.append("abusive_language")
    if _IMPERSONATION.search(text):
        result.flags.append("impersonation")
    return result


def sanitize_text(text: str | None, max_len: int) -> str | None:
    """Trim, drop control characters (keep newlines), collapse excessive blank lines."""
    if text is None:
        return None
    cleaned = "".join(ch for ch in text if ch == "\n" or ch == "\t" or (ord(ch) >= 32 and ord(ch) != 127))
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    return cleaned[:max_len] if cleaned else None
