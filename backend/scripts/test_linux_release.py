"""No network, installed models or service credentials required."""
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest

from parakeet_models import verify

spec = importlib.util.spec_from_file_location('capture', Path(__file__).with_name('linux-capture.py'))
capture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(capture)


class Models(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.directory = self.root/'model'
        self.directory.mkdir()
        self.encoder = self.directory/'encoder'
        self.weights = self.directory/'weights'
        self.encoder.write_bytes(b'legacy')
        self.manifests = [self.root/'legacy', self.root/'split']
        for manifest, data in zip(self.manifests, [{'encoder': b'legacy'}, {'encoder': b'split', 'weights': b'payload'}]):
            manifest.write_text(''.join(hashlib.sha256(content).hexdigest() + '  ' + name + '\n'
                                        for name, content in data.items()))

    def test_both_complete_layouts(self):
        self.assertEqual(verify(self.directory, self.manifests), 'legacy')
        self.encoder.write_bytes(b'split')
        self.weights.write_bytes(b'payload')
        self.assertEqual(verify(self.directory, self.manifests), 'split')

    def test_missing_weights(self):
        self.encoder.write_bytes(b'split')
        with self.assertRaises(ValueError):
            verify(self.directory, self.manifests)

    def test_mixed_release(self):
        self.weights.write_bytes(b'payload')
        with self.assertRaises(ValueError):
            verify(self.directory, self.manifests)

    def test_reject_links(self):
        self.encoder.write_bytes(b'split')
        (self.root/'real').write_bytes(b'payload')
        self.weights.symlink_to(self.root/'real')
        with self.assertRaises(ValueError):
            verify(self.directory, self.manifests)

    def test_extra_file(self):
        (self.directory/'stray').touch()
        with self.assertRaises(ValueError):
            verify(self.directory, self.manifests)


class Capture(unittest.TestCase):
    def setUp(self):
        self.result = dict(realASR=True, eligible=True, frozen=True, captureComplete=True,
                           acceptancePassed=True, transportPassed=True, withinSrsDrainLimit=True,
                           endToFreezeMs=5000, reasons=[], transport=dict(pendingJobs=0, timedOut=[]),
                           speakers=[dict(slot=1, finalWords=50), dict(slot=2, finalWords=50)])

    def test_boundary(self):
        self.assertTrue(capture.accepted(self.result))

    def test_transport_alone_cannot_pass(self):
        for key in ('realASR', 'eligible', 'frozen', 'captureComplete', 'withinSrsDrainLimit'):
            self.assertFalse(capture.accepted(dict(self.result, **{key: False})))
        self.assertFalse(capture.accepted(dict(self.result, reasons=['PCM_CLOCK_GAP'])))
        self.assertFalse(capture.accepted(dict(self.result, endToFreezeMs=5001)))

    def test_short_track_and_pending_jobs(self):
        self.result['transport']['pendingJobs'] = 1
        self.assertFalse(capture.accepted(self.result))
        self.result['transport']['pendingJobs'] = 0
        self.result['speakers'][1]['finalWords'] = 49
        self.assertFalse(capture.accepted(self.result))


if __name__ == '__main__':
    unittest.main()
