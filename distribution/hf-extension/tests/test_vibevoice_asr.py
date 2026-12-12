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

    def test_rows_without_speaker_or_times_are_kept(self):
        rows = [{'Start': 3, 'End': 4, 'Content': 'one'}, {'Content': 'two'}, 'three', {'Speaker': 1}]
        self.assertEqual(format_part(rows, 0, 10), [
            '[00:00:03.000–00:00:04.000] Part 1: one',
            '[00:00:00.000–00:00:10.000] Part 1: two',
            '[00:00:00.000–00:00:10.000] Part 1: three'])

    def test_unparsed_part_falls_back_to_raw_text(self):
        self.assertEqual(format_part(None, 1, 5, ' raw words '),
                         ['[00:03:00.000–00:03:05.000] Part 2: raw words'])


if __name__ == '__main__':
    unittest.main()
