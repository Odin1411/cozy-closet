"""Cozy Closet — local API.

Run from backend/:   uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
Endpoints are plain `def` (not async) on purpose: model calls block, and FastAPI runs
sync endpoints in a threadpool so the UI stays responsive.
"""

import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import threading
import uuid
from contextlib import asynccontextmanager
from io import BytesIO
from datetime import datetime, timezone
from typing import Any, Callable, Optional

from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel
from sqlmodel import Session, col, select

from . import imaging, ml, storage
from .db import engine, get_session, init_db
from .models import (Board, BoardIn, Category, Gallery, GalleryIn, GroupIn, Item, ItemGroup, Person, PersonIn, PersonPatch,
                     ItemPatch, ItemStatus, Outfit, OutfitIn, Wardrobe, WardrobeIn)


def _now() -> datetime:
    return datetime.now(timezone.utc)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    with Session(engine) as s:
        if not s.exec(select(Wardrobe)).first():
            s.add(Wardrobe(name="My Closet"))
            s.commit()
        _migrate_legacy_profile(s)
    yield


app = FastAPI(title="Cozy Closet", lifespan=lifespan)
# Local desktop app bound to 127.0.0.1; tighten origins if you ever expose it.
ALLOWED_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173", "tauri://localhost", "http://tauri.localhost"]
app.add_middleware(CORSMiddleware, allow_origins=ALLOWED_ORIGINS, allow_methods=["*"], allow_headers=["*"])
app.mount("/media", StaticFiles(directory=storage.MEDIA_DIR), name="media")


def _get(session: Session, model, id_: int):
    obj = session.get(model, id_)
    if not obj:
        raise HTTPException(404, f"{model.__name__} {id_} not found")
    return obj


def _attach_cutout(session: Session, item: Item, cutout, already_tidy: bool = False) -> None:
    if not already_tidy:
        cutout = imaging.tidy(cutout)
    item.cutout_path = storage.save_image(cutout, "cutouts")
    item.color_hex = imaging.dominant_color(cutout)
    session.add(item)
    session.commit()
    session.refresh(item)


# ---------------- wardrobes ----------------

@app.get("/wardrobes", response_model=list[Wardrobe])
def list_wardrobes(session: Session = Depends(get_session)):
    return session.exec(select(Wardrobe)).all()


@app.post("/wardrobes", response_model=Wardrobe)
def create_wardrobe(body: WardrobeIn, session: Session = Depends(get_session)):
    w = Wardrobe(**body.model_dump())
    session.add(w)
    session.commit()
    session.refresh(w)
    return w


@app.patch("/wardrobes/{wardrobe_id}", response_model=Wardrobe)
def rename_wardrobe(wardrobe_id: int, body: WardrobeIn, session: Session = Depends(get_session)):
    w = _get(session, Wardrobe, wardrobe_id)
    w.name = body.name.strip() or w.name
    session.add(w)
    session.commit()
    session.refresh(w)
    return w


# A wardrobe holds clothes. Outfits, plans, galleries (and groups) are shared by all wardrobes and can
# mix clothes from several; their wardrobe_id only records where they were made.
_SHARED = (Outfit, Board, Gallery, ItemGroup)


@app.get("/wardrobes/{wardrobe_id}/counts")
def wardrobe_counts(wardrobe_id: int, session: Session = Depends(get_session)) -> dict[str, int]:
    """How much is in a wardrobe (shown before deleting it): its clothes, and how many saved
    outfits and plans use some of them."""
    ids = set(session.exec(select(Item.id).where(Item.wardrobe_id == wardrobe_id)).all())
    outfits = sum(1 for o in session.exec(select(Outfit)).all() if any(l.get("item_id") in ids for l in o.layers))
    plans = sum(1 for b in session.exec(select(Board)).all() if any(p.get("item_id") in ids for p in b.placements))
    return {"items": len(ids), "outfits_using": outfits, "plans_using": plans}


