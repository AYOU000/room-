"""Tests for private address handling, verified model import and staging health probes."""
import hashlib
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import staging


class Staging(unittest.TestCase):
    def test_forbidden_or_changed_ip(self):
        for addr in ('0.0.0.0', '127.0.0.2', '8.8.8.8', '169.254.1.2', '::1'):
            with self.assertRaises(ValueError):
                staging.local_address(addr, None)
        with self.assertRaises(ValueError):
            staging.local_address('10.0.0.2', '10.0.0.1')

    def test_reuse_loopback(self):
        self.assertEqual(staging.local_address(None, '127.0.0.1'), '127.0.0.1')

    def test_ip_must_belong_to_host(self):
        with patch('staging.socket.socket') as sock:
            sock.return_value.__enter__.return_value.bind.side_effect = OSError()
            with self.assertRaises(ValueError):
                staging.local_address('192.168.1.20', None)

    def test_corrupt_download_never_installed(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(staging, 'LOCAL', Path(tmp)), \
                patch('staging.urllib.request.urlopen') as download:
            response = io.BytesIO(b'bad')
            response.geturl = lambda: 'https://example.test/model'
            download.return_value = response
            with self.assertRaisesRegex(ValueError, 'digest'):
                staging.install()
            self.assertEqual(list(Path(tmp).iterdir()), [])

    def test_downgrade_refused(self):
        with tempfile.TemporaryDirectory() as tmp, patch('staging.urllib.request.urlopen') as download:
            response = io.BytesIO(b'file')
            response.geturl = lambda: 'http://example.test/model'
            download.return_value = response
            with self.assertRaisesRegex(ValueError, 'HTTPS'):
                staging.download('model', Path(tmp)/'model', hashlib.sha256(b'file').hexdigest())

    def test_fingerprint_and_host_url(self):
        with patch('staging.lab'), patch('staging.probe'), patch('staging.ssl.create_default_context'), \
                patch('staging.CERT') as cert, patch('sys.stdout', new_callable=io.StringIO) as out:
            cert.read_text.return_value = '-----BEGIN CERTIFICATE-----\nYWJj\n-----END CERTIFICATE-----\n'
            staging.confirm('192.168.1.20')
            self.assertIn('BA:78:16:BF:8F:01:CF:EA:41:41:40:DE:5D:AE:22:23', out.getvalue())
            self.assertIn('Both laptops https://192.168.1.20:18443', out.getvalue())

    def test_http_success_is_not_a_websocket_handshake(self):
        with patch('staging.http.client.HTTPSConnection') as client:
            client.return_value.getresponse.return_value.status = 200
            with self.assertRaisesRegex(ValueError, 'expected 101'):
                staging.probe('127.0.0.1', None, 18443, '/api/events', 101, 'https://127.0.0.1:18443')


if __name__ == '__main__':
    unittest.main()
