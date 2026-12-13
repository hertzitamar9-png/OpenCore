"""PC-side VibeVoice meeting jobs. Only the paired bridge accepts uploads."""
import base64
import binascii
import json
import math
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import threading
import time
import wave
from io import BytesIO
from xml.sax.saxutils import escape
from zipfile import ZipFile, ZIP_DEFLATED

from hf_download import atomic_json

MODELS = {
    'nf4': ('VibeVoice-ASR · 4-bit NF4 (recommended)', 'Dubedo/VibeVoice-ASR-HF-NF4'),
    'int8': ('VibeVoice-ASR · 8-bit (quantized at load)', 'microsoft/VibeVoice-ASR-HF'),
    'nf4-microsoft': ('VibeVoice-ASR · 4-bit (quantized at load)', 'microsoft/VibeVoice-ASR-HF'),
    'bf16': ('VibeVoice-ASR · BF16', 'microsoft/VibeVoice-ASR-HF'),
}
REVISIONS = {
    'microsoft/VibeVoice-ASR-HF': 'f22241c2062b3b25272bf117397e03d73381037a',
    'Dubedo/VibeVoice-ASR-HF-NF4': '289d51eeddb2f089f6478da4c0ace7d078a69596',
}
MAX_UPLOAD = 1024 * 1024 * 1024
PART_BYTES = 512 * 1024
PART_SECONDS = 180
RUNNING = ('preparing', 'loading', 'transcribing')


def process_alive(pid):
    """True when a process with this id is running. Never signals the process."""
    if type(pid) is not int or pid <= 0:
        return False
    if os.name == 'nt':
        import ctypes
        kernel = ctypes.windll.kernel32
        handle = kernel.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            return False
        try:
            code = ctypes.c_ulong()
            return bool(kernel.GetExitCodeProcess(handle, ctypes.byref(code))) and code.value == 259  # STILL_ACTIVE
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def worker_alive(folder):
    """A worker keeps running when OpenCore restarts; its pid file says so."""
    try:
        return process_alive(int((Path(folder) / 'worker.pid').read_text(encoding='ascii')))
    except (OSError, ValueError):
        return False