@app.delete("/wardrobes/{wardrobe_id}")
def delete_wardrobe(wardrobe_id: int, session: Session = Depends(get_session)):
    """Delete a wardrobe and its clothes (with their pictures). Saved outfits and plans stay, minus
    those clothes; whatever was made in this wardrobe is kept under another one. The last wardrobe
    can't be deleted."""
    w = _get(session, Wardrobe, wardrobe_id)
    others = [i for i in session.exec(select(Wardrobe.id)).all() if i != wardrobe_id]
    if not others:
        raise HTTPException(400, "You can't delete your only wardrobe")
    gone: set[int] = set()
    for item in session.exec(select(Item).where(Item.wardrobe_id == wardrobe_id)).all():
        storage.delete(item.original_path)
        storage.delete(item.cutout_path)
        gone.add(item.id)
        session.delete(item)
    for model in _SHARED:
        for obj in session.exec(select(model)).all():
            # new lists (not edits in place), so the JSON columns get saved
            if isinstance(obj, Outfit):
                obj.layers = [l for l in obj.layers if l.get("item_id") not in gone]
            elif isinstance(obj, Board):
                obj.placements = [p for p in obj.placements if p.get("item_id") not in gone]
            elif isinstance(obj, ItemGroup):
                obj.item_ids = [i for i in obj.item_ids if i not in gone]
            if obj.wardrobe_id == wardrobe_id:
                obj.wardrobe_id = others[0]
            session.add(obj)
    session.delete(w)
    session.commit()
    return {"ok": True}


# ---------------- items ----------------

def _need_model(key: str) -> None:
    """503 "model missing" when an AI feature's model isn't downloaded (🧠 AI models), instead of the
    AI library quietly downloading it on first use with no progress bar."""
    from .ml import downloads
    if not downloads.is_installed(key):
        label = downloads.BY_KEY[key].label
        raise HTTPException(503, f"model missing: download “{label}” in 🧠 AI models")


@app.get("/items", response_model=list[Item])
def list_items(wardrobe_id: Optional[int] = None, status: Optional[ItemStatus] = None,
               session: Session = Depends(get_session)):
    """Clothes of one wardrobe, or of all of them (no wardrobe_id): outfits can mix wardrobes."""
    q = select(Item)
    if wardrobe_id is not None:
        q = q.where(Item.wardrobe_id == wardrobe_id)
    if status:
        q = q.where(Item.status == status)
    return session.exec(q.order_by(col(Item.created_at).desc())).all()


@app.post("/items/upload", response_model=Item)
def upload_item(
    file: UploadFile = File(...),
    wardrobe_id: int = Form(...),
    category: Optional[Category] = Form(None),  # usually set afterwards in the form (or ✨ autofill)
    status: ItemStatus = Form(ItemStatus.owned),
    name: str = Form(""),
    keep_background: bool = Form(False),  # ➕ "just add": use the photo as-is, no cut-out
    session: Session = Depends(get_session),
):
    img = storage.open_upload(file.file.read())
    if keep_background:
        picture = img.convert("RGBA")  # fully opaque, so tidy() keeps the whole photo
    else:
        _need_model("refine")
        picture = ml.segmenter().auto(img)
    item = Item(wardrobe_id=wardrobe_id, category=category or Category.top, status=status,
                name=name.strip() or "New item")
    item.original_path = storage.save_image(img, "originals", ext="jpg")
    _attach_cutout(session, item, picture)
    return item


@app.post("/items/{item_id}/suggest")
def suggest_item(item_id: int, session: Session = Depends(get_session)):
    """✨ Autofill: suggest {name, category, color} for an item. Saves nothing — the UI decides."""
    item = _get(session, Item, item_id)
    if not item.cutout_path:
        raise HTTPException(400, "item has no picture")
    _need_model("naming")
    try:
        describer = ml.describer()
    except Exception as e:  # packages missing, model not downloaded and offline, …
        raise HTTPException(503, f"autofill unavailable — needs torch + transformers and the model ({e})")
    return describer.describe(storage.load(item.cutout_path))


class OutfitNamesIn(BaseModel):
    item_ids: list[int]


