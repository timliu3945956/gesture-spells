"""
Start a local server for the web app and open it in your default browser.

    python run.py          # http://localhost:8000 (or the next free port)
    python run.py 9000     # pick a starting port

Press Ctrl+C to stop.
"""

import functools
import http.server
import sys
import threading
import webbrowser
from pathlib import Path

WEB_DIR = Path(__file__).resolve().parent / "web"


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    # Windows can map .js to text/plain via the registry, which breaks
    # <script type="module">. Force the right types.
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript",
        ".mjs": "application/javascript",
        ".json": "application/json",
        ".onnx": "application/octet-stream",
        ".wasm": "application/wasm",
    }

    def end_headers(self):
        # Always serve fresh files, so edits show up without a hard refresh.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass  # keep the console quiet


class Server(http.server.ThreadingHTTPServer):
    # On Windows, address reuse lets two servers share a port silently.
    allow_reuse_address = sys.platform != "win32"


def main():
    start_port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    handler = functools.partial(NoCacheHandler, directory=str(WEB_DIR))

    httpd = None
    for port in range(start_port, start_port + 20):
        try:
            httpd = Server(("127.0.0.1", port), handler)
            break
        except OSError:
            continue
    if httpd is None:
        sys.exit(f"No free port found between {start_port} and {start_port + 19}")

    url = f"http://localhost:{port}/"
    print(f"Gesture Spells running at {url}")
    print("Press Ctrl+C to stop.")
    threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
