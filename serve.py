"""Local dev server without caching: every request gets fresh files (Cache-Control: no-store).

Usage: python serve.py [port]   (default 8765, the origin allowed in the OAuth client)
Only for testing on this computer; it serves the repo folder on localhost.
"""
import http.server
import sys


class NoCache(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm',
                      '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.woff': 'font/woff'}

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, max-age=0')
        super().end_headers()


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    print(f'Serving http://localhost:{port}/ (no cache)')
    http.server.ThreadingHTTPServer(('localhost', port), NoCache).serve_forever()
