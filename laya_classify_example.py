#! uvenv/bin/python
"""Classify a piece of text with Laya using a 'choice' question:
give Laya the text and the list of possible classifications, get back the
chosen label, per-label probabilities, and a confidence.

The model runs on a separate Laya server, not here: this script only makes an HTTP call to
its /laya/classify endpoint through an SSH port forward. Start the tunnel first:

    ssh -L 8000:localhost:8000 <laya-server>    # the SSH host of the server running Laya

Run:  uvenv/bin/python laya_classify_example.py    (or ./laya_classify_example.py)
Override the server with LAYA_URL=http://host:port if needed.
"""

import json
import os
import urllib.request

LAYA_URL = os.environ.get("LAYA_URL", "http://127.0.0.1:8000")

# 1. The text to evaluate.
text = "A court convicted Senator Smith of embezzling public funds and barred him from office."

# 2. The question: pick ONE label from the options you supply. `labels` is a
#    dict of {label: description}. The descriptions are optional but improve
#    accuracy -- you can also pass a plain list like
#    ["attack", "praise", "neutral", "misfortune", "wrongdoing"].
request = {
    "text": text,
    "instructions": "Classify how this news text relates to Senator Smith.",
    "labels": {
        "attack":     "An opinionated criticism or attack on Senator Smith.",
        "wrongdoing": "A fault, offense, or conviction by Senator Smith.",
        "praise":     "Positive or supportive coverage of Senator Smith.",
        "misfortune": "Senator Smith is the victim of an accident, illness, or crime.",
        "neutral":    "Neutral factual coverage with no clear sentiment.",
    },
}

# 3. Ask the Laya server.
req = urllib.request.Request(
    f"{LAYA_URL}/laya/classify",
    data=json.dumps(request).encode("utf-8"),
    headers={"Content-Type": "application/json"},
    method="POST",
)
with urllib.request.urlopen(req, timeout=120) as resp:
    answer = json.load(resp)

# 4. Read the result.
print("chosen label :", answer["choice"])           # e.g. "wrongdoing"
print("confidence   :", answer["confidence"])        # e.g. 0.61
print("probabilities:")                              # dict: label -> prob (sums ~1)
for label, prob in sorted(answer["probabilities"].items(), key=lambda kv: -kv[1]):
    print(f"  {label:12} {prob:.4f}")
