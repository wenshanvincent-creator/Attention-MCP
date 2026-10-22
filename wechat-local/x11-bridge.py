"""Expose the desktop's abstract X11 socket on its private shared volume.

The frozen image removes the filesystem socket during startup. No TCP listener,
input generation, or chat reads are performed here.
"""
import os
from pathlib import Path
import selectors
import signal
import socket

path = Path('/tmp/.X11-unix/X1')
selector = selectors.DefaultSelector()
listener = socket.socket(socket.AF_UNIX)
running = True

def stop(*_):
    global running
    running = False

def close_pair(stream):
    peer = selector.get_key(stream).data
    for item in (stream, peer):
        selector.unregister(item)
        item.close()

signal.signal(signal.SIGTERM, stop)
signal.signal(signal.SIGINT, stop)
# Fail on an existing socket; never replace a live X server or another bridge.
listener.bind(str(path))
os.chmod(path, 0o600)
listener.listen(16)
selector.register(listener, selectors.EVENT_READ, None)
try:
    print('Private filesystem X11 bridge ready', flush=True)
    while running:
        for key, _ in selector.select(timeout=1):
            if key.fileobj is listener:
                incoming, _ = listener.accept()
                upstream = socket.socket(socket.AF_UNIX)
                upstream.connect('\0/tmp/.X11-unix/X1')
                selector.register(incoming, selectors.EVENT_READ, upstream)
                selector.register(upstream, selectors.EVENT_READ, incoming)
            else:
                try:
                    data = key.fileobj.recv(65536)
                    if data:
                        key.data.sendall(data)
                    else:
                        close_pair(key.fileobj)
                except (BrokenPipeError, ConnectionResetError):
                    close_pair(key.fileobj)
finally:
    for key in list(selector.get_map().values()):
        key.fileobj.close()
    selector.close()
    path.unlink()
