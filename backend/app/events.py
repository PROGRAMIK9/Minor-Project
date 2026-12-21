"""Ordered project events: a persisted log plus non-blocking WebSocket fan-out.

Every state change is recorded as a ProjectEvent with a per-project sequence
number in the *same transaction* as the change, so seq order is commit order.
After the commit the envelope is handed to the hub, which only enqueues it:
each subscriber has its own bounded queue and sender task. A writer therefore
never waits on a socket, and a socket that joins, leaves or stalls during a
broadcast cannot fail the write (the fault measured as E6 in the paper).

Envelope v2: {version, type, project_id, seq, origin, ts, payload}. It is a
superset of v1, so a v1 client that reads only type and payload still works.
Client-relayed events (presence) carry no seq and are never persisted.
"""
import asyncio
import contextlib
import time
from dataclasses import dataclass, field

from fastapi import WebSocket
from sqlalchemy.orm import Session

from . import models

ENVELOPE_VERSION = 2
QUEUE_LIMIT = 1000        # a subscriber this far behind is dropped and must replay
SEND_TIMEOUT_S = 5.0


def envelope(event: models.ProjectEvent) -> dict:
    return {
        'version': ENVELOPE_VERSION,
        'type': event.type,
        'project_id': event.project_id,
        'seq': event.seq,
        'origin': event.origin or {},
        'ts': event.ts,
        'payload': event.payload or {},
    }


def record(db: Session, project: models.Project, kind: str, payload: dict, origin: dict) -> models.ProjectEvent:
    """Add the next event for this project to the session; the caller commits."""
    if db.bind is not None and db.bind.dialect.name == 'postgresql':
        # Serialise seq allocation per project across concurrent transactions.
        db.query(models.Project).filter_by(id=project.id).with_for_update().one()
        db.refresh(project)
    project.seq = (project.seq or 0) + 1
    event = models.ProjectEvent(project_id=project.id, seq=project.seq, type=kind,
                                origin=origin, ts=time.time(), payload=payload)
    db.add(event)
    return event


def events_since(db: Session, project_id: str, since: int, limit: int | None = None) -> list[models.ProjectEvent]:
    query = (db.query(models.ProjectEvent)
             .filter(models.ProjectEvent.project_id == project_id, models.ProjectEvent.seq > since)
             .order_by(models.ProjectEvent.seq))
    return query.limit(limit).all() if limit else query.all()


@dataclass(eq=False)
class Subscriber:
    socket: WebSocket
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=QUEUE_LIMIT))
    last_seq: int = 0
    task: asyncio.Task | None = None

    def offer(self, message: dict) -> bool:
        try:
            self.queue.put_nowait(message)
            return True
        except asyncio.QueueFull:
            return False

    async def run(self, replay: list[dict]) -> None:
        """Send the replay, then live events, skipping anything already sent."""
        try:
            for message in replay:
                await self._send(message)
            await self._send({'version': ENVELOPE_VERSION, 'type': 'replay_complete', 'seq': self.last_seq, 'payload': {}})
            while True:
                message = await self.queue.get()
                if message is None:
                    break
                await self._send(message)
        except Exception:
            pass
        finally:
            with contextlib.suppress(Exception):
                await self.socket.close()

    async def _send(self, message: dict) -> None:
        seq = message.get('seq')
        if seq is not None and message.get('type') != 'replay_complete':
            if seq <= self.last_seq:
                return  # already delivered by the replay
            self.last_seq = seq
        await asyncio.wait_for(self.socket.send_json(message), SEND_TIMEOUT_S)


class Hub:
    def __init__(self) -> None:
        self.projects: dict[str, set[Subscriber]] = {}

    def add(self, project_id: str, subscriber: Subscriber) -> None:
        self.projects.setdefault(project_id, set()).add(subscriber)

    def remove(self, project_id: str, subscriber: Subscriber) -> None:
        self.projects.get(project_id, set()).discard(subscriber)
        with contextlib.suppress(asyncio.QueueFull):
            subscriber.queue.put_nowait(None)
        if subscriber.task and not subscriber.task.done() and subscriber.queue.full():
            subscriber.task.cancel()

    def count(self, project_id: str) -> int:
        return len(self.projects.get(project_id, ()))

    def publish(self, project_id: str, message: dict) -> None:
        """Enqueue for every subscriber. Never awaits, never raises."""
        for subscriber in list(self.projects.get(project_id, ())):
            if not subscriber.offer(message):
                # Too far behind: drop it; the client reconnects with ?since=.
                self.remove(project_id, subscriber)


hub = Hub()
