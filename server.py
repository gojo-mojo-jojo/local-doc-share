#!/usr/bin/env python3
"""Alfred Editor - Local network collaborative text editor.

Run:  python3 server.py
Deps: pip3 install websockets  (already installed)
"""

import asyncio
import json
import mimetypes
import os
import pathlib
import socket
import urllib.parse
from http import HTTPStatus

from websockets.asyncio.server import serve
from websockets.datastructures import Headers
from websockets.http11 import Response

BASE_DIR = pathlib.Path(__file__).parent
PUBLIC_DIR = BASE_DIR / "public"
DOCS_DIR = BASE_DIR / "documents"
DOCS_DIR.mkdir(exist_ok=True)

ALLOWED_EXT = {".txt", ".md", ".csv", ".log", ".py", ".js", ".json", ".html", ".css"}

# Shared in-memory document state
doc = {"content": "", "filename": "untitled.txt"}

# clients: { client_id: {"ws": websocket, "name": str} }
clients: dict[int, dict] = {}
_next_id = 0


# ---- Helpers ----

def get_users() -> list[dict]:
    return [{"id": cid, "name": m["name"]} for cid, m in clients.items()]


async def broadcast(msg: dict, exclude_id: int | None = None) -> None:
    data = json.dumps(msg)
    for cid, m in list(clients.items()):
        if cid != exclude_id:
            try:
                await m["ws"].send(data)
            except Exception:
                pass


async def broadcast_all(msg: dict) -> None:
    await broadcast(msg)


def get_local_ips() -> list[str]:
    ips = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ips.append(s.getsockname()[0])
        s.close()
    except Exception:
        pass
    return ips


def make_response(status: HTTPStatus, body: bytes, content_type: str) -> Response:
    return Response(
        status_code=status.value,
        reason_phrase=status.phrase,
        headers=Headers([
            ("Content-Type", content_type),
            ("Content-Length", str(len(body))),
        ]),
        body=body,
    )


def json_response(status: HTTPStatus, data: dict) -> Response:
    body = json.dumps(data).encode()
    return make_response(status, body, "application/json")


# ---- HTTP handler (static files + lightweight REST) ----

async def process_request(connection, request):
    """Handle HTTP requests before WebSocket upgrade."""
    # Let WebSocket upgrade requests through — don't intercept them
    if request.headers.get("upgrade", "").lower() == "websocket":
        return None

    parsed = urllib.parse.urlparse(request.path)
    path = urllib.parse.unquote(parsed.path)
    params = urllib.parse.parse_qs(parsed.query)

    # GET /api/files — list saved documents
    if path == "/api/files":
        files = sorted(
            f.name for f in DOCS_DIR.iterdir()
            if f.is_file() and f.suffix in ALLOWED_EXT
        )
        return json_response(HTTPStatus.OK, {"files": files})

    # GET /api/open?file=name.txt — load a file and broadcast to all
    if path == "/api/open":
        filename = pathlib.Path(params.get("file", [""])[0]).name
        if not filename:
            return json_response(HTTPStatus.BAD_REQUEST, {"error": "Missing file param"})
        filepath = DOCS_DIR / filename
        if not filepath.exists():
            return json_response(HTTPStatus.NOT_FOUND, {"success": False, "error": "File not found"})
        content = filepath.read_text(encoding="utf-8")
        doc["content"] = content
        doc["filename"] = filename
        # Schedule broadcast on the running event loop
        asyncio.get_event_loop().create_task(
            broadcast_all({"type": "load", "content": content, "filename": filename})
        )
        return json_response(HTTPStatus.OK, {"success": True})

    # Static files
    if path in ("/", ""):
        path = "/index.html"

    rel = path.lstrip("/")
    file_path = PUBLIC_DIR / rel

    # Security: keep within public/
    try:
        file_path.resolve().relative_to(PUBLIC_DIR.resolve())
    except ValueError:
        return make_response(HTTPStatus.FORBIDDEN, b"Forbidden", "text/plain")

    if file_path.exists() and file_path.is_file():
        body = file_path.read_bytes()
        mime, _ = mimetypes.guess_type(str(file_path))
        return make_response(HTTPStatus.OK, body, mime or "application/octet-stream")

    return make_response(HTTPStatus.NOT_FOUND, b"Not Found", "text/plain")


# ---- WebSocket handler ----

async def ws_handler(websocket) -> None:
    global _next_id
    _next_id += 1
    client_id = _next_id
    default_name = f"User {client_id}"
    clients[client_id] = {"ws": websocket, "name": default_name}

    # Send current doc state to new client
    await websocket.send(json.dumps({
        "type": "init",
        "content": doc["content"],
        "filename": doc["filename"],
        "users": get_users(),
        "myId": client_id,
    }))

    await broadcast({"type": "users", "users": get_users()}, exclude_id=client_id)
    await broadcast({"type": "notice", "text": f"{default_name} joined"}, exclude_id=client_id)

    try:
        async for raw in websocket:
            try:
                msg = json.loads(raw)
            except Exception:
                continue

            mtype = msg.get("type")

            if mtype == "edit":
                doc["content"] = msg.get("content", "")
                await broadcast(
                    {"type": "edit", "content": doc["content"], "from": client_id},
                    exclude_id=client_id,
                )

            elif mtype == "save":
                fname = pathlib.Path(msg.get("filename") or doc["filename"] or "untitled.txt").name or "untitled.txt"
                content = msg.get("content", doc["content"])
                doc["filename"] = fname
                doc["content"] = content
                (DOCS_DIR / fname).write_text(content, encoding="utf-8")
                await broadcast_all({"type": "saved", "filename": fname})

            elif mtype == "new":
                doc["content"] = ""
                doc["filename"] = "untitled.txt"
                await broadcast_all({"type": "load", "content": "", "filename": "untitled.txt"})

            elif mtype == "setName":
                name = str(msg.get("name", "")).strip()[:20] or default_name
                clients[client_id]["name"] = name
                await broadcast_all({"type": "users", "users": get_users()})

    except Exception:
        pass
    finally:
        gone_name = clients.pop(client_id, {}).get("name", default_name)
        await broadcast_all({"type": "users", "users": get_users()})
        await broadcast_all({"type": "notice", "text": f"{gone_name} left"})


# ---- Entry point ----

async def main() -> None:
    port = int(os.environ.get("PORT", 3000))

    async with serve(ws_handler, "0.0.0.0", port, process_request=process_request):
        ips = get_local_ips()
        print("\n" + "=" * 44)
        print("  Alfred Text Editor  —  Local Network")
        print("=" * 44)
        print(f"\n  Local:   http://localhost:{port}")
        for ip in ips:
            print(f"  Network: http://{ip}:{port}")
        print("\n  Share the Network URL with the other computer.")
        print(f"  Saved files go to:  {DOCS_DIR}")
        print("=" * 44 + "\n")

        await asyncio.get_event_loop().create_future()  # run forever


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nServer stopped.")
