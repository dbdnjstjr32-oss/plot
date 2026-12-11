#!/usr/bin/env python3
"""PLOT 개발용 정적 서버.

  python3 dev-server.py [port]

- ThreadingHTTPServer: ES 모듈 병렬 요청 처리
- no-store: 편집한 파일 즉시 반영
"""

import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8090


class Handler(SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, must-revalidate')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

    def guess_type(self, path):
        if path.endswith('.webmanifest'):
            return 'application/manifest+json'
        if path.endswith('.mjs') or path.endswith('.js'):
            return 'text/javascript; charset=utf-8'
        return super().guess_type(path)


def main():
    ThreadingHTTPServer.allow_reuse_address = True
    with ThreadingHTTPServer(('', PORT), Handler) as httpd:
        print(f'PLOT dev server: http://localhost:{PORT}  (root: {ROOT})', flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print('\nstopped', flush=True)


if __name__ == '__main__':
    main()
