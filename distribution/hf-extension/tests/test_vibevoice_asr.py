import base64
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from vibevoice_asr import MeetingJobs, format_part


class MeetingTests(unittest.TestCase):
    def test_upload_retry_and_transcript(self):
        with tempfile.TemporaryDirectory() as directory:
            jobs = MeetingJobs(directory)
            data = base64.b64encode(b'abcd').decode()
            job = jobs.handle('begin', {'model': 'nf4', 'size': 4})
            with self.assertRaisesRegex(ValueError, 'out of order'):
                jobs.handle('append', {**job, 'offset': 1, 'data': data})
            part = {**job, 'offset': 0, 'data': data}
            self.assertEqual(jobs.handle('append', part), {'offset': 4})
            self.assertEqual(jobs.handle('append', part), {'offset': 4})
            self.assertEqual((Path(directory) / 'speech' / 'meetings' / job['id'] / 'recording').read_bytes(), b'abcd')
            with patch.object(jobs, 'run') as worker:
                self.assertEqual(jobs.handle('start', job), {'phase': 'preparing'})
                jobs.worker.join()
                worker.assert_called_once()
            self.assertEqual(jobs.handle('status', job)['phase'], 'preparing')

    def test_timestamp_is_relative_to_original_recording(self):
        segments = [{'Start': 1, 'End': 2, 'Speaker': 0, 'Content': 'שלום'}]
        self.assertEqual(format_part(segments, 29, 180),
                         ['[01:27:01.000–01:27:02.000] Part 30, speaker 0: שלום'])


if __name__ == '__main__':
    unittest.main()
