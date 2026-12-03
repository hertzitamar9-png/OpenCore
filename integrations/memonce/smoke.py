import argparse, json
from pathlib import Path
from server import Engine

p=argparse.ArgumentParser()
p.add_argument("--root",type=Path,required=True)
args=p.parse_args()
engine=Engine(args.root)
def user(text): return {"role":"user","content":text}
answer,info=engine.respond([user("My project code is OMEGA-912."),user("What is my project code? Answer only the code.")],24)
assert "OMEGA-912" in answer, answer
assert all(x.device.type=="cpu" for x in engine.chat.pool+engine.chat.keys)
engine.reset()
messages=[user("The secret project code is AZURE-817.")]+[user(f"Record {i} is about an unrelated orange shipment with no project codes.") for i in range(1,23)]+[user("What is the secret project code? Answer only the code.")]
answer,info=engine.respond(messages,24)
assert "AZURE-817" in answer,answer
assert 0 in info["retrieved"],info
assert all(x.device.type=="cpu" for x in engine.chat.pool+engine.chat.keys)
(args.root/"runtime-verified.json").write_text(json.dumps({"tests":["short recall","older RAM block recall"],"context_10m_validated":False,"pool_bytes":info["pool_bytes"]},indent=2))
print("Short and old-block recall passed; 10M not validated.")