@app.post("/outfits/suggest-names")
def suggest_outfit_names(body: OutfitNamesIn, session: Session = Depends(get_session)):
    """✨ A few name ideas for an outfit (saved or not), from the names of its pieces. Saves nothing."""
    pieces = []
    for item_id in dict.fromkeys(body.item_ids):  # each piece once, in order
        item = session.get(Item, item_id)
        if item:  # an unnamed piece is described by its colour and kind ("red shoes")
            pieces.append(item.name.strip() or f"{item.color} {item.category.value}".strip())
    if not pieces:
        raise HTTPException(400, "the outfit has no pieces")
    _need_model("outfit_names")
    try:
        namer = ml.outfit_namer()
    except Exception as e:  # packages missing, model not downloaded and offline, …
        raise HTTPException(503, f"outfit names unavailable — needs torch + transformers and the model ({e})")
    return {"names": namer.names(pieces)}


class Point(BaseModel):
    x: float
    y: float
    label: int = 1


class RecutIn(BaseModel):
    points: list[Point] = []
    keep_background: bool = False  # undo: use the whole original photo again


@app.post("/items/{item_id}/recut", response_model=Item)
def recut_item(item_id: int, body: RecutIn, session: Session = Depends(get_session)):
    item = _get(session, Item, item_id)
    if not item.original_path:
        raise HTTPException(400, "item has no original photo")
    img = storage.load(item.original_path).convert("RGB")
    if body.keep_background:
        cutout = img.convert("RGBA")
    elif body.points:
        _need_model("refine")
        seg = ml.segmenter()
        try:
            seg._sam2_model()  # load first, so "not downloaded" is told apart from a failed cut
        except Exception as e:
            raise HTTPException(503, f"point refining needs the SAM 2 model — get it from “⬇️ AI models” ({e})")
        cutout = seg.with_points(img, [(p.x, p.y, p.label) for p in body.points], key=item.original_path)
    else:
        _need_model("refine")
        cutout = ml.segmenter().auto(img)
    old = item.cutout_path
    _attach_cutout(session, item, cutout)
    storage.delete(old)
    return item


@app.patch("/items/{item_id}", response_model=Item)
def update_item(item_id: int, patch: ItemPatch, session: Session = Depends(get_session)):
    item = _get(session, Item, item_id)
    for k, v in patch.model_dump(exclude_unset=True).items():
        setattr(item, k, v)
    session.add(item)
    session.commit()
    session.refresh(item)
    return item


@app.delete("/items/{item_id}")
def delete_item(item_id: int, session: Session = Depends(get_session)):
    item = _get(session, Item, item_id)
    for p in (item.original_path, item.cutout_path):
        storage.delete(p)
    session.delete(item)
    session.commit()
    return {"ok": True}


# ---------------- picture from a link (Ctrl+V of a copied image address) ----------------

FETCH_MAX_BYTES = 20 * 1024 * 1024


@app.get("/fetch-image")
def fetch_image(url: str):
    """Download a picture from a web address for the app. Many sites' "copy" buttons only copy a link,
    and browsers won't let the page download other sites' pictures itself (CORS); this backend can.
    Only http(s), only real images (checked by opening them), at most 20 MB."""
    if urllib.parse.urlparse(url).scheme not in ("http", "https"):
        raise HTTPException(400, "only http(s) links")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; CozyCloset)", "Accept": "image/*,*/*;q=0.8"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            data = r.read(FETCH_MAX_BYTES + 1)
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        raise HTTPException(502, f"couldn't download it ({e})")
    if len(data) > FETCH_MAX_BYTES:
        raise HTTPException(413, "that picture is too big (over 20 MB)")
    try:
        with Image.open(BytesIO(data)) as im:
            fmt = (im.format or "png").lower()
            im.verify()
    except Exception:
        raise HTTPException(415, "that link isn't a picture")
    return Response(data, media_type=f"image/{'jpeg' if fmt == 'jpg' else fmt}")


@app.get("/clipboard-image")
def clipboard_image():
    """The picture on this computer's clipboard, read by the backend itself (it runs on the same
    computer). Ctrl+V falls back to this when the browser hands the page an empty clipboard, which
    happens with some apps' copies. Also takes a picture *file* copied in Explorer. 204 if none."""
    try:
        from PIL import ImageGrab
        clip = ImageGrab.grabclipboard()
    except Exception:
        clip = None
    img = None
    if isinstance(clip, Image.Image):
        img = clip
    elif isinstance(clip, list):  # files copied in Explorer: the first one that opens as a picture
        for p in clip:
            try:
                img = Image.open(p)
                img.load()
                break
            except Exception:
                img = None
    if img is None:
        return Response(status_code=204)
    buf = BytesIO()
    img.save(buf, "PNG")
    return Response(buf.getvalue(), media_type="image/png")


