"""✨ Outfit names: an LLM gets the names of the pieces and invents a few names for the outfit.

Uses Qwen3-VL-2B-Instruct (Apache 2.0, ~4 GB on the GPU), text only. Tried first and dropped:
  * SmolVLM-500M (the item autofill model): too small to write names; it invented words
    ("Galsman") or listed the clothes back.
  * Qwen3-0.6B: numbered and bolded its answers and guessed seasons at random.
Qwen3-VL-2B gave names like "Satin Sway" (red slip dress + heels) and "Beach Breeze" (linen
shorts + straw hat), in about 2 s. It's a vision model, so later it could also look at the
outfit; for names the item names are enough.

Sampling (not greedy), so ✨ again gives new ideas. The reply is tidied line by line
(numbering, bullets, **bold**, quotes) and anything that isn't a short name is dropped.
"""
from __future__ import annotations

import re
import threading
from typing import Optional

from . import pick_device

MODEL_ID = "Qwen/Qwen3-VL-2B-Instruct"

# Says nothing about "cosy": the model then started half the names with "Cozy".
SYSTEM = (
    "You name outfits for a wardrobe app. Given the pieces of an outfit, invent {n} short, catchy outfit names "
    "(2 to 4 words each) that capture its mood, season or the occasion it suits. Don't just list the clothes. "
    "Reply with the {n} names only, one per line, no numbering, no quotes."
)
MAX_PIECES = 12
MAX_WORDS = 5
MAX_LEN = 40


class OutfitNamer:
    def __init__(self, model_id: str = MODEL_ID):
        import torch
        from transformers import AutoModelForImageTextToText, AutoProcessor
        self.device = pick_device()
        dtype = torch.bfloat16 if self.device == "cuda" else (torch.float16 if self.device == "mps" else torch.float32)
        self.proc = AutoProcessor.from_pretrained(model_id)
        self.tok = self.proc.tokenizer
        self.model = AutoModelForImageTextToText.from_pretrained(model_id, dtype=dtype).eval().to(self.device)
        self._lock = threading.Lock()  # generate() isn't safe to call from several threads at once
        print(f"[outfit names] {model_id} on {self.device} ({str(dtype).replace('torch.', '')})")

    def names(self, pieces: list[str], n: int = 4) -> list[str]:
        """Up to n different names for an outfit made of `pieces` (item names)."""
        import torch
        pieces = [p.strip() for p in pieces if p and p.strip()][:MAX_PIECES]
        if not pieces:
            return []
        msgs = [
            {"role": "system", "content": [{"type": "text", "text": SYSTEM.format(n=n)}]},
            {"role": "user", "content": [{"type": "text", "text": "\n".join(f"- {p}" for p in pieces)}]},
        ]
        prompt = self.proc.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
        inputs = self.tok(prompt, return_tensors="pt").to(self.device)
        with self._lock, torch.inference_mode():
            out = self.model.generate(**inputs, max_new_tokens=16 * n, do_sample=True, temperature=0.8, top_p=0.9)
        reply = self.tok.decode(out[0, inputs["input_ids"].shape[1]:], skip_special_tokens=True)
        return tidy_names(reply, pieces, n)


# ---------------- tidying the reply (pure, unit-testable) ----------------

def tidy_name(line: str) -> Optional[str]:
    """One line of the reply as a name, or None if it isn't one."""
    if line.rstrip(" *").endswith(":"):  # "Here are 4 names:" introduces names, isn't one
        return None
    s = re.sub(r"^\s*(?:[-*•]|\d+[.)])\s*", "", line)  # bullets, "1." / "2)"
    s = re.sub(r"[*_`\"“”]", "", s).strip().strip(".,;:").strip()  # **bold**, quotes
    s = re.sub(r"\s+", " ", s)
    if not s or len(s) > MAX_LEN or len(s.split()) > MAX_WORDS or ":" in s:  # "Here are 4 names:" isn't one
        return None
    return s[0].upper() + s[1:]


def tidy_names(reply: str, pieces: list[str], n: int) -> list[str]:
    taken = {p.strip().lower() for p in pieces}  # just an item's own name isn't an outfit name
    names: list[str] = []
    for line in reply.splitlines():
        name = tidy_name(line)
        if name and name.lower() not in taken and name.lower() not in (x.lower() for x in names):
            names.append(name)
    return names[:n]
