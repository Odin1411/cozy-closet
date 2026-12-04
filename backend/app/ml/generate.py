"""'✨ Dream up' a new item -> saved to the Closet or Wishlist, marked ai_generated (✨ star).

Uses a fast text-to-image diffusion model rather than a GAN: you get text control
("oversized cream cable-knit cardigan") and much better quality. The output is
then run through the same cut-out pipeline as real photos, so dreamed items behave
exactly like real ones on the table and mannequin.

Fun GAN extension (see README): a StyleGAN trained on product shots gives you a
smooth latent space -> "blend these two jackets" sliders.
"""
from __future__ import annotations

from typing import Optional

from PIL import Image

from . import pick_device

TEMPLATE = ("product photo of a single {category}: {prompt}. flat lay, centered, whole garment "
            "visible, plain white background, soft studio lighting")


class Generator:
    def __init__(self, model_id: str = "stabilityai/sd-turbo"):
        import torch
        from diffusers import AutoPipelineForText2Image
        dev = pick_device()
        half = dev != "cpu"
        self.pipe = AutoPipelineForText2Image.from_pretrained(
            model_id,
            torch_dtype=torch.float16 if half else torch.float32,
            variant="fp16" if half else None,
        ).to(dev)

    def generate(self, prompt: str, category: str, seed: Optional[int] = None) -> Image.Image:
        import torch
        g = torch.Generator("cpu").manual_seed(seed) if seed is not None else None
        # sd-turbo: 1-4 steps, no CFG, 512px (its native size)
        return self.pipe(
            prompt=TEMPLATE.format(category=category, prompt=prompt),
            num_inference_steps=2, guidance_scale=0.0, width=512, height=512, generator=g,
        ).images[0]
