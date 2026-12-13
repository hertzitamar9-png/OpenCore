"""OpenCore host for the existing YuE installation; no model or environment copy.

Cancellation is acknowledged separately from worker cleanup so the UI responds
immediately without permitting a second model to take the GPU prematurely.
"""
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, urlopen

HOST_VERSION = 1

# ACE Music V1 Flash runs as its own local service. The YuE2 workspace lists it
# as one more song model and sends its songs there, saving each take as
# take*/audio.flac exactly like YuE2, so history, playback and the phone match.
ACE_MODEL = "ace-music"
ACE_LABEL = "ACE Music V1 Flash"
ACE_PORT = 23765
ACE_HOST = f"http://127.0.0.1:{ACE_PORT}"
ACE_PRECISIONS = (("int8", "lm-int8"), ("int4", "lm-int4"), ("fp8", "lm-fp8"), ("mxfp8", "lm-mxfp8"), ("bf16", "lm"))
ACE_START_LIMIT = 30 * 60
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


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


def ace_folder():
    configured = os.environ.get("OPENCORE_ACE_MUSIC")
    if configured:
        return Path(configured)
    home = os.environ.get("OPENCORE_HOME") or Path(os.environ.get("USERPROFILE") or Path.home()) / "OpenCore"
    return Path(home) / "runtime-setup" / "ace-music"


