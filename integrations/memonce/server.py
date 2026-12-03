"""Experimental MemOnce local OpenAI-compatible service; compressed tensors in RAM."""
import argparse, hashlib, importlib.util, json, os, sys, threading, time, types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MODEL = "memonce-qwen35-4b-10m-experimental"
CAPACITY = 10_000_000
MAX_BLOCKS = 2500
MAX_POOL_BYTES = 8 * 1024**3

class CpuPool(list):
    def append(self, value):
        super().append(value.detach().to("cpu").contiguous().clone())

def trim_pool(chat):
    # Preserve the most recent blocks. This is eviction, not lossless compaction.
    size = sum(x.numel() * x.element_size() for x in chat.pool + chat.keys)
    while len(chat.pool) > MAX_BLOCKS or size > MAX_POOL_BYTES:
        block, key = chat.pool.pop(0), chat.keys.pop(0)
        size -= block.numel()*block.element_size() + key.numel()*key.element_size()
        chat.evicted += 1
    return size

def digest(message):
    return hashlib.sha256(json.dumps(message, sort_keys=True, ensure_ascii=False).encode()).digest()

class Engine:
    def __init__(self, root):
        import torch
        self.torch = torch
        src = root / "source" / "eval" / "post-training" / "inference.py"
        spec = importlib.util.spec_from_file_location("memonce_upstream_inference", src)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        if not torch.cuda.is_available():
            raise RuntimeError("CUDA PyTorch is required")
        self.module = module
        self.model, self.tok = module.load_memonce(str(root/"base"), str(root/"adapter"))
        def retrieve(model, query, keys, blocks):
            import torch.nn.functional as F
            if not blocks or model.config.retrieve_blocks == 0:
                return None, torch.empty(0, dtype=torch.long, device=query.device)
            scores = F.cosine_similarity(query.detach().cpu().float()[:,None,:], keys.float(), dim=-1)[0]
            count = min(len(blocks), max(1, int(model.config.retrieve_blocks)))
            indices = torch.sort(torch.topk(scores, count).indices).values
            return torch.cat([blocks[int(i)] for i in indices], dim=1).to(query.device), indices
        self.model._retrieve = types.MethodType(retrieve, self.model)
        self.lock = threading.Lock()
        self.reset()

    def reset(self):
        self.chat = self.module.MemOnceChat(self.model, self.tok)
        self.chat.pool, self.chat.keys = CpuPool(), CpuPool()
        self.chat.evicted = 0
        self.hashes = []
        self.pool_bytes = 0

    def respond(self, messages, max_tokens):
        if not messages or messages[-1]["role"] != "user":
            raise ValueError("Final message must be user; text-only experimental endpoint")
        if any(m.get("role") not in ("user","assistant","system","developer") or not isinstance(m.get("content"),str) for m in messages):
            raise ValueError("Text-only messages required; tools and images unsupported")
        # Only the final question is used as the exact active query.
        # Older turns are encoded once; a changed prefix resets the RAM session.
        history = [dict(role="user", content=("Assistant said: " + m["content"] if m["role"] == "assistant" else m["content"])) for m in messages[:-1]]
        query = messages[-1]["content"]
        # Preserve current system/developer instructions in the active question.
        instructions = "\n".join(m["content"] for m in messages[:-1] if m["role"] in ("system","developer"))
        if instructions:
            query = "Instructions:\n"+instructions+"\n\nUser request:\n"+query
        recent = "\n".join(m["role"]+": "+m["content"] for m in messages[:-1][-4:] if m["role"] not in ("system","developer"))
        if recent:
            recent = self.tok.decode(self.tok.encode(recent,add_special_tokens=False)[-768:])
            query = "Recent conversation or compacted summary:\n"+recent+"\n\n"+query
        ids = self.tok.encode(query, add_special_tokens=False)
        if len(ids) > CAPACITY:
            raise ValueError("Input exceeds experimental 10M-token limit")
        # Split an oversized final prompt into compressed prefix plus exact tail.
        if len(ids) > 3072:
            for i in range(0, len(ids)-3072, 4000):
                end = min(i+4000,len(ids)-3072)
                history.append({"role":"user","content":self.tok.decode(ids[i:end])})
            query = self.tok.decode(ids[-3072:])
        hashes = [digest(m) for m in history]
        with self.lock:
            if hashes[:len(self.hashes)] != self.hashes:
                self.reset()
            for msg in history[len(self.hashes):]:
                # Bound transient allocations even if a single history turn is huge.
                tokens = self.tok.encode(msg["content"],add_special_tokens=False)
                for i in range(0,max(1,len(tokens)),4000):
                    self.chat.write([{"role":msg["role"],"content":self.tok.decode(tokens[i:i+4000])}])
                    self.pool_bytes = trim_pool(self.chat)
                self.hashes.append(digest(msg))
            answer, info = self.chat.answer(query, max_new_tokens=max_tokens)
            info.update(pool_bytes=self.pool_bytes,evicted_blocks=self.chat.evicted,context_target=CAPACITY)
            return answer, info

