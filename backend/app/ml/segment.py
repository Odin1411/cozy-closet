"""Garment cut-outs, all with SAM 2.1 (Segment Anything 2.1, in transformers).

1. auto()        "✂️ cut it out": SAM 2.1 with one "keep" click in the middle of the photo
                 (garments are usually centred). Fix it afterwards with clicks if needed.
2. with_points() "that's not quite right" -> SAM 2.1 click refinement
                 (positive clicks = keep, shift-click = remove). Uses the SAM 2 built into
                 transformers, so no separate install; the photo is analysed once per item and
                 each click only runs the fast mask step (~0.1 s on a laptop GPU).
"""
from __future__ import annotations

from typing import Optional

from PIL import Image

from .. import imaging
from . import pick_device

# SAM 2.1 (Apache 2.0, 176 MB) for every cut-out. The published checkpoint is the video
# variant; Sam2Model loads its image part (transformers warns about that, harmlessly).
SAM2_REPO = "facebook/sam2.1-hiera-small"


class Segmenter:
    def __init__(self, sam2_id: str = SAM2_REPO):
        self.sam2_id = sam2_id
        self._sam2 = None
        self._sam2_proc = None
        self._sam2_device = "cpu"
        self._sam2_key: Optional[str] = None   # which photo the cached embeddings belong to
        self._sam2_emb = None

    # ---------- lazy loaders ----------
    def _sam2_model(self):
        if self._sam2 is None:
            from transformers import Sam2Model, Sam2Processor
            from transformers.utils import logging as hf_logging
            self._sam2_device = pick_device()
            self._sam2_proc = Sam2Processor.from_pretrained(self.sam2_id)
            level = hf_logging.get_verbosity()
            hf_logging.set_verbosity_error()  # hide the harmless "sam2_video into Sam2Model" warning
            try:
                self._sam2 = Sam2Model.from_pretrained(self.sam2_id).eval().to(self._sam2_device)
            finally:
                hf_logging.set_verbosity(level)
            print(f"[segment] SAM 2 on {self._sam2_device}")
        return self._sam2, self._sam2_proc

    # ---------- public API ----------
    def auto(self, img: Image.Image) -> Image.Image:
        """The automatic cut-out: SAM 2.1 with one "keep" click in the middle of the photo
        (garments are usually centred; one click is ambiguous, so SAM picks the best of 3 masks).
        For a photo of someone wearing the garment, refine afterwards with points (with_points)."""
        return self.with_points(img, [(img.width / 2, img.height / 2, 1)])

    def with_points(self, img: Image.Image, points: list[tuple[float, float, int]],
                    key: Optional[str] = None) -> Image.Image:
        """points: (x, y, label) in original-image pixels; label 1 = keep, 0 = remove.
        `key` (e.g. the file path) lets us skip re-encoding the same image on every click —
        the image encoder is the slow part, the mask decoder is ~instant."""
        import torch
        model, proc = self._sam2_model()
        rgb = img.convert("RGB")
        dev = self._sam2_device
        with torch.inference_mode():
            if key is None or key != self._sam2_key or self._sam2_emb is None:
                enc = proc(images=rgb, return_tensors="pt").to(dev)
                self._sam2_emb = model.get_image_embeddings(enc["pixel_values"])
                self._sam2_key = key
            # nesting: [image][object][point][x, y] and [image][object][label]
            inp = proc(images=rgb, input_points=[[[[float(x), float(y)] for x, y, _ in points]]],
                       input_labels=[[[int(lab) for _, _, lab in points]]], return_tensors="pt").to(dev)
            out = model(input_points=inp["input_points"], input_labels=inp["input_labels"],
                        image_embeddings=self._sam2_emb,
                        multimask_output=len(points) == 1)  # 1 click is ambiguous -> best of 3
            masks = proc.post_process_masks(out.pred_masks.cpu(), inp["original_sizes"])[0]  # (objects, masks, H, W)
            best = int(out.iou_scores[0, 0].argmax())
        return imaging.apply_mask(img, masks[0, best].numpy() > 0)
