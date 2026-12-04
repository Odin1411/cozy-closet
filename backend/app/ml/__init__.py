"""Lazy model registry.

Nothing heavy is imported until first use, so the app starts instantly and you
can work on the UI without torch installed. Each model is a singleton.
"""
from functools import lru_cache


def pick_device() -> str:
    import torch
    if torch.cuda.is_available():
        return "cuda"
    if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def free_torch_cache() -> None:
    """Give torch's reserved-but-unused GPU memory back (e.g. before retrying after running out)."""
    try:
        import sys
        if "torch" in sys.modules:  # never import torch just for this
            import torch
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
    except Exception:
        pass


@lru_cache(maxsize=1)
def segmenter():
    from .segment import Segmenter
    return Segmenter()


@lru_cache(maxsize=1)
def describer():
    from .describe import Describer
    return Describer()


@lru_cache(maxsize=1)
def outfit_namer():
    from .outfit_names import OutfitNamer
    return OutfitNamer()


def autofill(rgba, category=None) -> dict:  # not "describe": that name is the describe.py submodule
    """Best-effort ✨ suggestion; {} if the model isn't installed or anything goes wrong."""
    try:
        return describer().describe(rgba, category)
    except Exception as e:
        print(f"[describe] skipped: {e}")
        return {}


@lru_cache(maxsize=1)
def generator():
    from .generate import Generator
    return Generator()


# which loaded singletons hold each downloadable model (see downloads.SPECS); cut-outs and
# point refining share one Segmenter
_LOADERS = {"refine": ["segmenter"], "naming": ["describer"],
            "outfit_names": ["outfit_namer"], "dream": ["generator"]}


def unload(key: str) -> None:
    """Let go of a model in memory (before its files are deleted). It loads again on next use."""
    import gc
    for name in _LOADERS.get(key, []):
        globals()[name].cache_clear()
    gc.collect()  # drop the weights now, so Windows lets go of the files
    free_torch_cache()