def serve(engine, port):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass  # Never log prompts or answers.
        def reply(self, value, status=200):
            payload = json.dumps(value, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type","application/json")
            self.send_header("Content-Length",str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        def do_GET(self):
            if self.path == "/health":
                return self.reply({"status":"ok","experimental":True})
            if self.path == "/v1/models":
                return self.reply({"object":"list","data":[{"id":MODEL,"object":"model","owned_by":"local","context_length":CAPACITY}]})
            if self.path == "/props":
                return self.reply({"default_generation_settings":{"n_ctx":CAPACITY},"experimental":True})
            self.reply({"error":"not found"},404)
        def do_POST(self):
            if self.path == "/reset":
                with engine.lock: engine.reset()
                return self.reply({"status":"reset"})
            if self.path not in ("/v1/chat/completions","/tokenize","/detokenize","/apply-template"):
                return self.reply({"error":"not found"},404)
            try:
                n = int(self.headers.get("Content-Length","0"))
                if not 0 < n <= 160*1024**2: raise ValueError("Invalid request size")
                body = json.loads(self.rfile.read(n))
                if self.path == "/tokenize":
                    return self.reply({"tokens":engine.tok.encode(body.get("content",""),add_special_tokens=bool(body.get("add_special",False)))})
                if self.path == "/detokenize":
                    return self.reply({"content":engine.tok.decode(body.get("tokens",[]))})
                if self.path == "/apply-template":
                    return self.reply({"prompt":engine.tok.apply_chat_template(body["messages"],tokenize=False,add_generation_prompt=True,enable_thinking=False)})
                if body.get("tools") and body.get("tool_choice") not in (None,"auto","none"):
                    raise ValueError("Required tool calling is not implemented in this experimental text runtime")
                # Optional tool schemas do not prevent ordinary chat; the runtime
                # never manufactures a tool call or claims one has executed.
                answer, info = engine.respond(body["messages"],max(1,min(2048,int(body.get("max_tokens") or body.get("max_completion_tokens") or 256))))
            except Exception as e:
                return self.reply({"error":{"message":str(e),"type":"local_runtime_error"}},400)
            stamp = int(time.time())
            usage = {"prompt_tokens":sum(len(engine.tok.encode(m["content"],add_special_tokens=False)) for m in body["messages"]),"completion_tokens":len(engine.tok.encode(answer,add_special_tokens=False))}
            usage["total_tokens"]=usage["prompt_tokens"]+usage["completion_tokens"]
            if body.get("stream"):
                self.send_response(200)
                self.send_header("Content-Type","text/event-stream")
                self.send_header("Connection","close")
                self.end_headers()
                for delta, finish in [({"role":"assistant","content":answer},None),({},"stop")]:
                    obj={"id":"chatcmpl-local","object":"chat.completion.chunk","created":stamp,"model":MODEL,"choices":[{"index":0,"delta":delta,"finish_reason":finish}]}
                    self.wfile.write(("data: "+json.dumps(obj)+"\n\n").encode())
                if body.get("stream_options",{}).get("include_usage"):
                    self.wfile.write(("data: "+json.dumps({"id":"chatcmpl-local","object":"chat.completion.chunk","created":stamp,"model":MODEL,"choices":[],"usage":usage})+"\n\n").encode())
                self.wfile.write(b"data: [DONE]\n\n")
                return
            self.reply({"id":"chatcmpl-local","object":"chat.completion","created":stamp,"model":MODEL,"choices":[{"index":0,"message":{"role":"assistant","content":answer},"finish_reason":"stop"}],"usage":usage,"memonce":info})
    ThreadingHTTPServer(("127.0.0.1",port),Handler).serve_forever()

if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--root",type=Path,default=Path.home()/"Documents"/"MemOnce-Qwen")
    p.add_argument("--port",type=int,default=18791)
    a=p.parse_args()
    serve(Engine(a.root),a.port)
