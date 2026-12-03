"""Small reproducible API-level smoke tests; no user chats are accessed."""
import argparse, json, urllib.request
from uuid import uuid4

def request(base, messages, conversation):
    data=json.dumps({"model":"memonce-qwen35-4b-10m-experimental","messages":messages,"max_tokens":32,"stream":False}).encode()
    req=urllib.request.Request(base+"/v1/chat/completions",data=data,headers={"Content-Type":"application/json","x-echo-conversation":conversation})
    with urllib.request.urlopen(req,timeout=90) as reply:
        return json.load(reply)["choices"][0]["message"]["content"]

def user(content): return {"role":"user","content":content}
def check(native, echo):
    nonce=uuid4().hex[:8]
    native_id="native-mode-"+nonce
    assert "COBALT-412" in request(native,[{"role":"system","content":"You are a concise assistant."},user("Conversation summary: The project code is COBALT-412."),user("What is the project code? Answer only the code.")],native_id)
    print("PASS native supplied compacted summary")
    echo_id="echo-mode-"+nonce
    request(echo,[user("Remember the project codename INDIGO-593. Answer OK.")],echo_id)
    assert "INDIGO-593" in request(echo,[user("What is my project codename? Answer only the codename.")],echo_id)
    print("PASS ECHO archive two-turn recall")
if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--native",default="http://127.0.0.1:18791")
    parser.add_argument("--echo",default="http://127.0.0.1:18792")
    a=parser.parse_args()
    check(a.native,a.echo)
