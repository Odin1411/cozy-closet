"""Local-first file storage. Everything lives in ~/.cozy-closet (override with COZY_HOME).

Paths stored in the DB are *relative* so you can move/back up the folder.
"""
from __future__ import annotations

import os
import uuid
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageOps

MEDIA_DIR = Path(os.environ.get("COZY_HOME", Path.home() / ".cozy-closet")).expanduser()
for sub in ("originals", "cutouts", "generated", "profile", "backgrounds"):
    (MEDIA_DIR / sub).mkdir(parents=True, exist_ok=True)

# 📷 photos you save from the app land here, with readable names ("Cosy Sunday.png")
PHOTOS_DIR = MEDIA_DIR / "saved outfits"
PHOTOS_DIR.mkdir(parents=True, exist_ok=True)

MAX_SIDE = 2048  # phone photos are huge; SAM doesn't need more


def open_upload(data: bytes) -> Image.Image:
    img = Image.open(BytesIO(data))
    img = ImageOps.exif_transpose(img)  # phone photos are often rotated via EXIF
    img = img.convert("RGB")
    img.thumbnail((MAX_SIDE, MAX_SIDE))
    return img


def save_image(img: Image.Image, sub: str, ext: str = "png") -> str:
    rel = f"{sub}/{uuid.uuid4().hex}.{ext}"
    out = img.convert("RGB") if ext in ("jpg", "jpeg") else img
    out.save(MEDIA_DIR / rel, quality=92) if ext in ("jpg", "jpeg") else out.save(MEDIA_DIR / rel)
    return rel


def load(rel: str) -> Image.Image:
    return Image.open(MEDIA_DIR / rel)


def delete(rel: str | None) -> None:
    if rel:
        (MEDIA_DIR / rel).unlink(missing_ok=True)
