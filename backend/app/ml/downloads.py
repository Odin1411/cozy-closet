"""First-run model downloads with progress, for the "Download AI models" popup.

Each model is downloaded into Hugging Face's cache, where its loader already looks
(same repo, same revision, same files), so after this nothing downloads lazily on first use.

Progress comes from the tqdm bars the hub reports through (see `Bar` below), which works
for both plain HTTP and Xet downloads.
"""
from __future__ import annotations

import fnmatch
import json
import threading
from dataclasses import dataclass
from typing import Any, Callable, Optional

from .. import storage
from .segment import SAM2_REPO

MANIFEST = storage.MEDIA_DIR / "models.json"  # {model key: [files]} written after a complete download


@dataclass
class Spec:
    key: str
    label: str
    feature: str
    approx_bytes: int
    packages: list[str]               # importable modules the feature needs to *run*
    repo: str
    revision: Optional[str] = None    # pin a commit (None = latest), same as the loader uses
    include: Callable[[], list[str]] = lambda: ["*"]
    exclude: Callable[[], list[str]] = lambda: []


def _half() -> bool:
    try:
        from . import pick_device
        return pick_device() != "cpu"
    except Exception:
        return False


GB = 1024 ** 3
SPECS: list[Spec] = [
    # json + safetensors only: the repo also has the same weights as a .pt for Meta's own code.
    # (key "refine": it was only the click-fixing model while BiRefNet did the cut-outs)
    Spec("refine", "Cut-outs (SAM 2.1)", "✂️ cuts clothes out of photos, ✨ click to fix", int(0.18 * GB), ["torch", "transformers"],
         repo=SAM2_REPO, include=lambda: ["*.json", "*.safetensors"]),
    Spec("naming", "Autofill (SmolVLM-500M)", "✨ fills in name, category and colour", int(0.95 * GB), ["torch", "transformers"],
         repo="HuggingFaceTB/SmolVLM-500M-Instruct", include=lambda: ["*.json", "*.safetensors", "*.txt", "*.jinja"]),
    # text only (the item names go in), but it's a vision model: the processor needs torchvision
    Spec("outfit_names", "Outfit names (Qwen3-VL-2B)", "✨ suggests names for outfits", int(4.3 * GB),
         ["torch", "transformers", "torchvision"],
         repo="Qwen/Qwen3-VL-2B-Instruct", include=lambda: ["*.json", "*.safetensors", "*.txt", "*.jinja"]),
    # Same files Generator.from_pretrained asks for: the fp16 variant on GPU, full precision on CPU.
    Spec("dream", "Dream up (SD-Turbo)", "✨ generates new items from text", int(2.4 * GB),
         ["torch", "diffusers"], repo="stabilityai/sd-turbo",
         include=lambda: (["model_index.json", "*/*.json", "*/*.txt", "*/*.fp16.safetensors"] if _half()
                          else ["model_index.json", "*/*.json", "*/*.txt", "*/*.safetensors"]),
         exclude=lambda: [] if _half() else ["*.fp16.safetensors"]),
]
BY_KEY = {s.key: s for s in SPECS}

# live progress, keyed by model: {state, done, total, error}
_progress: dict[str, dict[str, Any]] = {}
_lock = threading.Lock()
_worker: Optional[threading.Thread] = None


# ---------------- status ----------------

def _manifest() -> dict[str, list[str]]:
    try:
        return json.loads(MANIFEST.read_text())
    except Exception:
        return {}


def _save_manifest(key: str, files: list[str]) -> None:
    with _lock:
        m = _manifest()
        m[key] = files
        MANIFEST.write_text(json.dumps(m, indent=1))


def _installed(spec: Spec) -> bool:
    try:
        files = _manifest().get(spec.key)
        if not files:
            return False
        from huggingface_hub import try_to_load_from_cache
        return all(isinstance(try_to_load_from_cache(spec.repo, f, revision=spec.revision), str) for f in files)
    except Exception:
        return False


def is_installed(key: str) -> bool:
    """Is this model downloaded (and its Python packages there)?"""
    s = BY_KEY.get(key)
    return bool(s) and _installed(s) and _packages_ok(s)


def _packages_ok(spec: Spec) -> bool:
    import importlib.util
    return all(importlib.util.find_spec(p) is not None for p in spec.packages)


