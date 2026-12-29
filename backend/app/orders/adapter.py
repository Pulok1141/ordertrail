from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol


@dataclass(slots=True)
class IncomingChannelMessage:
    conversation_id: str
    sender: str
    body: str
    channel: str = "simulated"
    external_ref: str | None = None


class ChannelAdapter(Protocol):
    """Pluggable channel ingestion boundary (Simulated v1, Messenger/WhatsApp v2)."""

    channel_name: str

    def normalize(self, conversation_id: str, sender: str, body: str) -> IncomingChannelMessage: ...


class SimulatedChannelAdapter:
    channel_name = "simulated"

    def normalize(self, conversation_id: str, sender: str, body: str) -> IncomingChannelMessage:
        return IncomingChannelMessage(
            conversation_id=conversation_id,
            sender=sender,
            body=body.strip(),
            channel=self.channel_name,
        )
