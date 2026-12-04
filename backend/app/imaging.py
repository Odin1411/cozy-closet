"""Cheap image helpers (no ML deps)."""
from __future__ import annotations

import numpy as np
from PIL import Image, ImageFilter

def apply_mask(img: Image.Image, mask: np.ndarray, feather: float = 1.0) -> Image.Image:
    alpha = Image.fromarray(mask.astype(np.uint8) * 255)
    if feather:
        alpha = alpha.filter(ImageFilter.GaussianBlur(feather))
    out = img.convert("RGBA")
    out.putalpha(alpha)
    return out


def tidy(rgba: Image.Image, pad_frac: float = 0.04, thresh: int = 12, max_side: int = 1024) -> Image.Image:
    """Crop to the garment's alpha bbox (+padding) so all cutouts scale consistently."""
    a = np.asarray(rgba.getchannel("A"))
    ys, xs = np.nonzero(a > thresh)
    if xs.size == 0:
        return rgba
    pad = int(pad_frac * max(rgba.size))
    box = (
        max(int(xs.min()) - pad, 0),
        max(int(ys.min()) - pad, 0),
        min(int(xs.max()) + pad + 1, rgba.width),
        min(int(ys.max()) + pad + 1, rgba.height),
    )
    out = rgba.crop(box)
    out.thumbnail((max_side, max_side))
    return out


def dominant_color(rgba: Image.Image, k: int = 5) -> str | None:
    arr = np.asarray(rgba.convert("RGBA"))
    px = arr[arr[..., 3] > 200][:, :3]
    if len(px) == 0:
        return None
    if len(px) > 20_000:
        px = px[np.random.default_rng(0).choice(len(px), 20_000, replace=False)]
    q = Image.fromarray(px.reshape(-1, 1, 3).astype(np.uint8)).quantize(colors=k)
    _, best = max(q.getcolors())
    r, g, b = q.getpalette()[best * 3: best * 3 + 3]
    return f"#{r:02x}{g:02x}{b:02x}"


def white_bg(rgba: Image.Image) -> Image.Image:
    bg = Image.new("RGB", rgba.size, (255, 255, 255))
    bg.paste(rgba, mask=rgba.getchannel("A"))
    return bg
