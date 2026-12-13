import base64
import os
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
            # The mocked worker ended without finishing, so the job is reported as failed.
            self.assertEqual(jobs.handle('status', job)['phase'], 'failed')

    def test_worker_that_outlives_a_restart_keeps_its_job_and_blocks_another(self):
        with tempfile.TemporaryDirectory() as directory:
            data = base64.b64encode(b'ab').decode()
            first = MeetingJobs(directory)
            running = first.handle('begin', {'model': 'nf4', 'size': 2})
            folder = Path(directory) / 'speech' / 'meetings' / running['id']
            (folder / 'state.json').write_text('{"phase": "transcribing", "part": 3, "total": 9, "size": 2, "model": "nf4"}', encoding='utf-8')
            (folder / 'worker.pid').write_text(str(os.getpid()), encoding='ascii')
            restarted = MeetingJobs(directory)  # a new bridge after OpenCore restarts
            self.assertEqual(restarted.handle('active', {}), {'id': running['id']})
            self.assertEqual(restarted.handle('status', running)['phase'], 'transcribing')
            with self.assertRaisesRegex(ValueError, 'Another meeting'):
                restarted.handle('begin', {'model': 'nf4', 'size': 2})
            (folder / 'worker.pid').unlink()
            other = restarted.handle('begin', {'model': 'nf4', 'size': 2})
            (folder / 'worker.pid').write_text(str(os.getpid()), encoding='ascii')
            restarted.handle('append', {**other, 'offset': 0, 'data': data})
            with self.assertRaisesRegex(ValueError, 'Another meeting'):
                restarted.handle('start', other)
            (folder / 'worker.pid').unlink()
            self.assertEqual(restarted.handle('active', {}), {'id': None})
            self.assertEqual(restarted.handle('status', running)['phase'], 'failed')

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



class StopsWhenOpenCoreClosesTests(unittest.TestCase):
    def test_worker_follows_opencore_and_ignores_runs_outside_it(self):
        import time
        import vibevoice_asr
        seen, states = [], iter([True, False, False, False, False, False, False, False])
        thread = vibevoice_asr.watch_opencore(lambda: seen.append(1), grace_seconds=0.05, poll_seconds=0.02,
                                              running=lambda: next(states, False))
        thread.join(3)
        self.assertEqual(seen, [1])
        self.assertIsNone(vibevoice_asr.watch_opencore(lambda: None, 1, running=lambda: False))

if __name__ == '__main__':
    unittest.main()
