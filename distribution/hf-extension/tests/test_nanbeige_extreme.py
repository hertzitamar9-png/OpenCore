"""Regression tests for the pinned Nanbeige Extreme packages."""
import hashlib
from pathlib import Path
from io import BytesIO
import json
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch
from hf_download import Downloader, validate_entry
from hf_continuum import catalog_entry as continuum_catalog_entry
import hf_nanbeige_extreme as extreme
from managed_engines import definition, engine_for
from hf_runtime import CHECKPOINT_PREFIX, CHECKPOINT_PROMPT, RuntimeManager, restore_native_checkpoint, runtime_plan
from hf_bridge import _engine_demand

class ExtremeTests(unittest.TestCase):
    def test_native_compaction_keeps_the_active_task_and_completed_tools_without_model_inference(self):
        entry = dict(extreme.catalog_entry(), operatingMode='native')
        task = {'role': 'user', 'content': 'Update app.html and keep keyboard support.'}
        call = {'role': 'assistant', 'content': '', 'tool_calls': [
            {'id': 'run-1', 'type': 'function', 'function': {'name': 'dev', 'arguments': '{"path":"app.html"}'}}]}
        result = {'role': 'tool', 'tool_call_id': 'run-1', 'content': 'Edited app.html and passed the keyboard check.'}
        pending = {'role': 'assistant', 'tool_calls': [
            {'id': 'run-2', 'function': {'name': 'dev', 'arguments': '{"path":"unfinished'}}]}
        request = {'messages': [task, call, result, pending, {'role': 'user', 'content': CHECKPOINT_PROMPT}]}
        with tempfile.TemporaryDirectory() as directory:
            runtime = RuntimeManager(Path(directory), Path(directory))
            runtime.set_context(entry['id'], 'active-chat', 'active-request')
            with patch.object(runtime, 'prepare', side_effect=AssertionError('Compaction tried to load the model')):
                raw, mime = runtime.chat(entry, request)
                self.assertEqual(mime, 'application/json')
                content = json.loads(raw)['choices'][0]['message']['content']
                self.assertTrue(content.startswith(CHECKPOINT_PREFIX))
                wrapped = {'role': 'system', 'content': 'Compacted prior conversation state:\n' + content}
                self.assertEqual(restore_native_checkpoint([wrapped], 'active-chat'), [task, call, result])
                self.assertEqual(restore_native_checkpoint([wrapped], 'another-chat'), [])
                raw, mime = runtime.chat(entry, {'messages': [wrapped, request['messages'][-1]], 'stream': True})
                self.assertEqual(mime, 'text/event-stream')
                chunks = list(raw)
                again = json.loads(chunks[0][len('data: '):])['choices'][0]['delta']['content']
                self.assertEqual(again, content)
                self.assertEqual(chunks[-1], b'data: [DONE]\n\n')

    def test_native_budget_keeps_workspace_and_external_tools_with_original_names(self):
        with tempfile.TemporaryDirectory() as directory:
            runtime = RuntimeManager(Path(directory), Path(directory))
            names = ['ocns_13_mcp__opencore_dev', 'ocns_15_mcp__cua_driver_click', 'external_tool']
            tools = [{'type': 'function', 'function': {'name': name, 'description': 'Long. ' * 1000}}
                     for name in names]
            body = {'messages': [{'role': 'user', 'content': 'Build the game'}], 'tools': tools, 'max_tokens': 8192,
                    'reasoning_budget_tokens': -1, 'reasoning_min_tokens': 2048}

            def request(url, payload, *_args, **_kwargs):
                if url.endswith('/apply-template'):
                    return BytesIO(json.dumps({'prompt': json.dumps(payload)}).encode())
                token_count = 7700 if names[1] in payload['content'] else 4200
                return BytesIO(json.dumps({'tokens': [0] * token_count}).encode())

            with patch.object(runtime, '_request', side_effect=request):
                fitted = runtime._fit_nanbeige_native(body, {'url': 'http://localhost', 'key': 'test'}, 8192)
            self.assertEqual([tool['function']['name'] for tool in fitted['tools']], [names[0], names[2]])
            self.assertEqual(fitted['tools'][1], tools[2])
            self.assertEqual(fitted['messages'], body['messages'])
            self.assertEqual(fitted['max_tokens'], 8192 - 4200 - 32)
            self.assertEqual(fitted['reasoning_budget_tokens'], 512)
            self.assertEqual(fitted['reasoning_min_tokens'], 512)

    def test_native_budget_can_shorten_a_tool_result_without_losing_the_call(self):
        with tempfile.TemporaryDirectory() as directory:
            runtime = RuntimeManager(Path(directory), Path(directory))
            user = {'role': 'user', 'content': 'Build the game'}
            call = {'role': 'assistant', 'tool_calls': [
                {'id': 'call-1', 'function': {'name': 'dev', 'arguments': '{}'}}]}
            incomplete = {'role': 'assistant', 'tool_calls': [
                {'id': 'call-0', 'function': {'name': 'dev', 'arguments': '{"path":"'}}]}
            rejected = {'role': 'tool', 'tool_call_id': 'call-0', 'content': 'Invalid arguments'}
            result = {'role': 'tool', 'tool_call_id': 'call-1', 'content': 'start ' + 'detail ' * 1500 + 'end'}

            def request(url, payload, *_args, **_kwargs):
                if url.endswith('/apply-template'):
                    return BytesIO(json.dumps({'prompt': json.dumps(payload['messages'])}).encode())
                token_count = 9000 if len(json.loads(payload['content'])[-1]['content']) > 3000 else 5700
                return BytesIO(json.dumps({'tokens': [0] * token_count}).encode())

            with patch.object(runtime, '_request', side_effect=request):
                fitted = runtime._fit_nanbeige_native({'messages': [user, incomplete, rejected, call, result]},
                                                      {'url': 'http://localhost', 'key': 'test'}, 8192)
            self.assertEqual(fitted['messages'][:2], [user, call])
            self.assertEqual(fitted['messages'][2]['tool_call_id'], 'call-1')
            self.assertTrue(fitted['messages'][2]['content'].startswith('start '))
            self.assertTrue(fitted['messages'][2]['content'].endswith('end'))
            self.assertGreater(fitted['max_tokens'], 2048)

    def test_native_chat_moves_late_system_roles_before_the_user_and_keeps_tools(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            runtime = RuntimeManager(root, root)
            entry = dict(extreme.catalog_entry(), operatingMode='native')
            runtime._active = {'id': entry['id'], 'mode': 'native', 'proof': {'contextTokens': 8192},
                               'url': 'http://localhost', 'key': 'test'}
            tools = [{'type': 'function', 'function': {'name': 'dev'}}]
            messages = [{'role': 'user', 'content': 'Build the game'}, {'role': 'developer', 'content': 'Keep the score'}]
            response = Mock()
            response.readline.return_value = b''
            with patch.object(runtime, '_request', return_value=response) as request, patch.object(
                    runtime, '_fit_nanbeige_native', side_effect=lambda body, *_: body):
                # Keep the runtime's normal streaming cleanup with a real context manager.
                response.__enter__ = lambda self: self
                response.__exit__ = lambda *_: None
                stream, _ = runtime.chat(entry, {'messages': messages, 'tools': tools, 'stream': True})
                self.assertEqual(list(stream), [])
            body = request.call_args.args[1]
            self.assertEqual([message['role'] for message in body['messages']], ['system', 'user'])
            self.assertIn('Keep the score', body['messages'][0]['content'])
            self.assertEqual(body['messages'][1], messages[0])
            self.assertEqual(body['tools'], tools)
            self.assertEqual(body['reasoning_format'], 'deepseek')

    def test_native_chat_retries_reasoning_only_length_finish_once(self):
        with tempfile.TemporaryDirectory() as directory:
            runtime = RuntimeManager(Path(directory), Path(directory))
            entry = dict(extreme.catalog_entry(), operatingMode='native')
            runtime._active = {'id': entry['id'], 'mode': 'native', 'proof': {'contextTokens': 8192},
                               'url': 'http://localhost', 'key': 'test'}
            runtime._context = {'modelId': entry['id'], 'conversationId': 'test-chat'}
            part = b'data: {"choices":[{"delta":{"reasoning_content":"Planning"},"finish_reason":null}]}\n'
            end = b'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n'
            body = {'messages': [{'role': 'user', 'content': 'Build the game'}], 'stream': True,
                    'tools': [{'type': 'function', 'function': {'name': 'dev'}}]}
            with patch.object(runtime, '_request', side_effect=lambda *_args, **_kwargs: BytesIO(part + end)) as request, \
                    patch.object(runtime, '_fit_nanbeige_native', side_effect=lambda body, *_: body):
                for _ in range(3):
                    stream, _ = runtime.chat(entry, body)
                    list(stream)
            requests = [call.args[1] for call in request.call_args_list]
            self.assertNotIn('chat_template_kwargs', requests[0])
            self.assertEqual(requests[1]['chat_template_kwargs'], {'enable_thinking': False})
            self.assertEqual(requests[1]['reasoning_budget_tokens'], 0)
            self.assertNotIn('chat_template_kwargs', requests[2])

    def test_catalog_and_source_pins(self):
        entry=validate_entry(extreme.catalog_entry())
        self.assertEqual(entry["id"],extreme.IDENTITY)
        self.assertEqual(entry["files"][0]["sha256"],extreme.TARGET_SHA)
        self.assertEqual(entry["files"][1]["sha256"],extreme.DRAFT_SHA)
        for source in extreme.sources():validate_entry(source)
        self.assertEqual(engine_for(entry),extreme.ENGINE)
        self.assertEqual(_engine_demand(entry,[],None),
                         {"engine:"+extreme.ENGINE,"engine:"+extreme.LIBS})
        self.assertIn("/b12732/",definition(extreme.ENGINE)["url"])
        self.assertIn("/b12503/",definition(extreme.LIBS)["url"])
        self.assertEqual(definition(extreme.ENGINE)["sha256"],
                         "2eb1f3cc20a0e4e493bfad32c7f733c6e8ec769cdfbaf28d8586da9c76dcb3eb")
        bad=dict(entry,revision="0"*40)
        with self.assertRaises(ValueError):extreme.check_entry(bad)
    def test_plan_keeps_q8_weights_with_mode_specific_context(self):
        with tempfile.TemporaryDirectory() as t, patch("managed_engines.cuda_driver_version", return_value=13040), \
                patch("hf_runtime._available_memory", return_value=16 * 1024 ** 3):
            root=Path(t)
            entry=extreme.catalog_entry()
            entry["localDirectory"]=str(root/"models/hub"/extreme.IDENTITY)
            for mode in ("native","echo"):
                entry["operatingMode"]=mode
                plan=runtime_plan(entry,root,root)
                cmd=plan["command"]
                self.assertEqual(plan["publisherEngine"],extreme.ENGINE)
                self.assertEqual(plan["cudaLibraryId"],extreme.LIBS)
                self.assertEqual(Path(cmd[cmd.index("-m")+1]).resolve(),(Path(entry["localDirectory"])/extreme.TARGET).resolve())
                if mode == "native":
                    self.assertEqual(plan["context"], 262144)
                    self.assertEqual(plan["requestedContextTokens"], 262144)
                    self.assertTrue(plan["exactContext"])
                    self.assertEqual(cmd[cmd.index("-ctk") + 1], "q4_0")
                    self.assertEqual(cmd[cmd.index("-ctv") + 1], "q4_0")
                    self.assertEqual(cmd[cmd.index("--fit") + 1], "on")
                    self.assertNotIn("-md", cmd)
                else:
                    self.assertEqual(plan["context"], 8192)
                    self.assertEqual(Path(cmd[cmd.index("-md")+1]).resolve(),(Path(entry["localDirectory"])/extreme.DRAFT).resolve())
                    self.assertEqual(cmd[cmd.index("--spec-draft-n-max")+1],"7")
                    self.assertEqual(cmd[cmd.index("--spec-type")+1],"ngram-simple,draft-dspark")
                    self.assertIn("--backend-sampling",cmd)
                self.assertIn("--no-context-shift",cmd)
            with patch("hf_runtime._available_memory", return_value=5 * 1024 ** 3):
                with self.assertRaisesRegex(ValueError, "12 GiB"):
                    runtime_plan(dict(entry, operatingMode="native"), root, root)
            with self.assertRaises(ValueError):runtime_plan(entry,root,root,backend_override="cpu")

    def test_original_profile_uses_the_published_q8_bytes(self):
        entry = validate_entry(extreme.original_catalog_entry())
        source = continuum_catalog_entry()["files"][0]
        self.assertNotEqual(entry["id"], extreme.IDENTITY)
        self.assertEqual(entry["files"][0]["filename"], source["filename"])
        self.assertEqual(entry["files"][0]["sha256"], source["sha256"])
        self.assertEqual(entry["files"][0]["bytes"], source["bytes"])
        self.assertEqual(engine_for(entry), extreme.ENGINE)
        self.assertEqual(_engine_demand(entry, [], None), {"engine:" + extreme.ENGINE, "engine:" + extreme.LIBS})
        with tempfile.TemporaryDirectory() as t, patch("managed_engines.cuda_driver_version", return_value=13040):
            root = Path(t)
            entry["localDirectory"] = str(root / "models" / "hub" / entry["id"])
            for mode in ("native", "echo"):
                entry["operatingMode"] = mode
                plan = runtime_plan(entry, root, root)
                command = plan["command"]
                self.assertEqual(plan["context"], 8192)
                self.assertEqual(Path(command[command.index("-m") + 1]).name, source["filename"])
                self.assertEqual(Path(command[command.index("-md") + 1]).name, entry["files"][1]["filename"])
                self.assertEqual(command[command.index("--spec-type") + 1], "draft-dspark")
            changed = dict(entry, files=extreme.catalog_entry()["files"])
            with self.assertRaises(ValueError):
                runtime_plan(changed, root, root)

    def test_original_install_stages_exact_files_and_leaves_source_intact(self):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            fixture = extreme.original_catalog_entry()
            sources = extreme.original_sources()
            files = []
            for source, pin in zip(sources, fixture["files"]):
                content = ("verified " + pin["role"]).encode()
                digest = hashlib.sha256(content).hexdigest()
                source_pin = dict(source["files"][0], bytes=len(content), sha256=digest)
                source.update(files=[source_pin], bytes=len(content))
                fixture_pin = dict(pin, bytes=len(content), sha256=digest)
                source_path = root / "models" / "hub" / source["id"] / pin["filename"]
                source_path.parent.mkdir(parents=True, exist_ok=True)
                source_path.write_bytes(content)
                files.append(fixture_pin)
            fixture.update(files=files, bytes=sum(pin["bytes"] for pin in files))
            downloader = Downloader(root, Mock())
            pause = threading.Event()
            with patch.object(extreme, "original_sources", return_value=sources), patch.object(
                extreme, "original_catalog_entry", return_value=fixture
            ), patch.object(extreme, "reconstruct") as reconstruct:
                receipt = extreme.install(fixture, downloader, pause, lambda _: None)
                reconstruct.assert_not_called()
            self.assertEqual(receipt["revision"], fixture["revision"])
            self.assertEqual(receipt["id"], fixture["id"])
            for source, installed in zip(sources, receipt["files"]):
                previous = root / "models" / "hub" / source["id"] / installed["filename"]
                self.assertTrue(previous.samefile(Path(installed["localPath"])))
                self.assertEqual(hashlib.sha256(previous.read_bytes()).hexdigest(), installed["actualSha256"])

    def test_reconstruct_rejects_wrong_base_without_creating_output(self):
        with tempfile.TemporaryDirectory() as t:
            a,b=Path(t)/"wrong.gguf",Path(t)/"derived.gguf"
            a.write_bytes(b"not a model")
            with self.assertRaises(ValueError):extreme.reconstruct(a,b,threading.Event())
            self.assertFalse(b.exists())
            self.assertEqual(a.read_bytes(),b"not a model")
