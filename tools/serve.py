"""Petit serveur local pour développer : python tools/serve.py [port]

Force les bons types MIME (sous Windows, le registre sert parfois les .js en text/plain,
ce qui bloque les modules) et désactive le cache du navigateur.
Le micro marche sur http://localhost ; pour l'iPhone il faut une adresse https (voir README).
"""

import http.server
import sys
from functools import partial
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".css": "text/css",
        ".svg": "image/svg+xml",
        ".webmanifest": "application/manifest+json",
        ".json": "application/json",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    handler = partial(Handler, directory=str(ROOT))
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), handler) as httpd:
        print(f"Swingomètre : http://localhost:{port}")
        httpd.serve_forever()


if __name__ == "__main__":
    main()