def status() -> list[dict[str, Any]]:
    out = []
    for s in SPECS:
        p = _progress.get(s.key, {})
        state = p.get("state") or ("installed" if _installed(s) else "missing")
        out.append({
            "key": s.key, "label": s.label, "feature": s.feature,
            "state": state,                          # missing | queued | downloading | installed | error
            "done": p.get("done", 0), "total": p.get("total") or s.approx_bytes,
            "error": p.get("error"),
            "packages_ok": _packages_ok(s),
            "packages": s.packages,
        })
    return out


# ---------------- deleting ----------------

def delete(key: str) -> int:
    """Remove a model from this computer: out of memory, out of the Hugging Face cache, and off
    the installed list. Returns the bytes freed. The feature asks for the download again after."""
    spec = BY_KEY[key]
    with _lock:
        if _progress.get(key, {}).get("state") in ("queued", "downloading"):
            raise RuntimeError("it's still downloading")
        _progress.pop(key, None)
        m = _manifest()
        m.pop(key, None)
        MANIFEST.write_text(json.dumps(m, indent=1))
    from . import unload
    unload(key)
    from huggingface_hub import scan_cache_dir
    info = scan_cache_dir()
    repos = [r for r in info.repos if r.repo_id == spec.repo and r.repo_type == "model"]
    hashes = [rev.commit_hash for r in repos for rev in r.revisions]
    if not hashes:
        return 0
    strategy = info.delete_revisions(*hashes)
    try:
        strategy.execute()
    except PermissionError:  # Windows keeps files that are still open
        raise RuntimeError("the model is still in use — restart the backend and try again")
    return strategy.expected_freed_size


# ---------------- downloading ----------------

def start(keys: Optional[list[str]] = None) -> None:
    """Queue the given (or all missing) models and download them one by one in a thread."""
    global _worker
    wanted = [BY_KEY[k] for k in (keys or BY_KEY) if k in BY_KEY]
    with _lock:
        for s in wanted:
            if _progress.get(s.key, {}).get("state") in ("queued", "downloading"):
                continue
            if _installed(s):
                continue
            _progress[s.key] = {"state": "queued", "done": 0, "total": s.approx_bytes}
        if _worker is None or not _worker.is_alive():
            _worker = threading.Thread(target=_run_queue, daemon=True)
            _worker.start()


def _run_queue() -> None:
    while True:
        with _lock:
            nxt = next((BY_KEY[k] for k, p in _progress.items() if p["state"] == "queued"), None)
            if nxt is None:
                return
            _progress[nxt.key]["state"] = "downloading"
        try:
            _download_hf(nxt, _progress[nxt.key])
            _progress.pop(nxt.key, None)  # status() now reports "installed" from disk
        except Exception as e:
            print(f"[models] {nxt.key} failed: {e!r}")
            _progress[nxt.key].update(state="error", error=str(e) or repr(e))




def _download_hf(spec: Spec, prog: dict[str, Any]) -> None:
    from huggingface_hub import HfApi, hf_hub_download, try_to_load_from_cache
    from huggingface_hub.utils import tqdm as hub_tqdm

    info = HfApi().model_info(spec.repo, revision=spec.revision, files_metadata=True)
    inc, exc = spec.include(), spec.exclude()
    files = [(s.rfilename, s.size or 0) for s in info.siblings or []
             if any(fnmatch.fnmatch(s.rfilename, p) for p in inc)
             and not any(fnmatch.fnmatch(s.rfilename, p) for p in exc)]
    if not files:
        raise RuntimeError(f"no matching files found in {spec.repo}")
    prog["total"] = sum(size for _, size in files) or spec.approx_bytes

    finished = 0
    current = [0]  # bytes of the file in flight

    class Bar(hub_tqdm):
        """The hub reports progress through tqdm bars. Plain HTTP makes one bar; Xet makes two
        (network bytes + bytes written), so take the furthest one rather than adding them up."""
        def update(self, n=1):
            self._got = getattr(self, "_got", 0) + (n or 0)
            current[0] = max(current[0], self._got)
            prog["done"] = finished + current[0]
            return super().update(n)

    for name, size in files:
        if not isinstance(try_to_load_from_cache(spec.repo, name, revision=spec.revision), str):
            current[0] = 0
            hf_hub_download(spec.repo, name, revision=spec.revision, tqdm_class=Bar)
        finished += size
        prog["done"] = finished
    _save_manifest(spec.key, [n for n, _ in files])