def ace_precisions(folder=None):
    """Installed and verified precisions, most balanced first."""
    folder = Path(folder or ace_folder())
    models = folder / "models"
    try:
        receipt = json.loads((folder / "installed.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not (folder / "acemusic.exe").is_file() or not all(
            (models / name / "weights.safetensors").is_file() for name in ("dit", "decoder")):
        return []
    verified = set(receipt.get("folders") or [])
    return [key for key, name in ACE_PRECISIONS if name in verified and (models / name / "model.safetensors").is_file()]


def ace_env(folder):
    env = dict(os.environ, ACEMUSIC_HOST=ACE_HOST, ACEMUSIC_UV=str(folder / "uv.exe"),
               ACEMUSIC_RUNTIME_DIR=str(folder / "runtime"), UV_CACHE_DIR=str(folder / "uv-cache"),
               UV_PYTHON_INSTALL_DIR=str(folder / "python"),
               HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", DO_NOT_TRACK="1")
    env.pop("ACEMUSIC_PYTHON", None)
    return env


def ace_info():
    """The running service's state, or None when nothing ACE answers locally."""
    try:
        with urlopen(ACE_HOST + "/api/identity", timeout=3) as response:
            if json.loads(response.read(65536)).get("service") != "acemusic":
                return None
        with urlopen(ACE_HOST + "/api/info", timeout=5) as response:
            value = json.loads(response.read(1024 * 1024))
            return value if isinstance(value, dict) else None
    except (OSError, ValueError):
        return None


def ace_stop_service(folder=None):
    """Free the GPU: stop the ACE service if one is running."""
    folder = Path(folder or ace_folder())
    if ace_info() is None or not (folder / "acemusic.exe").is_file():
        return
    subprocess.run([str(folder / "acemusic.exe"), "service", "stop"], cwd=folder, env=ace_env(folder),
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120, creationflags=NO_WINDOW)


def ace_stop_song(info):
    """Best effort: ask the service to stop the song a cancelled take started."""
    current = (info or {}).get("current")
    identity = current.get("id") if isinstance(current, dict) else current
    if isinstance(identity, str) and identity.replace("-", "").replace("_", "").isalnum():
        try:
            urlopen(Request(ACE_HOST + f"/api/sessions/{identity}/stop", data=b"{}",
                            headers={"Content-Type": "application/json"}, method="POST"), timeout=5).close()
        except OSError:
            pass


def flac_seconds(path):
    """Song length from the FLAC STREAMINFO block (no audio libraries needed)."""
    try:
        with open(path, "rb") as stream:
            head = stream.read(42)
    except OSError:
        return 0.0
    if len(head) < 42 or head[:4] != b"fLaC":
        return 0.0
    packed = int.from_bytes(head[18:26], "big")
    rate, samples = packed >> 44, packed & ((1 << 36) - 1)
    return samples / rate if rate else 0.0


def ace_ready(job, folder):
    """Start ACE if needed and wait until its models finished warming up."""
    starter, log = None, None
    if ace_info() is None:
        precision = ace_precisions(folder)[0]
        job.update(stage=f"Starting ACE Music ({precision.upper()}). The first start takes a few minutes.",
                   done=0, total=0, unit="")
        log = open(folder / "service.log", "ab")
        starter = subprocess.Popen([str(folder / "acemusic.exe"), "service", "start", "--port", str(ACE_PORT),
                                    "--models", str(folder / "models"), "--precision", precision],
                                   cwd=folder, env=ace_env(folder), stdout=log, stderr=log, creationflags=NO_WINDOW)
    deadline = time.monotonic() + ACE_START_LIMIT
    try:
        while True:
            if job.cancel.is_set():
                raise InterruptedError("Cancelled while ACE Music was starting")
            info = ace_info()
            readiness = str((info or {}).get("readiness") or "")
            if readiness == "ready":
                return info
            if "fail" in readiness or "error" in readiness:
                raise RuntimeError(f"ACE Music could not load its model ({readiness}). See {folder / 'service.log'}.")
            if info is not None:
                job.update(stage="ACE Music is loading its model onto the GPU. The first start takes a few minutes.")
            elif starter is not None and starter.poll() not in (None, 0):
                raise RuntimeError(f"ACE Music could not start. See {folder / 'service.log'}.")
            if time.monotonic() > deadline:
                raise TimeoutError("ACE Music did not finish loading within 30 minutes")
            time.sleep(2)
    finally:
        if log is not None:
            log.close()


def ace_takes(server, job, request, directory, manifest, manifest_path):
    if request["mode"] != "song":
        raise ValueError("ACE Music writes the whole song at once. Choose Generate song instead of Write score only.")
    folder = ace_folder()
    if not ace_precisions(folder):
        raise FileNotFoundError("Install ACE Music V1 Flash from Install models in OpenCore.")
    server.unload_model()  # YuE2 and ACE do not share the GPU
    ace_ready(job, folder)
    lyrics = "[Instrumental]" if request["instrumental"] else request["lyrics"]
    max_tokens = request["semantic_sampling"].get("max_tokens")
    duration = None if not max_tokens else max(10, min(600, round(max_tokens / 25)))
    results = []
    for index in range(request["takes"]):
        if job.cancel.is_set():
            raise InterruptedError("Cancelled")
        seed = (request["seed"] + index) % 2**31
        take_dir = directory / f"take{index + 1}-{seed}"
        take_dir.mkdir(parents=True, exist_ok=True)
        (take_dir / "lyrics.txt").write_text(lyrics, encoding="utf-8")
        output = take_dir / "audio.flac"
        command = [str(folder / "acemusic.exe"), "run", request["style"], "--lyrics-file", str(take_dir / "lyrics.txt"),
                   "--output", str(output), "--format", "flac", "--seed", str(seed), "--json", "--quiet"]
        if duration:
            command += ["--duration", str(duration)]
        job.update(take=index + 1, stage="Generating the song with ACE Music", done=0, total=0, unit="")
        with open(take_dir / "ace-result.json", "wb") as result_out, open(take_dir / "ace.log", "wb") as log:
            process = subprocess.Popen(command, cwd=folder, env=ace_env(folder), stdin=subprocess.DEVNULL,
                                       stdout=result_out, stderr=log, creationflags=NO_WINDOW)
            while process.poll() is None:
                if job.cancel.is_set():
                    process.kill()
                    ace_stop_song(ace_info())
                    raise InterruptedError("Cancelled")
                time.sleep(0.5)
        if process.returncode != 0 or not output.is_file():
            detail = (take_dir / "ace.log").read_text(encoding="utf-8", errors="replace").strip().splitlines()
            raise RuntimeError(detail[-1][:400] if detail else "ACE Music did not produce a song")
        entry = {"dir": take_dir.name, "seed": seed, "seconds": round(flac_seconds(output), 2), "abc": None,
                 "truncated": {}, "model_id": ACE_MODEL}
        results.append(entry)
        manifest.setdefault("takes", []).append(entry)
        server.write_json(manifest_path, manifest)
        job.update(results=list(results))
    manifest.update(status="done")
    server.write_json(manifest_path, manifest)
    job.update(status="done", stage="Finished", results=results)


def add_ace(server, job):
    if not hasattr(server, "MODEL_LABELS") or not hasattr(server, "_run_takes"):
        return
    server.MODEL_LABELS[ACE_MODEL] = ACE_LABEL
    original_weights = server.weights_present
    server.weights_present = lambda model=server.BASE_MODEL: (
        bool(ace_precisions()) if model == ACE_MODEL else original_weights(model))
    original_takes = server._run_takes
    def run_takes(request, directory, manifest, manifest_path):
        if request.get("model_id") == ACE_MODEL:
            return ace_takes(server, job, request, directory, manifest, manifest_path)
        if ace_info() is not None:
            job.update(stage="Stopping ACE Music to free the GPU", done=0, total=0, unit="")
            ace_stop_service()
        return original_takes(request, directory, manifest, manifest_path)
    server._run_takes = run_takes


class ManagedJob:
    def __init__(self):
        self.lock = threading.RLock()
        self.cancel = threading.Event()
        self.worker_done = threading.Event()
        self.worker_done.set()
        self._state = {"status": "idle", "worker_active": False}

    @property
    def state(self):
        return self._state

    @state.setter
    def state(self, value):
        # The publisher handler assigns the new run while holding JOB.lock.
        self._state = dict(value, worker_active=value.get("status") == "running")
        if self._state["worker_active"]:
            self.worker_done.clear()

    def snapshot(self):
        with self.lock:
            return json.loads(json.dumps(self._state))

    def begin(self, **values):
        with self.lock:
            if self._state.get("worker_active"):
                raise RuntimeError("The previous worker is still releasing resources")
            self.cancel.clear()
            self.state = dict(values, status="running")

    def update(self, **values):
        with self.lock:
            self._state.update(values)
            if self.cancel.is_set():
                self._state.update(status="cancelled", stage="Cancelled", error=None)

    def tick(self):
        with self.lock:
            if not self.cancel.is_set():
                self._state["done"] = self._state.get("done", 0) + 1

    def request_cancel(self, expected_run=None):
        with self.lock:
            if expected_run is not None and self._state.get("run") != expected_run:
                raise ValueError("Music Studio switched to a different generation; no cancellation was sent")
            if self._state.get("worker_active"):
                self.cancel.set()
                self._state.update(status="cancelled", stage="Cancelled", error=None)
            return self.snapshot()

    def finish(self, cleanup_error=None):
        with self.lock:
            self._state.update(worker_active=cleanup_error is not None, worker_finished=True)
            if cleanup_error:
                self._state.update(cleanup_error=str(cleanup_error), stage="Resource cleanup needs a retry")
                if not self.cancel.is_set():
                    self._state.update(status="error", error=f"Could not release model resources: {cleanup_error}")
            else:
                self._state.pop("cleanup_error", None)
            if self.cancel.is_set():
                self._state.update(status="cancelled", stage="Cancelled", error=None)
            self.worker_done.set()


def cancellable_sha256(path, event, chunk_bytes=1024 * 1024, checkpoint=None):
    """Retain integrity verification, checking cancellation between disk reads."""
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        while True:
            if event.is_set():
                raise InterruptedError("Cancelled during file verification")
            block = stream.read(chunk_bytes)
            if not block:
                break
            digest.update(block)
            if checkpoint:
                checkpoint()
    if event.is_set():
        raise InterruptedError("Cancelled during file verification")
    return digest.hexdigest()


def attach(server, *, install_http=True, storage_modules=None):
    """Adapt the installed publisher server without rewriting its source files."""
    server.JOB = ManagedJob()
    job = server.JOB
    if storage_modules is None:
        from yue2 import storage, pipeline
        storage_modules = [storage, pipeline]
    for module in storage_modules:
        module.sha256_file = lambda path: cancellable_sha256(path, job.cancel)

    add_ace(server, job)
    original_pipe = server.get_pipe
    def get_pipe(memory):
        if isinstance(memory, dict) and memory.get("model_id") == ACE_MODEL:
            raise ValueError("ACE Music loads its model when you generate a song.")
        if job.cancel.is_set():
            raise InterruptedError("Cancelled before model loading")
        pipe = original_pipe(memory)
        if job.cancel.is_set():
            raise InterruptedError("Cancelled during model loading")
        return pipe
    server.get_pipe = get_pipe

    def managed(worker, song=False):
        def run(*args):
            try:
                worker(*args)
            except Exception as error:
                if not job.cancel.is_set():
                    job.update(status="error", stage="Generation failed", error=f"{type(error).__name__}: {error}")
            finally:
                cleanup_error = None
                try:
                    if song or job.cancel.is_set():
                        try:
                            server.unload_model()
                        except Exception as error:
                            cleanup_error = error
                    if song and job.cancel.is_set():
                        path = args[1] / "studio.json"
                        manifest = server.read_json(path) or {}
                        manifest.update(status="cancelled")
                        manifest.pop("error", None)
                        try:
                            server.write_json(path, manifest)
                        except OSError as error:
                            job.update(manifest_error=str(error))
                finally:
                    job.finish(cleanup_error)
        return run
    server.run_job = managed(server.run_job, song=True)
    server.load_model = managed(server.load_model)

    original_info = server.info
    host_revision = hashlib.sha256(Path(__file__).read_bytes() + Path(__file__).with_name("music_index.html").read_bytes()).hexdigest()
    def info():
        return dict(original_info(), opencore_host_version=HOST_VERSION,
                    opencore_host_revision=host_revision,
                    worker_active=job.snapshot().get("worker_active", False))
    server.info = info
    original_history = server.history
    def history():
        runs = original_history()
        current = job.snapshot()
        if current.get("status") == "cancelled":
            for run in runs:
                if run.get("run") == current.get("run"):
                    run.update(status="cancelled")
                    run.pop("error", None)
        return runs
    server.history = history

    if not install_http:
        return
    original_handler = server.Handler
    start_gate = threading.Lock()
    closing = threading.Event()
    index = Path(__file__).with_name("music_index.html")
    class Handler(original_handler):
        def do_POST(self):
            path = urlparse(self.path).path
            if path == "/api/cancel":
                try:
                    length = int(self.headers.get("Content-Length") or 0)
                    if not 0 <= length <= 4096:
                        raise ValueError("Cancellation request is too large")
                    data = json.loads(self.rfile.read(length) or b"{}")
                    if not isinstance(data, dict):
                        raise ValueError("Cancellation request must be an object")
                    expected = data.get("expectedRun")
                    if expected is not None and (not isinstance(expected, str) or not expected):
                        raise ValueError("expectedRun must be a nonempty generation ID")
                except (ValueError, TypeError) as error:
                    return self.send_json({"error": str(error)}, 400)
                try:
                    return self.send_json(dict(ok=True, **job.request_cancel(expected)))
                except ValueError as error:
                    return self.send_json({"error": str(error)}, 409)
            if path == "/api/shutdown":
                closing.set()
                job.request_cancel()
                self.send_json({"ok": True})
                def shutdown():
                    with start_gate:
                        # A request admitted just before closing may still be
                        # parsing. Cancel it after admission finishes, then wait.
                        job.request_cancel()
                        job.worker_done.wait()
                        server.HTTPD.shutdown()
                threading.Thread(target=shutdown, daemon=True).start()
                return
            if path in ("/api/generate", "/api/model/load", "/api/model/unload"):
                with start_gate:
                    if closing.is_set():
                        return self.send_json({"error": "Music Studio is shutting down."}, 409)
                    if path == "/api/model/unload" and job.worker_done.is_set():
                        try:
                            server.unload_model()
                        except Exception as error:
                            job.finish(error)
                            return self.send_json({"error": str(error)}, 500)
                        job.finish()
                        return self.send_json({"ok": True})
                    if job.snapshot().get("worker_active"):
                        return self.send_json({"error": "The previous worker is still releasing resources."}, 409)
                    return super().do_POST()
            return super().do_POST()

        def do_GET(self):
            if urlparse(self.path).path in ("/", "/index.html"):
                return self.send_file(index)
            return super().do_GET()
    server.Handler = Handler


def main():
    root = Path(os.environ["OPENCORE_MUSIC_HOME"]).resolve()
    source = root / "studio" / "server.py"
    sys.path.insert(0, str(root / "src"))
    sys.path.insert(0, str(root))
    spec = importlib.util.spec_from_file_location("opencore_yue_server", source)
    server = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = server
    spec.loader.exec_module(server)
    attach(server)

    def closed():
        # OpenCore closed without stopping this server: stop every model it runs.
        try:
            server.JOB.request_cancel()
            server.JOB.worker_done.wait(30)
            server.unload_model()
        finally:
            try:
                ace_stop_service()
            finally:
                os._exit(0)
    watch_opencore(closed, grace_seconds=15)
    try:
        server.main()
    finally:
        # Closing OpenCore stops Music Studio; ACE Music must not keep the GPU.
        ace_stop_service()


if __name__ == "__main__":
    main()
