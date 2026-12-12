#!/usr/bin/env python3
"""Мост CDP для панели (v0.9.4): unix-сокет /run/cw-cdp/cdp.sock -> 127.0.0.1:9222 внутри контейнера.
Папка сокета смонтирована с сервера (права 0700, root), поэтому на сервере к CDP может подключиться только root (панель).
Порт 9222 по-прежнему не публикуется."""
import asyncio, os

SOCK = '/run/cw-cdp/cdp.sock'
TARGET = ('127.0.0.1', 9222)


async def pipe(reader, writer):
    try:
        while True:
            data = await reader.read(65536)
            if not data:
                break
            writer.write(data)
            await writer.drain()
    except Exception:
        pass
    finally:
        try:
            writer.close()
        except Exception:
            pass


async def handle(client_r, client_w):
    try:
        up_r, up_w = await asyncio.wait_for(asyncio.open_connection(*TARGET), 5)
    except Exception:
        client_w.close()
        return
    await asyncio.gather(pipe(client_r, up_w), pipe(up_r, client_w))


async def main():
    os.makedirs(os.path.dirname(SOCK), exist_ok=True)
    try:
        os.unlink(SOCK)
    except FileNotFoundError:
        pass
    old = os.umask(0o177)
    server = await asyncio.start_unix_server(handle, SOCK)
    os.umask(old)
    os.chmod(SOCK, 0o600)
    async with server:
        await server.serve_forever()

asyncio.run(main())