# ---------------- people (faces on the mannequin) ----------------

FACE_SIZE = 512  # the face is shown ~50 px tall; 512 is plenty and keeps the file small
HEAD_SCALE_MIN, HEAD_SCALE_MAX = 0.6, 2.0
MAX_PEOPLE = 12  # the 👥 People overlay has 12 slots (frontend MAX_PEOPLE)
# mannequin body limits (keep in sync with frontend BODY_LIMITS)
BODY_LIMITS = {"shoulder_width": (0.75, 1.35), "waist_width": (0.7, 1.4), "hip_width": (0.75, 1.4),
               "height": (0.85, 1.15)}
_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
LEGACY_PROFILE = storage.MEDIA_DIR / "profile.json"  # the single face from before there were people


def _migrate_legacy_profile(session: Session) -> None:
    """The one saved face from before becomes a person called "Me" (once)."""
    if session.exec(select(Person)).first() or not LEGACY_PROFILE.exists():
        return
    try:
        old = json.loads(LEGACY_PROFILE.read_text())
    except (OSError, ValueError):
        return
    if old.get("face_path") or old.get("head_scale", 1.0) != 1.0:
        session.add(Person(name="Me", face_path=old.get("face_path"), head_scale=old.get("head_scale", 1.0)))
        session.commit()
    LEGACY_PROFILE.rename(LEGACY_PROFILE.with_suffix(".json.migrated"))


def _clamp_head(v: float) -> float:
    return round(min(HEAD_SCALE_MAX, max(HEAD_SCALE_MIN, v)), 3)


@app.get("/people", response_model=list[Person])
def list_people(session: Session = Depends(get_session)):
    return session.exec(select(Person).order_by(col(Person.created_at))).all()


@app.post("/people", response_model=Person)
def create_person(body: PersonIn, session: Session = Depends(get_session)):
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "a person needs a name")
    if len(session.exec(select(Person)).all()) >= MAX_PEOPLE:
        raise HTTPException(400, f"there's room for {MAX_PEOPLE} people — delete someone first")
    person = Person(name=name[:40])
    session.add(person)
    session.commit()
    session.refresh(person)
    return person


@app.patch("/people/{person_id}", response_model=Person)
def update_person(person_id: int, patch: PersonPatch, session: Session = Depends(get_session)):
    person = _get(session, Person, person_id)
    if patch.name is not None and patch.name.strip():
        person.name = patch.name.strip()[:40]
    if patch.head_scale is not None:
        person.head_scale = _clamp_head(patch.head_scale)
    for field, (lo, hi) in BODY_LIMITS.items():
        v = getattr(patch, field)
        if v is not None:
            setattr(person, field, round(min(hi, max(lo, v)), 3))
    if patch.skin_color is not None:
        if not _HEX.match(patch.skin_color):
            raise HTTPException(400, "skin_color must look like #rrggbb")
        person.skin_color = patch.skin_color.lower()
    session.add(person)
    session.commit()
    session.refresh(person)
    return person


@app.post("/people/{person_id}/face", response_model=Person)
def set_face(person_id: int, file: UploadFile = File(...), session: Session = Depends(get_session)):
    """The already circle-cropped face (PNG with transparent corners) from the face dialog."""
    person = _get(session, Person, person_id)
    try:
        img = Image.open(BytesIO(file.file.read()))
        img.load()
    except Exception:
        raise HTTPException(400, "that doesn't look like an image")
    img = img.convert("RGBA")
    img.thumbnail((FACE_SIZE, FACE_SIZE))
    old = person.face_path
    person.face_path = storage.save_image(img, "profile")  # new name each time, so browsers don't show a cached old face
    session.add(person)
    session.commit()
    session.refresh(person)
    storage.delete(old)
    return person


@app.delete("/people/{person_id}/face", response_model=Person)
def delete_face(person_id: int, session: Session = Depends(get_session)):
    person = _get(session, Person, person_id)
    storage.delete(person.face_path)
    person.face_path = None
    session.add(person)
    session.commit()
    session.refresh(person)
    return person


