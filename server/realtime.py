import asyncio
import logging
from collections import defaultdict
from uuid import UUID

from fastapi import WebSocket, WebSocketDisconnect


logger = logging.getLogger(__name__)


class ConnectionManager:
    def __init__(self) -> None:
        self._connections: dict[UUID, set[WebSocket]] = defaultdict(set)
        self._lock = asyncio.Lock()

    async def connect(self, user_id: UUID, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            self._connections[user_id].add(websocket)

    async def disconnect(self, user_id: UUID, websocket: WebSocket) -> bool:
        async with self._lock:
            connections = self._connections.get(user_id)
            if connections is None:
                return True
            connections.discard(websocket)
            if connections:
                return False
            self._connections.pop(user_id, None)
            return True

    async def online(self, user_id: UUID) -> bool:
        async with self._lock:
            return bool(self._connections.get(user_id))

    async def send_user(self, user_id: UUID, payload: dict) -> bool:
        async with self._lock:
            connections = tuple(self._connections.get(user_id, ()))
        if not connections:
            return False
        results = await asyncio.gather(
            *(self._send(websocket, payload) for websocket in connections),
            return_exceptions=True,
        )
        return any(result is True for result in results)

    async def broadcast(
        self,
        user_ids: set[UUID],
        payload: dict,
        exclude_user_id: UUID | None = None,
    ) -> None:
        recipients = user_ids - ({exclude_user_id} if exclude_user_id else set())
        await asyncio.gather(*(self.send_user(user_id, payload) for user_id in recipients))

    @staticmethod
    async def _send(websocket: WebSocket, payload: dict) -> bool:
        try:
            await websocket.send_json(payload)
            return True
        except (RuntimeError, WebSocketDisconnect):
            logger.debug("Removing a closed websocket connection.")
            return False


manager = ConnectionManager()