class MeetingJobs:
    def __init__(self, root):
        self.root = Path(root) / 'speech' / 'meetings'
        self.device_only = Path(root) / 'runtime-setup' / 'device-only'
        self.lock = threading.Lock()
        self.worker = None
        self.worker_folder = None

    def options(self):
        return {'models': [{'id': key, 'label': label, 'repository': repo}
                           for key, (label, repo) in MODELS.items()]}

    def active(self):
        """The meeting whose transcription is really running, even one started
        before OpenCore restarted. None when nothing is running."""
        if self.worker and self.worker.is_alive() and self.worker_folder:
            return self.worker_folder.name
        for pid_file in sorted(self.root.glob('*/worker.pid')):
            if re.fullmatch(r'[0-9a-f]{48}', pid_file.parent.name) and worker_alive(pid_file.parent):
                return pid_file.parent.name
        return None

    def handle(self, action, body):
        with self.lock:
            if action == 'active':
                return {'id': self.active()}
            if action == 'begin':
                if self.active():
                    raise ValueError('Another meeting is processing on the PC. OpenCore shows its progress here.')
                size = body.get('size')
                variant = body.get('model')
                if not isinstance(variant, str) or variant not in MODELS:
                    raise ValueError('Choose a supported VibeVoice model')
                if type(size) is not int or not 0 < size <= MAX_UPLOAD:
                    raise ValueError('Choose an audio file up to 1 GiB')
                identity = secrets.token_hex(24)
                folder = self.root / identity
                folder.mkdir(parents=True)
                atomic_json(folder / 'state.json', {'phase': 'uploading', 'size': size, 'model': variant})
                return {'id': identity}
            identity = body.get('id')
            if not isinstance(identity, str) or not re.fullmatch(r'[0-9a-f]{48}', identity):
                raise ValueError('Invalid meeting job')
            folder = self.root / identity
            receipt = folder / 'state.json'
            if not receipt.is_file():
                raise ValueError('Meeting job not found')
            state = json.loads(receipt.read_text(encoding='utf-8'))
            if action == 'docx':
                if state['phase'] != 'complete':
                    raise ValueError('Wait for the transcript to finish')
                return {'data': base64.b64encode(docx(state['text'])).decode('ascii')}
            if action == 'status':
                if state['phase'] in RUNNING and not (self.worker and self.worker.is_alive()) and not worker_alive(folder):
                    state.update(phase='failed', error='OpenCore restarted before this meeting finished.')
                    atomic_json(receipt, state)
                return state
            if state['phase'] != 'uploading' and not (action == 'start' and state['phase'] == 'failed'):
                raise ValueError('This upload has already finished')
            source = folder / 'recording'
            offset = source.stat().st_size if source.exists() else 0
            if action == 'append':
                raw = body.get('data')
                if not isinstance(raw, str) or len(raw) > ((PART_BYTES + 2) // 3) * 4:
                    raise ValueError('Invalid upload part')
                try:
                    data = base64.b64decode(raw, validate=True)
                except (ValueError, binascii.Error):
                    raise ValueError('Invalid upload encoding') from None
                position = body.get('offset')
                if type(position) is not int or position < 0 or not data or len(data) > PART_BYTES:
                    raise ValueError('Invalid upload part')
                if position < offset and position + len(data) <= offset:
                    with source.open('rb') as stream:
                        stream.seek(position)
                        if stream.read(len(data)) == data:
                            return {'offset': offset}
                if position != offset or offset + len(data) > state['size']:
                    raise ValueError('Upload part is out of order')
                with source.open('ab') as stream:
                    stream.write(data)
                return {'offset': offset + len(data)}
            if action != 'start' or offset != state['size']:
                raise ValueError('Upload is incomplete')
            if self.active():
                raise ValueError('Another meeting is processing on the PC. Try again when it finishes.')
            state = {key: state[key] for key in ('size', 'model')}
            atomic_json(receipt, {**state, 'phase': 'preparing'})
            self.worker_folder = folder
            self.worker = threading.Thread(target=self.run, args=(folder, state), daemon=True)
            self.worker.start()
            return {'phase': 'preparing'}

    def run(self, folder, state):
        receipt = folder / 'state.json'
        try:
            env = self.root / 'runtime'
            python = env / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
            subprocess_options = {'creationflags': getattr(subprocess, 'CREATE_NO_WINDOW', 0),
                                  'env': {**os.environ, 'PYTHONUTF8': '1', 'HF_HUB_DISABLE_TELEMETRY': '1', 'DO_NOT_TRACK': '1'}}
            base = getattr(sys, '_base_executable', None) or sys.executable
            with (folder / 'worker.log').open('ab') as log:
                options = {**subprocess_options, 'stdout': log, 'stderr': log, 'check': True}
                if self.device_only.is_file() and not (env / 'ready').is_file():
                    atomic_json(receipt, {**state, 'phase': 'failed', 'error': 'The local VibeVoice runtime is not installed. Device-only mode blocks dependency downloads.'})
                    return
                if not (env / 'ready').is_file():
                    subprocess.run([base, '-m', 'venv', str(env)], **options)
                    pip = [str(python), '-m', 'pip', '--timeout', '120', '--retries', '8', 'install', '--only-binary=:all:', '--no-cache-dir', '--no-input']
                    subprocess.run(pip + ['pip==26.1.2'], **options)
                    pip += ['--resume-retries', '8']
                    subprocess.run(pip + ['torch==2.10.0', '--index-url', 'https://download.pytorch.org/whl/cu128'], **options)
                    subprocess.run(pip + ['transformers==5.24.1', 'accelerate', 'bitsandbytes==0.51.0', 'imageio-ffmpeg'], **options)
                    (env / 'ready').touch()
                subprocess.run([str(python), str(Path(__file__).resolve()), str(folder)], **options)
        except Exception:
            if json.loads(receipt.read_text(encoding='utf-8')).get('phase') == 'failed':
                return
            atomic_json(receipt, {**state, 'phase': 'failed',
                                  'error': 'VibeVoice could not finish on the PC. See worker.log in the meeting job folder.'})


def docx(text):
    namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    paragraphs = ''.join(f'<w:p><w:pPr><w:bidi/></w:pPr><w:r><w:t xml:space="preserve">{escape(line)}</w:t></w:r></w:p>'
                         for line in re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', text).splitlines())
    output = BytesIO()
    with ZipFile(output, 'w', ZIP_DEFLATED) as archive:
        archive.writestr('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        archive.writestr('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        archive.writestr('word/document.xml', f'<w:document xmlns:w="{namespace}"><w:body>{paragraphs}</w:body></w:document>')
    return output.getvalue()


def stamp(seconds):
    ms = round(seconds * 1000)
    hours, ms = divmod(ms, 3600000)
    minutes, ms = divmod(ms, 60000)
    seconds, ms = divmod(ms, 1000)
    return f'{hours:02}:{minutes:02}:{seconds:02}.{ms:03}'


def seconds_or(value, fallback):
    try:
        value = float(value)
    except (TypeError, ValueError):
        return fallback
    return value if math.isfinite(value) and value >= 0 else fallback


def format_part(rows, index, length, raw=''):
    """Format one part. Rows the model returns without a speaker, timestamp or
    in an unexpected shape are kept rather than failing the whole meeting."""
    offset = index * PART_SECONDS
    if isinstance(rows, dict):
        rows = [rows]
    if not isinstance(rows, list):
        rows = []
    transcript = []
    for row in rows:
        if not isinstance(row, dict):
            row = {'Content': row}
        content = str(row.get('Content') or row.get('Text') or '').strip()
        if not content:
            continue
        start = min(seconds_or(row.get('Start'), 0.0), length)
        end = min(max(seconds_or(row.get('End'), length), start), length)
        speaker = row.get('Speaker')
        label = f'Part {index + 1}' + ('' if speaker in (None, '') else f', speaker {speaker}')
        transcript.append(f'[{stamp(offset + start)}–{stamp(offset + end)}] {label}: {content}')
    if not transcript and str(raw).strip():
        transcript.append(f'[{stamp(offset)}–{stamp(offset + length)}] Part {index + 1}: {str(raw).strip()}')
    return transcript


def transcribe(folder):
    import imageio_ffmpeg
    from huggingface_hub import snapshot_download
    from huggingface_hub.errors import LocalEntryNotFoundError
    import numpy as np
    import torch
    from transformers import AutoConfig, AutoProcessor, BitsAndBytesConfig, VibeVoiceAsrForConditionalGeneration

    receipt = folder / 'state.json'
    state = json.loads(receipt.read_text(encoding='utf-8'))
    variant = state['model']
    repo = MODELS[variant][1]
    if not torch.cuda.is_available():
        raise RuntimeError('VibeVoice needs a CUDA-capable NVIDIA GPU for this runtime')
    parts = folder / 'parts'
    parts.mkdir(exist_ok=True)
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-nostdin', '-y', '-v', 'error', '-xerror',
                    '-protocol_whitelist', 'file', '-format_whitelist', 'wav,mp3,flac,ogg,mov,matroska,webm,aac,aiff,amr,asf', '-i', str(folder / 'recording'), '-t', '21601', '-map', '0:a:0',
                    '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le', '-f', 'segment',
                    '-segment_time', str(PART_SECONDS), str(parts / '%04d.wav')], check=True)
    chunks = sorted(parts.glob('*.wav'))
    if not 1 <= len(chunks) <= 120:
        raise ValueError('Use a recording with up to six hours of audio')
    atomic_json(receipt, {**state, 'phase': 'loading', 'total': len(chunks)})
    cache = str(folder.parent / 'models')
    device_only = (folder.parents[2] / 'runtime-setup' / 'device-only').is_file()
    model_files = ['*.json', '*.safetensors', '*.jinja', '*.txt']
    snapshot_args = dict(cache_dir=cache, revision=REVISIONS[repo], allow_patterns=model_files, token=False)
    try:
        snapshot = snapshot_download(repo, local_files_only=True, **snapshot_args)
        if not (Path(snapshot) / 'config.json').is_file() or not any(Path(snapshot).glob('*.safetensors')):
            raise LocalEntryNotFoundError('The model files are missing')
    except LocalEntryNotFoundError:
        if device_only:
            raise RuntimeError('This model is not cached on the PC. Device-only mode blocks model downloads.') from None
        snapshot = snapshot_download(repo, **snapshot_args)
    skip = ['model.acoustic_tokenizer_encoder', 'model.semantic_tokenizer_encoder',
            'model.multi_modal_projector', 'lm_head']
    processor = AutoProcessor.from_pretrained(snapshot, local_files_only=True)
    kwargs = {'dtype': torch.bfloat16, 'device_map': {'': 0}, 'local_files_only': True}
    if variant == 'int8':
        kwargs['quantization_config'] = BitsAndBytesConfig(load_in_8bit=True, llm_int8_skip_modules=skip)
    if variant == 'nf4':
        config = AutoConfig.from_pretrained(snapshot, local_files_only=True)
        # This pinned checkpoint also stores four projector matrices as NF4.
        # Preserve them as quantized while loading its unquantized encoders and head.
        config.quantization_config['llm_int8_skip_modules'] = [
            name for name in skip if name != 'model.multi_modal_projector'
        ]
        kwargs['config'] = config
    if variant == 'nf4-microsoft':
        kwargs['quantization_config'] = BitsAndBytesConfig(
            load_in_4bit=True, bnb_4bit_quant_type='nf4', bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=torch.bfloat16, llm_int8_skip_modules=skip)
    free, _ = torch.cuda.mem_get_info()
    minimum_gib = {'nf4': 7.5, 'nf4-microsoft': 7.5, 'int8': 10, 'bf16': 18}[variant]
    if free < minimum_gib * 1024**3:
        raise RuntimeError(f'Only {free / 1024**3:.1f} GB of GPU memory is free. Close GPU-heavy apps and retry with 4-bit NF4.')
    model = VibeVoiceAsrForConditionalGeneration.from_pretrained(snapshot, **kwargs).eval()
    lines = []
    for index, chunk in enumerate(chunks):
        done = chunk.with_suffix('.txt')
        if done.is_file():  # finished before a retry: do not transcribe this part again
            lines.extend(line for line in done.read_text(encoding='utf-8').splitlines() if line)
            chunk.unlink()
            continue
        atomic_json(receipt, {**state, 'phase': 'transcribing', 'part': index + 1, 'total': len(chunks)})
        with wave.open(str(chunk)) as wav:
            length = wav.getnframes() / wav.getframerate()
            samples = np.frombuffer(wav.readframes(wav.getnframes()), dtype='<i2').astype(np.float32) / 32768.0
        inputs = processor.apply_transcription_request(audio=samples).to(model.device, model.dtype)
        with torch.inference_mode():
            output = model.generate(**inputs, max_new_tokens=4096, do_sample=False)
        generated = output[:, inputs['input_ids'].shape[1]:]
        raw = processor.decode(generated, skip_special_tokens=True)[0]
        try:
            rows = processor.decode(generated, return_format='parsed')[0]
        except Exception:
            rows = []
        part_lines = format_part(rows, index, length, raw)
        done.write_text('\n'.join(part_lines), encoding='utf-8')
        lines.extend(part_lines)
        chunk.unlink()
    atomic_json(receipt, {**state, 'phase': 'complete', 'text': '\n'.join(lines), 'total': len(chunks)})




def opencore_running():
    """True while the OpenCore app is running (always True off Windows)."""
    if os.name != "nt":
        return True
    import ctypes
    from ctypes import wintypes

    class Entry(ctypes.Structure):
        _fields_ = [("dwSize", wintypes.DWORD), ("cntUsage", wintypes.DWORD), ("th32ProcessID", wintypes.DWORD),
                    ("th32DefaultHeapID", ctypes.c_size_t), ("th32ModuleID", wintypes.DWORD),
                    ("cntThreads", wintypes.DWORD), ("th32ParentProcessID", wintypes.DWORD),
                    ("pcPriClassBase", ctypes.c_long), ("dwFlags", wintypes.DWORD), ("szExeFile", ctypes.c_wchar * 260)]

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    kernel.CreateToolhelp32Snapshot.argtypes = (wintypes.DWORD, wintypes.DWORD)
    kernel.Process32FirstW.argtypes = kernel.Process32NextW.argtypes = (wintypes.HANDLE, ctypes.POINTER(Entry))
    kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
    snapshot = kernel.CreateToolhelp32Snapshot(0x2, 0)
    if not snapshot or snapshot == ctypes.c_void_p(-1).value:
        return True
    try:
        entry = Entry()
        entry.dwSize = ctypes.sizeof(Entry)
        found = kernel.Process32FirstW(snapshot, ctypes.byref(entry))
        while found:
            if entry.szExeFile.lower() == "opencore.exe":
                return True
            found = kernel.Process32NextW(snapshot, ctypes.byref(entry))
        return False
    finally:
        kernel.CloseHandle(snapshot)


def watch_opencore(on_closed, grace_seconds, poll_seconds=5, running=opencore_running):
    """Call on_closed once OpenCore has been closed for grace_seconds.

    Started outside OpenCore (tests, a manual run) there is nothing to follow.
    """
    if not running():
        return None
    def follow():
        closed_since = None
        while True:
            time.sleep(poll_seconds)
            if running():
                closed_since = None
                continue
            closed_since = closed_since or time.monotonic()
            if time.monotonic() - closed_since >= grace_seconds:
                on_closed()
                return
    thread = threading.Thread(target=follow, daemon=True, name="opencore-watchdog")
    thread.start()
    return thread


if __name__ == '__main__':
    job_folder = Path(sys.argv[1])
    pid_file = job_folder / 'worker.pid'
    pid_file.write_text(str(os.getpid()), encoding='ascii')

    def closed():
        # OpenCore was closed (not just restarted for an update): stop the model.
        try:
            state_file = job_folder / 'state.json'
            state = json.loads(state_file.read_text(encoding='utf-8'))
            atomic_json(state_file, {**state, 'phase': 'failed',
                                     'error': 'OpenCore was closed, so the transcription stopped. Choose Retry to continue from the last finished part.'})
        finally:
            pid_file.unlink(missing_ok=True)
            os._exit(3)
    # An update restart reopens OpenCore within seconds; a close does not.
    watch_opencore(closed, grace_seconds=120)
    try:
        transcribe(job_folder)
    except Exception as error:
        if isinstance(error, (ValueError, RuntimeError, AssertionError)):
            detail = str(error) or 'The installed VibeVoice checkpoint could not initialize. See worker.log.'
            if 'out of memory' in detail.lower() or 'dispatched on the CPU' in detail:
                detail = 'There is not enough free GPU memory. Close GPU-heavy apps and retry with 4-bit NF4.'
            elif 'ignore_mismatched_sizes' in detail:
                detail = 'The VibeVoice weights do not match this runtime. See worker.log for the model loading report.'
            elif len(detail) > 500:
                detail = 'VibeVoice could not finish. See worker.log in the meeting job folder.'
            state_file = job_folder / 'state.json'
            state = json.loads(state_file.read_text(encoding='utf-8'))
            atomic_json(state_file, {**state, 'phase': 'failed', 'error': detail})
        raise
    finally:
        pid_file.unlink(missing_ok=True)