@app.delete("/people/{person_id}")
def delete_person(person_id: int, session: Session = Depends(get_session)):
    person = _get(session, Person, person_id)
    storage.delete(person.face_path)
    session.delete(person)
    session.commit()
    return {"ok": True}


# ---------------- 🎨 your own outfit backgrounds ----------------
# An outfit using one has background = "img:backgrounds/<file>.jpg" (see OUTFIT_BACKGROUNDS in the frontend).

BG_PREFIX = "img:"


@app.get("/backgrounds")
def list_backgrounds() -> list[str]:
    """Your uploaded backgrounds (paths relative to the media folder), newest first."""
    files = sorted((storage.MEDIA_DIR / "backgrounds").glob("*.jpg"), key=lambda p: p.stat().st_mtime, reverse=True)
    return [f"backgrounds/{p.name}" for p in files]


@app.post("/backgrounds")
def upload_background(file: UploadFile = File(...)):
    try:
        img = storage.open_upload(file.file.read())  # EXIF-rotated, RGB, at most 2048 px
    except Exception:
        raise HTTPException(400, "That isn't a picture")
    return {"path": storage.save_image(img, "backgrounds", ext="jpg")}


@app.delete("/backgrounds")
def delete_background(path: str, session: Session = Depends(get_session)):
    """Remove an uploaded background; outfits that used it go back to the default (the mint rug)."""
    if not re.fullmatch(r"backgrounds/[0-9a-f]{32}\.jpg", path):
        raise HTTPException(400, "Not one of your backgrounds")
    storage.delete(path)
    for outfit in session.exec(select(Outfit).where(Outfit.background == BG_PREFIX + path)).all():
        outfit.background = ""
        session.add(outfit)
    session.commit()
    return {"ok": True}


# ---------------- 📷 photos saved to the computer ----------------

@app.post("/photos")
def save_photo(file: UploadFile = File(...), name: str = Form("outfit")):
    """Keep a photo (PNG) in ~/.cozy-closet/saved outfits, named after the outfit or plan.
    An existing file is never overwritten: the new one becomes "Name (2).png"."""
    try:
        img = Image.open(BytesIO(file.file.read()))
        img.load()
    except Exception:
        raise HTTPException(400, "That isn't a picture")
    base = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", name).strip(" .")[:80] or "outfit"
    path, n = storage.PHOTOS_DIR / f"{base}.png", 2
    while path.exists():
        path, n = storage.PHOTOS_DIR / f"{base} ({n}).png", n + 1
    img.save(path, "PNG")
    return {"file": path.name, "folder": str(storage.PHOTOS_DIR)}


@app.post("/photos/open-folder")
def open_photos_folder():
    """Show the saved-photos folder in Explorer / Finder / the file manager."""
    folder = str(storage.PHOTOS_DIR)
    if sys.platform == "win32":
        os.startfile(folder)  # type: ignore[attr-defined]
    else:
        subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", folder])
    return {"ok": True}


# ---------------- groups, boards, outfits, galleries ----------------

def _crud(prefix: str, model, body_model, on_delete: Optional[Callable[[Session, Any], None]] = None):
    """Tiny generic CRUD so boards/outfits/groups don't need 4 copies of the same code.
    `on_delete(session, obj)` tidies up around an object right before it's deleted."""

    @app.get(f"/{prefix}", response_model=list[model], name=f"list_{prefix}")
    def _list(wardrobe_id: Optional[int] = None, session: Session = Depends(get_session)):
        q = select(model)  # no wardrobe_id: all of them (outfits, plans and galleries are shared)
        if wardrobe_id is not None:
            q = q.where(model.wardrobe_id == wardrobe_id)
        return session.exec(q).all()

    @app.post(f"/{prefix}", response_model=model, name=f"create_{prefix}")
    def _create(body: body_model, session: Session = Depends(get_session)):  # type: ignore[valid-type]
        obj = model(**body.model_dump())
        session.add(obj)
        session.commit()
        session.refresh(obj)
        return obj

    @app.put(f"/{prefix}/{{obj_id}}", response_model=model, name=f"update_{prefix}")
    def _update(obj_id: int, body: body_model, session: Session = Depends(get_session)):  # type: ignore[valid-type]
        obj = _get(session, model, obj_id)
        for k, v in body.model_dump().items():
            setattr(obj, k, v)
        if hasattr(obj, "updated_at"):
            obj.updated_at = _now()
        session.add(obj)
        session.commit()
        session.refresh(obj)
        return obj

    @app.delete(f"/{prefix}/{{obj_id}}", name=f"delete_{prefix}")
    def _delete(obj_id: int, session: Session = Depends(get_session)):
        obj = _get(session, model, obj_id)
        if on_delete:
            on_delete(session, obj)
        session.delete(obj)
        session.commit()
        return {"ok": True}


