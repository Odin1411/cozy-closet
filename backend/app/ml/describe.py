"""✨ Autofill: look at an item photo and suggest a name, category and colour.

Uses SmolVLM-500M-Instruct (Apache 2.0, ~1 GB). For better names on a bigger GPU, set
MODEL_ID to "Qwen/Qwen3-VL-2B-Instruct" (~4 GB; needs transformers >= 4.57 + torchvision)
and update the "naming" entry in downloads.py; the grammar below works for both.

The answer is produced in one generate() call under a small grammar (FieldGrammar), so the
photo is processed once and the shape is guaranteed rather than hoped for:

    Name: <free text, one line>          e.g. "Black high-waisted wide-leg jeans"
    Category: <top|bottom|dress|outerwear|shoes|bag|accessory>
    Color: <free text, one line>         e.g. "black"

How each part of the grammar is enforced:
  * the labels ("Name:", "Category:", "Color:") are written by us, not the model -> it can't
    skip, rename or reorder fields;
  * free-text fields stop at the first newline and have a token budget;
  * Category is decoded with a token trie (CategoryOnly below): at every step only tokens
    that continue one of the seven allowed words are possible, so the reply can ONLY be
    a real category, never "heels" or "pants".
The model still picks *which* category: the grammar guarantees validity, not correctness.

Name before Category on purpose: having just written "...wide-leg jeans" makes "bottom"
the obvious continuation.
"""
from __future__ import annotations

import re
import threading
from typing import Any, Optional

from PIL import Image

from .. import imaging
from ..models import Category
from . import pick_device

MODEL_ID = "HuggingFaceTB/SmolVLM-500M-Instruct"

CATEGORIES = [c.value for c in Category]

# No example names: small models copy them word for word ("Cream cable-knit cardigan" for jeans).
INSTRUCTION = (
    "Describe the clothing item in the photo. Reply in this format:\n"
    "Name: a descriptive product name of 3 to 7 words with its colour, material or pattern, "
    "style details and garment type\n"
    f"Category: one of {', '.join(CATEGORIES)}\n"
    "Color: its main colour"
)

# Item word -> category (plurals match too). When the generated name contains one of these,
# it decides the category: more reliable than a small model's pick (it said "outerwear" for
# jeans). The grammar-constrained pick is the fallback. See category_for() for tie-breaking.
CATEGORY_WORDS: list[tuple[str, list[str]]] = [
    ("dress", ["dress", "gown", "jumpsuit", "playsuit", "romper", "overalls", "dungarees"]),
    ("outerwear", ["jacket", "coat", "blazer", "parka", "trench", "anorak", "windbreaker", "puffer", "gilet", "raincoat"]),
    ("shoes", ["shoe", "sneaker", "trainer", "boot", "heel", "sandal", "loafer", "pump", "slipper", "mule", "flats",
               "espadrille", "clog", "oxford", "stiletto", "wedge"]),
    ("bag", ["bag", "handbag", "backpack", "tote", "purse", "clutch", "satchel", "rucksack", "wallet", "crossbody"]),
    ("bottom", ["jeans", "trousers", "pants", "skirt", "shorts", "leggings", "joggers", "chinos", "culottes",
                "sweatpants", "slacks", "tights"]),
    ("accessory", ["hat", "cap", "beanie", "scarf", "belt", "necklace", "bracelet", "earring", "ring", "sunglasses",
                   "glasses", "glove", "mitten", "watch", "tie", "headband", "jewellery", "jewelry", "brooch",
                   "scrunchie", "sock", "bow", "hair bow", "hair clip", "claw clip", "barrette", "hairband"]),
    ("top", ["shirt", "t-shirt", "tee", "blouse", "top", "sweater", "jumper", "cardigan", "hoodie", "sweatshirt",
             "tank", "camisole", "cami", "vest", "polo", "pullover", "turtleneck", "bodysuit", "knit"]),
]


def category_for(text: str) -> Optional[str]:
    """The garment word comes last in English ("boot-cut jeans", "shirt dress"), so the
    match that ends furthest right wins. Details after "with"/"featuring" don't count:
    "White blouse with bow" is a top, not a bow."""
    text = re.split(r"\b(?:with|featuring)\b", (text or "").lower(), maxsplit=1)[0]
    best: Optional[tuple[int, str]] = None
    for cat, words in CATEGORY_WORDS:
        for w in words:
            for m in re.finditer(rf"\b{re.escape(w)}(?:e?s)?\b", text):
                if best is None or m.end() > best[0]:
                    best = (m.end(), cat)
    return best[1] if best else None

MAX_NAME = 60
MAX_NAME_WORDS = 8
MAX_SIDE = 512  # plenty for naming, and keeps it fast


