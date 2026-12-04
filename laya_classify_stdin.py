#! uvenv/bin/python
"""Classify the threat level of a message read from stdin, with Laya and a 'choice' question:
give Laya the text and the list of possible classifications, get back the
chosen label, per-label probabilities, and a confidence.

The model runs on a separate Laya server, not here: this script only makes an HTTP call to
its /laya/classify endpoint through an SSH port forward. Start the tunnel first:

    ssh -L 8000:localhost:8000 <laya-server>    # the SSH host of the server running Laya

Run:  echo "some text" | uvenv/bin/python laya_classify_stdin.py
      uvenv/bin/python laya_classify_stdin.py < message.txt
Override the server with LAYA_URL=http://host:port if needed.
"""

import json
import os
import sys
import urllib.request

LAYA_URL = os.environ.get("LAYA_URL", "http://127.0.0.1:8000")

# 1. The text to evaluate, read from stdin (all of it, so multi-line text works).
text = sys.stdin.read().strip()
if not text:
    sys.exit("No text on stdin: pipe or redirect the text to classify into this script.")

# 2. The question: pick ONE threat level. The levels and their markers come from
#    the annotated examples in sample-abuse.md. That file has no level-3 example,
#    so level 3 is interpolated between 2 and 4 -- check it with the charity.
#    Whether the sender is identifiable matters (levels 4 vs 2), so include the
#    sender's name and email address in the input when you have them.
request = {
    "text": text,
    "instructions": (
        "Classify the threat level of this abusive message sent to a charity, "
        "including its sender's name and email address when given."
    ),
    "labels": {
        "level 1": "No threat markers: insults, swearing or abuse, but no threat of any kind.",
        "level 2": "A vague threat or wish of harm (e.g. hoping their life crumbles) "
                   "from an anonymous sender, with no personal details or specifics.",
        "level 3": "A vague threat that also mentions violence, surveillance or harm to "
                   "others, but from an anonymous sender with no specific details.",
        "level 4": "Requires investigation: a vague threat, or mention of violence or "
                   "surveillance, from a sender who appears identifiable (a real name, a "
                   "name matching the email address, or a work email).",
        "level 5": "A specific threat: direct action the sender will take, with details "
                   "such as a date, place or weapon, personal data such as a home address, "
                   "or a threat to kill.",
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
print("chosen label :", answer["choice"])           # e.g. "level 4"
print("confidence   :", answer["confidence"])        # e.g. 0.61
print("probabilities:")                              # dict: label -> prob (sums ~1)
for label, prob in sorted(answer["probabilities"].items(), key=lambda kv: -kv[1]):
    print(f"  {label:12} {prob:.4f}")