def _forget_outfit(session: Session, outfit: Outfit) -> None:
    """A deleted outfit leaves every gallery it was in (and an old render picture, from when there were renders, goes too)."""
    for g in session.exec(select(Gallery)).all():
        if outfit.id in g.outfit_ids:
            g.outfit_ids = [i for i in g.outfit_ids if i != outfit.id]  # a new list, so the JSON column saves
            session.add(g)
    storage.delete(outfit.render_path)


_crud("boards", Board, BoardIn)
_crud("outfits", Outfit, OutfitIn, on_delete=_forget_outfit)
_crud("groups", ItemGroup, GroupIn)
_crud("galleries", Gallery, GalleryIn)


# ---------------- AI model downloads (first-run popup) ----------------

class ModelDownloadIn(BaseModel):
    keys: Optional[list[str]] = None  # None = every missing model


@app.get("/models")
def models_status():
    from .ml import downloads
    return downloads.status()


@app.delete("/models/{key}")
def models_delete(key: str):
    """Delete a downloaded model from this computer (it can be downloaded again any time)."""
    from .ml import downloads
    if key not in downloads.BY_KEY:
        raise HTTPException(404, f"no model called {key}")
    try:
        freed = downloads.delete(key)
    except RuntimeError as e:
        raise HTTPException(409, str(e))
    return {"freed": freed, "models": downloads.status()}


@app.post("/models/download")
def models_download(body: ModelDownloadIn):
    from .ml import downloads
    downloads.start(body.keys)
    return downloads.status()


# ---------------- background jobs (✨ dream up) ----------------

JOBS: dict[str, dict[str, Any]] = {}
_gpu_lock = threading.Lock()  # one heavy model call at a time


def _new_job() -> dict[str, Any]:
    jid = uuid.uuid4().hex[:12]
    JOBS[jid] = {"id": jid, "status": "queued"}
    return JOBS[jid]


def _run(job: dict[str, Any], fn: Callable[..., Any], *args) -> None:
    job["status"] = "running"
    try:
        with _gpu_lock:
            job["result"] = fn(*args)
        job["status"] = "done"
    except Exception as e:
        job.update(status="error", error=repr(e))


@app.get("/jobs/{job_id}")
def get_job(job_id: str):
    if job_id not in JOBS:
        raise HTTPException(404, "unknown job")
    return JOBS[job_id]


class GenerateIn(BaseModel):
    wardrobe_id: int
    prompt: str
    category: Category
    status: ItemStatus = ItemStatus.wishlist  # where the dreamed item goes (Closet or Wishlist)
    seed: Optional[int] = None


def _generate(body: GenerateIn) -> dict:
    raw = ml.generator().generate(body.prompt, body.category.value, body.seed)
    # kept whole, background and all: you cut it out afterwards with SAM 2 points (🎯 in Dream up / the item card)
    picture = raw.convert("RGBA")
    # category stays what the user asked for; only borrow the name + colour
    s_ = ml.autofill(picture, category=body.category.value)
    with Session(engine) as s:
        item = Item(wardrobe_id=body.wardrobe_id, name=s_.get("name") or body.prompt[:40], category=body.category,
                    color=s_.get("color", ""), status=body.status, ai_generated=True,
                    notes=f"Dreamed from: {body.prompt}")
        item.original_path = storage.save_image(raw, "generated", ext="jpg")
        _attach_cutout(s, item, picture)
        return item.model_dump(mode="json")


@app.post("/generate")
def generate_item(body: GenerateIn, tasks: BackgroundTasks):
    _need_model("dream")  # checked before the job starts, so the dialog can say so straight away
    job = _new_job()
    tasks.add_task(_run, job, _generate, body)
    return job
