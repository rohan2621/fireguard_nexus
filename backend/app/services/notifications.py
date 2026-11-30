"""Notification provider interface and implementations (LogProvider default + Twilio/Sparrow shells)."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Dict

from app.config import get_settings
from app.logging_config import get_logger

logger = get_logger(__name__)


@dataclass
class DeliveryResult:
    status: str  # "dry_run" | "sent" | "failed"
    provider: str
    detail: str = ""


class NotificationProvider(ABC):
    """Seam for SMS and voice-call delivery. Selected via NOTIFY_PROVIDER in .env."""

    @abstractmethod
    async def send_sms(self, to: str, text: str) -> DeliveryResult: ...

    @abstractmethod
    async def place_call(self, to: str, script: str) -> DeliveryResult: ...


class LogProvider(NotificationProvider):
    """Default exhibition/dev provider: logs full bilingual alert and marks DB rows as dry_run."""

    async def send_sms(self, to: str, text: str) -> DeliveryResult:
        logger.info("DRY-RUN SMS", extra={"extra_data": {"to": to, "text": text}})
        return DeliveryResult(status="dry_run", provider="log", detail="Logged locally (dry_run)")

    async def place_call(self, to: str, script: str) -> DeliveryResult:
        logger.info("DRY-RUN VOICE CALL", extra={"extra_data": {"to": to, "script": script}})
        return DeliveryResult(status="dry_run", provider="log", detail="Logged locally (dry_run)")


class TwilioProvider(NotificationProvider):
    """Twilio SMS + Programmable Voice provider shell (FUTURE).

    To activate:
    1. Set `NOTIFY_PROVIDER=twilio` in `.env`.
    2. Provide `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` in `.env`.
    3. Install `twilio` SDK or call Twilio REST API via `httpx.AsyncClient` using Basic Auth:
       - SMS endpoint: `https://api.twilio.com/2010-04-01/Accounts/{TWILIO_ACCOUNT_SID}/Messages.json`
         with form fields `To`, `From`, `Body`.
       - Voice endpoint: `https://api.twilio.com/2010-04-01/Accounts/{TWILIO_ACCOUNT_SID}/Calls.json`
         with form fields `To`, `From`, `Twiml=<Response><Say>{script}</Say></Response>`.
    """

    def __init__(self) -> None:
        s = get_settings()
        self.account_sid = s.TWILIO_ACCOUNT_SID
        self.auth_token = s.TWILIO_AUTH_TOKEN
        self.from_number = s.TWILIO_FROM_NUMBER

    async def send_sms(self, to: str, text: str) -> DeliveryResult:
        if not (self.account_sid and self.auth_token and self.from_number):
            logger.warning("TwilioProvider selected without credentials; falling back to dry_run")
            return DeliveryResult(status="dry_run", provider="twilio", detail="Missing Twilio env credentials")
        import httpx

        url = f"https://api.twilio.com/2010-04-01/Accounts/{self.account_sid}/Messages.json"
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(
                    url,
                    auth=(self.account_sid, self.auth_token),
                    data={"To": to, "From": self.from_number, "Body": text},
                )
                resp.raise_for_status()
            return DeliveryResult(status="sent", provider="twilio", detail=f"Twilio SMS sent to {to}")
        except Exception as exc:
            logger.error("Twilio SMS failed", extra={"extra_data": {"to": to, "error": str(exc)}})
            return DeliveryResult(status="failed", provider="twilio", detail=str(exc))

    async def place_call(self, to: str, script: str) -> DeliveryResult:
        if not (self.account_sid and self.auth_token and self.from_number):
            logger.warning("TwilioProvider selected without credentials; falling back to dry_run")
            return DeliveryResult(status="dry_run", provider="twilio", detail="Missing Twilio env credentials")
        import html
        import httpx

        url = f"https://api.twilio.com/2010-04-01/Accounts/{self.account_sid}/Calls.json"
        twiml = f"<Response><Say voice='alice'>{html.escape(script)}</Say></Response>"
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(
                    url,
                    auth=(self.account_sid, self.auth_token),
                    data={"To": to, "From": self.from_number, "Twiml": twiml},
                )
                resp.raise_for_status()
            return DeliveryResult(status="sent", provider="twilio", detail=f"Twilio voice call placed to {to}")
        except Exception as exc:
            logger.error("Twilio voice call failed", extra={"extra_data": {"to": to, "error": str(exc)}})
            return DeliveryResult(status="failed", provider="twilio", detail=str(exc))


class SparrowSmsProvider(NotificationProvider):
    """Nepal Sparrow SMS provider shell (FUTURE).

    To activate:
    1. Set `NOTIFY_PROVIDER=sparrow` in `.env`.
    2. Provide `SPARROW_SMS_TOKEN` and `SPARROW_SMS_FROM` (registered sender identity) in `.env`.
    3. Implement `send_sms` by POSTing JSON/form to `https://api.sparrowsms.com/v2/sms/`
       with `token`, `from`, `to` (10-digit Nepal mobile), and `text`.
    4. Note: Sparrow SMS does not support outbound voice calls; pair with Twilio/SIP for `place_call`.
    """

    def __init__(self) -> None:
        s = get_settings()
        self.token = s.SPARROW_SMS_TOKEN
        self.sender = s.SPARROW_SMS_FROM

    async def send_sms(self, to: str, text: str) -> DeliveryResult:
        if not (self.token and self.sender):
            logger.warning("SparrowSmsProvider selected without credentials; falling back to dry_run")
            return DeliveryResult(status="dry_run", provider="sparrow", detail="Missing Sparrow SMS env credentials")
        return DeliveryResult(status="dry_run", provider="sparrow", detail="Sparrow SMS shell ready for v2/sms POST")

    async def place_call(self, to: str, script: str) -> DeliveryResult:
        logger.info("SparrowSmsProvider does not support voice calls", extra={"extra_data": {"to": to}})
        return DeliveryResult(status="dry_run", provider="sparrow", detail="Voice unsupported on Sparrow; logged only")


class InoutBotProvider(NotificationProvider):
    """InOut.bot GSM voice call provider — calls real phone numbers via TTS over GSM.

    API: GET https://api.inout.bot/call
    Params: phone, apikey, message, language (optional), style (optional)

    Setup:
    1. Set `NOTIFY_PROVIDER=inoutbot` in `backend/.env`.
    2. Set `INOUTBOT_API_KEY=<your key>` in `backend/.env`.
    3. Set `INOUTBOT_DEFAULT_PHONE=+977XXXXXXXXXX` to route seeded fake authority numbers
       to a real phone during exhibition testing.
    4. Optionally set `INOUTBOT_LANGUAGE=en-US` and `INOUTBOT_STYLE=female`.
    """

    def __init__(self) -> None:
        s = get_settings()
        self.api_key = s.INOUTBOT_API_KEY.strip()
        self.default_phone = s.INOUTBOT_DEFAULT_PHONE.strip()
        self.language = s.INOUTBOT_LANGUAGE.strip()
        self.style = s.INOUTBOT_STYLE.strip()

    def _resolve_phone(self, to: str) -> str:
        """Return real callable phone number; route fake seeded numbers to default_phone."""
        clean = to.strip().replace("-", "").replace(" ", "")
        if "+97798000000" in clean:
            # Seeded fake number → redirect to operator's real phone
            return self.default_phone
        return clean or self.default_phone

    @staticmethod
    def _clean_html(body: str) -> str:
        import re

        text = re.sub(r"<[^>]+>", " ", body or "")
        return re.sub(r"\s+", " ", text).strip()

    async def send_sms(self, to: str, text: str) -> DeliveryResult:
        """InOut.bot is voice-only; SMS is logged as a dry_run informational entry."""
        logger.info("InoutBotProvider: SMS not supported, logging only", extra={"extra_data": {"to": to}})
        return DeliveryResult(status="dry_run", provider="inoutbot", detail="InOut.bot is voice-only; SMS logged locally")

    async def place_call(self, to: str, script: str) -> DeliveryResult:
        """Place a real GSM voice call via InOut.bot TTS API and verify HTTP-200 body."""
        import httpx

        if not self.api_key:
            logger.warning("InoutBotProvider: INOUTBOT_API_KEY not set; skipping call")
            return DeliveryResult(status="dry_run", provider="inoutbot", detail="INOUTBOT_API_KEY not configured")

        phone = self._resolve_phone(to)
        if not phone:
            logger.warning("InoutBotProvider: no target phone resolved; set INOUTBOT_DEFAULT_PHONE")
            return DeliveryResult(
                status="dry_run",
                provider="inoutbot",
                detail="Seeded fake number skipped — enter a real +977... number or set INOUTBOT_DEFAULT_PHONE in .env",
            )

        # InOut.bot TTS message limit ~500 chars; truncate cleanly without dropping too much text
        message = script.strip()
        if len(message) > 500:
            cut = message[:497].rsplit(".", 1)[0]
            message = (cut + ".") if len(cut) >= 250 else (message[:497] + "...")

        params: Dict[str, str] = {
            "phone": phone,
            "apikey": self.api_key,
            "message": message,
        }
        if self.language:
            params["language"] = self.language
        if self.style:
            params["style"] = self.style

        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await client.get("https://api.inout.bot/call", params=params)
                resp.raise_for_status()
            clean_body = self._clean_html(getattr(resp, "text", "") or "")
            low = clean_body.lower()
            has_error = any(k in low for k in ("wrong apikey", "error", "invalid", "⚠️", "expired", "limit"))
            confirmed = ("ringing" in low or "queued" in low or "calling" in low) and not has_error
            if clean_body and not confirmed:
                logger.error(
                    "InoutBotProvider: API returned rejection in HTTP 200 body",
                    extra={"extra_data": {"phone": phone, "body": clean_body[:300]}},
                )
                return DeliveryResult(
                    status="failed",
                    provider="inoutbot",
                    detail=clean_body[:260],
                )
            logger.info(
                "InoutBotProvider: call placed",
                extra={"extra_data": {"phone": phone, "status": resp.status_code, "body": clean_body[:260]}},
            )
            return DeliveryResult(
                status="sent",
                provider="inoutbot",
                detail=clean_body[:260] if clean_body else f"InOut.bot GSM call triggered for {phone}",
            )
        except Exception as exc:
            logger.error("InoutBotProvider: call failed", extra={"extra_data": {"phone": phone, "error": str(exc)}})
            return DeliveryResult(status="failed", provider="inoutbot", detail=str(exc))


_PROVIDERS: Dict[str, type[NotificationProvider]] = {
    "log": LogProvider,
    "twilio": TwilioProvider,
    "sparrow": SparrowSmsProvider,
    "inoutbot": InoutBotProvider,
}


def get_notification_provider() -> NotificationProvider:
    name = get_settings().NOTIFY_PROVIDER.strip().lower()
    cls = _PROVIDERS.get(name, LogProvider)
    if cls is LogProvider and name not in _PROVIDERS:
        logger.warning(f"Unknown NOTIFY_PROVIDER '{name}'; falling back to LogProvider (dry_run)")
    return cls()
