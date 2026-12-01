"""SMS notification provider interface and implementations (LogProvider default + Twilio/Sparrow SMS)."""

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
    """Seam for SMS delivery outside Demo mode. Selected via NOTIFY_PROVIDER in .env."""

    @abstractmethod
    async def send_sms(self, to: str, text: str) -> DeliveryResult: ...


class LogProvider(NotificationProvider):
    """Default exhibition/dev provider: logs bilingual SMS alert and marks DB rows as dry_run."""

    async def send_sms(self, to: str, text: str) -> DeliveryResult:
        logger.info("DRY-RUN SMS", extra={"extra_data": {"to": to, "text": text}})
        return DeliveryResult(status="dry_run", provider="log", detail="Logged locally (dry_run)")


class TwilioProvider(NotificationProvider):
    """Twilio SMS provider shell (FUTURE)."""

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


class SparrowSmsProvider(NotificationProvider):
    """Nepal Sparrow SMS provider shell (FUTURE)."""

    def __init__(self) -> None:
        s = get_settings()
        self.token = s.SPARROW_SMS_TOKEN
        self.sender = s.SPARROW_SMS_FROM

    async def send_sms(self, to: str, text: str) -> DeliveryResult:
        if not (self.token and self.sender):
            logger.warning("SparrowSmsProvider selected without credentials; falling back to dry_run")
            return DeliveryResult(status="dry_run", provider="sparrow", detail="Missing Sparrow SMS env credentials")
        return DeliveryResult(status="dry_run", provider="sparrow", detail="Sparrow SMS shell ready for v2/sms POST")


_PROVIDERS: Dict[str, type[NotificationProvider]] = {
    "log": LogProvider,
    "twilio": TwilioProvider,
    "sparrow": SparrowSmsProvider,
}


def get_notification_provider() -> NotificationProvider:
    name = get_settings().NOTIFY_PROVIDER.strip().lower()
    cls = _PROVIDERS.get(name, LogProvider)
    if cls is LogProvider and name not in _PROVIDERS:
        logger.warning(f"Unknown NOTIFY_PROVIDER '{name}'; falling back to LogProvider (dry_run)")
    return cls()
