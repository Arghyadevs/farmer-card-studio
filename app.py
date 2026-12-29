"""Run Farmer Card Studio on this computer."""
import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore, Timer
import webbrowser

from cards import generate
from registration import extract_pdf, find_tesseract

ROOT = Path(__file__).resolve().parent
MAX_PDF = 20 * 1024 * 1024
MAX_RECORD = 12 * 1024 * 1024
SCAN_SLOTS = BoundedSemaphore(2)
STATIC = {
    '/': ('index.html', 'text/html; charset=utf-8'),
    '/disclaimer.html': ('disclaimer.html', 'text/html; charset=utf-8'),
    '/terms.html': ('terms.html', 'text/html; charset=utf-8'),
    '/fonts/Manrope_400Regular.ttf': ('fonts/Manrope_400Regular.ttf', 'font/ttf'),
    '/fonts/Manrope_700Bold.ttf': ('fonts/Manrope_700Bold.ttf', 'font/ttf'),
    '/fonts/PlayfairDisplay_400Regular.ttf': ('fonts/PlayfairDisplay_400Regular.ttf', 'font/ttf'),
    '/styles.css': ('styles.css', 'text/css; charset=utf-8'),
    '/studio.js': ('studio.js', 'text/javascript; charset=utf-8'),
}


class StudioHandler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        # File names and uploaded records stay out of server logs.
        pass

    def send_data(self, data, mime, code=200, filename=None):
        self.send_response(code)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy',
                         "default-src 'self'; img-src 'self' data: blob:; "
                         "base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        if filename:
            self.send_header('Content-Disposition', f'attachment; filename="{filename}"')
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_json(self, payload, code=200):
        self.send_data(json.dumps(payload, ensure_ascii=False).encode(), 'application/json; charset=utf-8', code)

    def local_request(self):
        allowed = {f'127.0.0.1:{self.server.server_port}', f'localhost:{self.server.server_port}'}
        host = self.headers.get('Host')
        origin = self.headers.get('Origin')
        if host in allowed and (not origin or origin == f'http://{host}'):
            return True
        self.send_json({'error': 'Open the local studio URL shown in the terminal.'}, 403)
        return False

    def do_GET(self):
        if not self.local_request():
            return
        if self.path == '/api/status':
            self.send_json({'ocr': bool(find_tesseract())})
        elif self.path in STATIC:
            filename, mime = STATIC[self.path]
            self.send_data((ROOT / 'static' / filename).read_bytes(), mime)
        elif self.path == '/favicon.ico':
            self.send_data(b'', 'image/x-icon', 204)
        else:
            self.send_json({'error': 'Page not found.'}, 404)

    def do_POST(self):
        if not self.local_request():
            return
        upload = self.path == '/api/extract'
        if not upload and self.path != '/api/render':
            self.send_json({'error': 'Page not found.'}, 404)
            return
        expected = 'application/pdf' if upload else 'application/json'
        if self.headers.get_content_type() != expected:
            self.send_json({'error': 'Choose a PDF or a supported card export.'}, 415)
            return
        try:
            limit = MAX_PDF if upload else MAX_RECORD
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= limit:
                self.send_json({'error': f'File or record exceeds the {limit // (1024 * 1024)} MB limit or is empty.'}, 413)
                return
            self.connection.settimeout(45)
            body = self.rfile.read(length)
            if upload:
                with SCAN_SLOTS:
                    self.send_json(extract_pdf(body))
                return
            payload = json.loads(body)
            if not isinstance(payload, dict):
                raise ValueError('The card data must be an object.')
            rendered = generate(payload)
            if isinstance(rendered, dict):
                self.send_json(rendered)
            else:
                data, mime, filename = rendered
                self.send_data(data, mime, filename=filename)
        except (ValueError, UnicodeError) as error:
            self.send_json({'error': str(error)}, 422)
        except TimeoutError:
            self.send_json({'error': 'The local request timed out. Try a smaller file.'}, 408)
        except Exception as error:
            # Do not log OCR text, request bodies or image bytes.
            print(f'Request failed: {type(error).__name__}', flush=True)
            self.send_json({'error': 'The studio could not process this request. Check the file and retry.'}, 500)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--no-browser', action='store_true')
    options = parser.parse_args()
    with ThreadingHTTPServer(('127.0.0.1', options.port), StudioHandler) as server:
        url = f'http://127.0.0.1:{server.server_port}'
        print(f'Farmer Card Studio is running at {url}\nPress Ctrl+C to stop.', flush=True)
        if not options.no_browser:
            timer = Timer(.25, webbrowser.open, args=(url,))
            timer.daemon = True
            timer.start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print('\nStudio stopped.', flush=True)


if __name__ == '__main__':
    main()