class Describer:
    def __init__(self, model_id: str = MODEL_ID):
        import torch
        from transformers import AutoModelForImageTextToText, AutoProcessor
        self.device = pick_device()
        dtype = torch.bfloat16 if self.device == "cuda" else (torch.float16 if self.device == "mps" else torch.float32)
        self.proc = AutoProcessor.from_pretrained(model_id)
        self.tok = self.proc.tokenizer
        self.model = AutoModelForImageTextToText.from_pretrained(model_id, dtype=dtype).eval().to(self.device)
        eos = self.model.generation_config.eos_token_id
        self.eos_ids: list[int] = list(eos) if isinstance(eos, (list, tuple)) else [eos]
        # every allowed category as the token ids the model would write after "Category:"
        self.cat_tokens = {c: self.tok(" " + c, add_special_tokens=False)["input_ids"] for c in CATEGORIES}
        self._lock = threading.Lock()  # generate() isn't safe to call from several threads at once
        print(f"[autofill] {model_id} on {self.device} ({str(dtype).replace('torch.', '')})")

    def describe(self, rgba: Image.Image, category: Optional[str] = None) -> dict[str, Any]:
        """Return {"name", "category", "color"} (a field is left out if it came back unusable).

        One generate() call: the photo is encoded once and FieldGrammar steers the model through
        all three fields. Pass `category` when it's already known (e.g. Dream up): the grammar
        then forces exactly that word, so the colour still comes after it.
        """
        import torch
        from transformers import LogitsProcessorList
        img = imaging.white_bg(rgba.convert("RGBA"))
        img.thumbnail((MAX_SIDE, MAX_SIDE))
        messages = [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": INSTRUCTION}]}]
        # " Name:" is written for the model; SmolVLM's template ends at "Assistant:" (space harmless for others)
        prompt = self.proc.apply_chat_template(messages, tokenize=False, add_generation_prompt=True) + " Name:"
        inputs = self.proc(text=[prompt], images=[[img]], return_tensors="pt").to(self.device)  # one image per prompt
        g = FieldGrammar(self.tok, self.cat_tokens, self.eos_ids, prompt_len=inputs["input_ids"].shape[1],
                         known_category=category if category in CATEGORIES else None)
        with self._lock, torch.inference_mode():
            self.model.generate(**inputs, max_new_tokens=g.max_new_tokens, do_sample=False,
                                logits_processor=LogitsProcessorList([g]))
        name, cat, color = g.fields()
        return clean(name, cat, color)


class FieldGrammar:
    """Logits processor that walks the model through   Name: … / Category: … / Color: …
    in ONE generate() call (so the photo is only processed once).

    Phases, advanced token by token as the model writes:
      name       free text; ends at a newline, when the model starts a label itself
                 ("…jeans, Category:"), or after NAME_TOKENS tokens. End-of-text is blocked here.
      lit_cat    forced: the tokens of "\\nCategory:" (the model can't skip/rename the label)
      cat        token trie over the allowed categories (see CategoryOnly). If the name contains a
                 garment word ("jeans"), only that category is allowed: more reliable than a small
                 model's own pick, which it said "outerwear" for jeans.
      lit_color  forced: "\\nColor:"
      color      free text; ends at a newline or after COLOR_TOKENS tokens
      end        only end-of-text
    Each field's text is decoded from its own tokens, so nothing has to be parsed back out.
    """
    NAME_TOKENS = 24
    COLOR_TOKENS = 8
    _LABEL = re.compile(r"\n|\b(?:category|colou?r)\s*:", re.I)

    def __init__(self, tok, cat_tokens: dict[str, list[int]], eos_ids: list[int], prompt_len: int,
                 known_category: Optional[str] = None):
        self.tok = tok
        self.cat_tokens = cat_tokens
        self.eos_ids = eos_ids
        self.prompt_len = prompt_len
        self.known = known_category
        self.lit = {"lit_cat": tok("\nCategory:", add_special_tokens=False)["input_ids"],
                    "lit_color": tok("\nColor:", add_special_tokens=False)["input_ids"]}
        self.phase = "name"
        self.pos = 0  # position inside a forced label
        self.ids: dict[str, list[int]] = {"name": [], "cat": [], "color": []}
        self.trie: Optional[CategoryOnly] = None
        self.seen = 0
        self.max_new_tokens = (self.NAME_TOKENS + len(self.lit["lit_cat"]) + max(map(len, cat_tokens.values()))
                               + len(self.lit["lit_color"]) + self.COLOR_TOKENS + 2)

    def _text(self, field: str) -> str:
        return self.tok.decode(self.ids[field], skip_special_tokens=True)

    def _enter(self, phase: str) -> None:
        self.phase, self.pos = phase, 0
        if phase == "cat":
            pick = self.known or category_for(first_line(self._text("name")))
            options = {pick: self.cat_tokens[pick]} if pick in self.cat_tokens else self.cat_tokens
            self.trie = CategoryOnly(options, self.eos_ids)

    def advance(self, t: int) -> None:
        """Feed one generated token and move to the next phase when a field is complete."""
        if self.phase == "name":
            self.ids["name"].append(t)
            if self._LABEL.search(self._text("name")) or len(self.ids["name"]) >= self.NAME_TOKENS:
                self._enter("lit_cat")
        elif self.phase in self.lit:
            self.pos += 1
            if self.pos >= len(self.lit[self.phase]):
                self._enter("cat" if self.phase == "lit_cat" else "color")
        elif self.phase == "cat":
            self.ids["cat"].append(t)
            assert self.trie is not None
            if self.trie.allowed(self.ids["cat"]) <= set(self.eos_ids):  # a whole category is written
                self._enter("lit_color")
        elif self.phase == "color":
            self.ids["color"].append(t)
            if "\n" in self._text("color") or len(self.ids["color"]) >= self.COLOR_TOKENS:
                self._enter("end")

    def allowed(self) -> Optional[set[int]]:
        """Tokens allowed next; None = any (the free-text fields)."""
        if self.phase in self.lit:
            return {self.lit[self.phase][self.pos]}
        if self.phase == "cat":
            assert self.trie is not None
            return self.trie.allowed(self.ids["cat"]) - set(self.eos_ids) or set(self.eos_ids)
        if self.phase == "end":
            return set(self.eos_ids)
        return None

    def __call__(self, input_ids, scores):
        import torch
        gen = input_ids[0, self.prompt_len:].tolist()
        while self.seen < len(gen):  # normally exactly one new token per step
            self.advance(gen[self.seen])
            self.seen += 1
        allowed = self.allowed()
        if allowed is None:
            if self.phase == "name":  # no ending before there's a name
                scores[:, self.eos_ids] = float("-inf")
            return scores
        mask = torch.full_like(scores, float("-inf"))
        mask[:, sorted(allowed)] = 0
        return scores + mask

    def fields(self) -> tuple[str, Optional[str], str]:
        cat = self._text("cat").strip()
        return first_line(self._text("name")), (cat if cat in CATEGORIES else self.known), first_line(self._text("color"))


class CategoryOnly:
    """Logits processor: only tokens that continue one of the allowed category words.

    Keeps a trie walk over `options` (category -> token ids): after k generated tokens,
    the allowed next tokens are option[k] for every option whose first k tokens match
    what's been generated; once an option is complete, only end-of-sequence is allowed.
    """

    def __init__(self, options: dict[str, list[int]], eos_ids: list[int]):
        self.options = list(options.values())
        self.eos_ids = eos_ids
        self.prompt_len = 0  # set by the caller right before generate()

    def allowed(self, generated: list[int]) -> set[int]:
        k = len(generated)
        nxt: set[int] = set()
        for seq in self.options:
            if seq[:k] == generated:
                if k < len(seq):
                    nxt.add(seq[k])
                else:
                    nxt.update(self.eos_ids)
        return nxt or set(self.eos_ids)

    def __call__(self, input_ids, scores):
        import torch
        allowed = sorted(self.allowed(input_ids[0, self.prompt_len:].tolist()))
        mask = torch.full_like(scores, float("-inf"))
        mask[:, allowed] = 0
        return scores + mask


# ---------------- tidying the fields (pure, unit-testable) ----------------

def first_line(s: str) -> str:
    """One field's text: up to the newline or a label the model wrote itself ("…, Category: …").
    Only a label with a colon counts, so "Multicolor striped top" stays whole."""
    s = re.split(r"\n|\b(?:category|colou?r)\s*:", s or "", maxsplit=1, flags=re.I)[0]
    s = re.sub(r"[\s,;:]*\b(?:category|colou?r)\s*$", "", s, flags=re.I)  # "…jeans, Category" cut mid-label
    return s.strip().rstrip(",;:").strip()


def _tidy(s: str) -> str:
    s = re.sub(r"\s+", " ", s or "").strip()
    return s.strip("\"'`*.<>").strip()


def clean(name: str, category: Optional[str], color: str) -> dict[str, Any]:
    out: dict[str, Any] = {}
    c = _tidy(color).lower()
    if c and len(c) <= 24 and len(c.split()) <= 3:
        out["color"] = c
    n = _tidy(name)
    if n and not re.match(r"(?:a )?descriptive|product name", n, re.I):  # an echo of the instruction isn't a name
        words = n.split()[:MAX_NAME_WORDS]
        if out.get("color") and not {w.lower().strip(",") for w in words} & COLOR_WORDS:
            first = words[0] if words[0].isupper() else words[0][0].lower() + words[0][1:]  # keep "UGG", not "Wide"
            words = [out["color"], first] + words[1:MAX_NAME_WORDS - 1]  # "Wide-legged jeans" -> "Black wide-legged jeans"
        n = " ".join(words)[:MAX_NAME].strip()
        out["name"] = n[0].upper() + n[1:]
    if category in CATEGORIES:
        out["category"] = category
    return out


COLOR_WORDS = set(
    "black white grey gray silver charcoal blue navy denim teal turquoise green olive khaki sage mint "
    "red burgundy maroon wine pink blush rose fuchsia purple lilac lavender violet plum yellow mustard "
    "gold orange coral peach rust brown tan camel beige cream ivory ecru taupe chocolate nude multicolour "
    "multicolor striped floral checked plaid leopard dark light pale bright pastel neon".split())
