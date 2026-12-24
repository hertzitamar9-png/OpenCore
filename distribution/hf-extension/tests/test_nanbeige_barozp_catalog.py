"""The two exact barozp Nanbeige downloads share a real managed engine in both modes."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from hf_download import validate_entry
from hf_runtime import runtime_plan
from managed_engines import engine_for
from model_modes import mode_availability

ROOT = Path(__file__).resolve().parents[3]
EXT = ROOT / 'src-tauri/resources/runtime-setup/hf-extension'
REPO = 'barozp/Nanbeige4.3-3B-Uncensored-GGUF'
REVISION = '94df8cf09d5d5f693c495c63ab5191dd0724bbba'
WEIGHTS = {
    'Q4_K_M': (2574808256, 'd93feb61a851c3eea675afb17f87277c8d84891ac25c2fd90c5d74721f0464b4'),
    'Q8_0': (4434787296, 'bfd895d44d37a94c5979588716df8e17b23587936133fdffcf0c21f3edcecff1'),
}

class NanbeigeBarozpCatalogTests(unittest.TestCase):
    def setUp(self):
        data = json.loads((EXT / 'publisher-models.json').read_text(encoding='utf-8'))
        self.entries = [e for e in data['entries'] if e['repository'] == REPO]

    def test_exact_weights_with_both_modes(self):
        self.assertEqual(len(self.entries), 2)
        self.assertEqual({e['quantization'] for e in self.entries}, set(WEIGHTS))
        for entry in self.entries:
            validate_entry(entry)
            self.assertEqual(entry['revision'], REVISION)
            self.assertEqual(entry['modelType'], 'nanbeige')
            self.assertTrue(entry['builtIn'])
            self.assertTrue(entry['installable'])
            self.assertEqual(entry['runtime']['adapter'], 'gguf')
            self.assertFalse(entry['runtime']['inferenceVerified'])
            self.assertEqual(engine_for(entry), 'lfm3-cpu-v1')
            pin, = entry['files']
            self.assertEqual((pin['bytes'], pin['sha256']), WEIGHTS[entry['quantization']])
            self.assertTrue(pin['pinned'])
            self.assertEqual(pin['role'], 'model')
            self.assertEqual(entry['publishedContextTokens'], 524288)
            self.assertEqual([(m['id'], m['supported'], m['contextTokens']) for m in mode_availability(entry)],
                             [('native', True, 32768), ('echo', True, 32768)])

    def test_runtime_plan_preserves_weights_in_native_and_echo_and_gpu_selection(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for entry in self.entries:
                entry = {**entry, 'localDirectory': str(root / 'models/hub' / entry['id'])}
                with patch('managed_engines.cuda_driver_version', return_value=12080):
                    native = runtime_plan({**entry, 'operatingMode': 'native'}, root, root / 'resources')
                    echo = runtime_plan({**entry, 'operatingMode': 'echo'}, root, root / 'resources')
                self.assertEqual(native['publisherEngine'], 'lfm3-cuda12-v1')
                self.assertEqual(native['runtimeBackend'], 'cuda')
                self.assertEqual(native['command'], echo['command'])
                self.assertEqual(native['operatingMode'], 'native')
                self.assertEqual(echo['operatingMode'], 'echo')
                cpu = runtime_plan({**entry, 'operatingMode': 'native'}, root, root / 'resources', prefer_gpu=False)
                self.assertEqual(cpu['publisherEngine'], 'lfm3-cpu-v1')
                self.assertEqual(cpu['runtimeBackend'], 'cpu')
                self.assertEqual(cpu['context'], 32768)
