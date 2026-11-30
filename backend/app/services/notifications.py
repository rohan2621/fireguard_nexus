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


_PROVIDERS: Dict[str, type[NotificationProvider]] = {
    "log": LogProvider,
    "twilio": TwilioProvider,
    "sparrow": SparrowSmsProvider,
}


def get_notification_provider() -> NotificationProvider:
    name = get_settings().NOTIFY_PROVIDER.strip().lower()
    cls = _PROVIDERS.get(name, LogProvider)
    return cls()
