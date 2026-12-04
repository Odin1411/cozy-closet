# 🎀 Cozy Closet

A local wardrobe app: add clothes → auto cut-out → drag them around a cozy room
(wardrobe · planning table · mannequin) → save plans and outfits to a gallery or your own local folder. Wishlists and AI-generated clothing. The app supports creating outfits for several people and customizing mannequin body type and skin tone. 

The inspiration behind this project is me not keeping track of what's in my wardrobe. With this app I can add all my clothes, plan cute outfits, find new combinations and plan for future purchases! 
 

<img src="docs/closet_image.png" alt="Cozy Closet" width="700">

*The clothes in the picture are AI-generated with SD-Turbo, and the faces are from [This Person Does Not Exist](https://thispersondoesnotexist.com).*

## Run it

```bash
# backend
cd backend
python -m venv .venv && source .venv/bin/activate 
#.venv\Scripts\Activate.ps1 in Windows powershell
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

# frontend
cd frontend && npm install && npm run dev     # http://localhost:5173
```

Data lives in `~/.cozy-closet/` (SQLite + images); photos you save with 📷 / 📸 go to `~/.cozy-closet/saved outfits/`. Set `COZY_HOME` to move it.

## Architecture

```
React + Konva (the room UI)  ──HTTP──▶  FastAPI (127.0.0.1:8000)
  Closet.tsx        wardrobe, status tabs, category drawers       ├─ SQLite (SQLModel)
  PlanningTable.tsx free canvas, move/scale/rotate, snapshot      ├─ ~/.cozy-closet/{originals,cutouts,generated}
  Mannequin.tsx     paper-doll slots, 🖼️ gallery, 📷           └─ ml/ (lazy-loaded singletons)
  AddItemModal      just add / cut out + ✨                           segment.py  SAM 2.1 (auto: a click in the middle · clicks to fix)
  DreamModal        text → new item                                   describe.py SmolVLM-500M → ✨ autofill name, category, colour
  ItemDetail        edit, move wardrobe, "I bought it!"               outfit_names.py Qwen3-VL-2B → ✨ outfit name ideas
                                                                      generate.py SD-Turbo → item (cut it out after with SAM clicks)
```

* **One `Item` table, `status` = owned (👗 Closet) | wishlist (💖 Wishlist).** Dreamed items are
  marked `ai_generated` (✨ on the card) and can live in either. Every view works
  with every kind of item; buying something is a one-field update.
* **Models load lazily**, so the app starts instantly and UI work doesn't need a GPU. 


## AI models

Everything AI runs on your own computer. The models are downloaded once from inside the app
(🧠 AI models at the top), and all of them are optional. The app suggests SAM 2.1 (cut-outs) on
first start; without it you can still add clothes with ➕ just add. A feature whose model isn't downloaded says "model missing" and which one to get.

| Model | Made by | Used for | Download size | License |
|---|---|---|---|---|
| [SAM 2.1 (hiera-small)](https://huggingface.co/facebook/sam2.1-hiera-small) | Meta AI | ✂️ cutting clothes out of photos, 🎯 click to fix | ~0.2 GB | Apache 2.0 |
| [SmolVLM-500M-Instruct](https://huggingface.co/HuggingFaceTB/SmolVLM-500M-Instruct) | Hugging Face | ✨ autofill: name, category and colour of an item | ~1 GB | Apache 2.0 |
| [Qwen3-VL-2B-Instruct](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct) | Qwen team, Alibaba Cloud | ✨ name ideas for outfits | ~4.3 GB | Apache 2.0 |
| [SD-Turbo](https://huggingface.co/stabilityai/sd-turbo) | Stability AI | ✨ Dream up: new clothes from a text description | ~2.4 GB* | [Stability AI Community License](https://huggingface.co/stabilityai/sd-turbo) |

\* With an NVIDIA GPU (half precision). Without one, the full-precision files are downloaded instead, about twice the size.

All of them together take about 8 GB of disk space. 

## License

Cozy Closet's code is [MIT](LICENSE).

The AI models are downloaded separately and keep their own licenses:
SAM 2.1 (Apache 2.0), SmolVLM-500M (Apache 2.0), Qwen3-VL-2B-Instruct (Apache 2.0), and SD-Turbo
([Stability AI Community License](https://huggingface.co/stabilityai/sd-turbo): free for
personal and non-commercial use; commercial use has its own terms).
