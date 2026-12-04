"""Data model.

Key idea: there is ONE `Item` table. Whether something is in your closet, on the
wishlist, or AI-dreamed is just `status`. That way every view
(closet, planning table, mannequin) works with every kind of item for free, and
"I bought it!" is a one-field update.
"""

from datetime import datetime, timezone
from enum import Enum
from typing import Any, Optional

from sqlmodel import JSON, Column, Field, SQLModel


def _now() -> datetime:
    return datetime.now(timezone.utc)


class ItemStatus(str, Enum):
    owned = "owned"        # 👗 Closet
    wishlist = "wishlist"  # 💖 Wishlist
    # (there used to be to_buy and generated; db.init_db moves old rows to wishlist)


class Category(str, Enum):
    top = "top"
    bottom = "bottom"
    dress = "dress"
    outerwear = "outerwear"
    shoes = "shoes"
    bag = "bag"
    accessory = "accessory"


# ---------- tables ----------

class Wardrobe(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    theme: str = "blush"
    created_at: datetime = Field(default_factory=_now)


class Item(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    wardrobe_id: int = Field(foreign_key="wardrobe.id", index=True)
    name: str = ""
    category: Category
    status: ItemStatus = Field(default=ItemStatus.owned, index=True)
    original_path: Optional[str] = None   # relative to MEDIA_DIR
    cutout_path: Optional[str] = None     # RGBA png, tightly cropped
    color: str = ""                       # colour name, e.g. "cream" (✨ autofill or typed)
    ai_generated: bool = False            # ✨ dreamed up by the image generator (shown with a star)
    color_hex: Optional[str] = None       # dominant colour of the picture, computed
    tags: list[str] = Field(default_factory=list, sa_column=Column(JSON))
    price: Optional[float] = None
    shop_url: Optional[str] = None
    notes: str = ""
    created_at: datetime = Field(default_factory=_now)


class ItemGroup(SQLModel, table=True):
    """Named groups ("Work week", "Summer capsule")."""
    id: Optional[int] = Field(default=None, primary_key=True)
    wardrobe_id: int = Field(foreign_key="wardrobe.id", index=True)
    name: str
    item_ids: list[int] = Field(default_factory=list, sa_column=Column(JSON))


class Board(SQLModel, table=True):
    """Free-form planning table. placements = [{uid,item_id,x,y,scale,rotation,z}]"""
    id: Optional[int] = Field(default=None, primary_key=True)
    wardrobe_id: int = Field(foreign_key="wardrobe.id", index=True)
    name: str
    placements: list[dict[str, Any]] = Field(default_factory=list, sa_column=Column(JSON))
    updated_at: datetime = Field(default_factory=_now)


class Person(SQLModel, table=True):
    """Someone whose face can go on the mannequin's head ("Me", "Anna", …). Shared by all wardrobes."""
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    face_path: Optional[str] = None   # round PNG, relative to MEDIA_DIR
    head_scale: float = 1.0           # mannequin head size for this person
    # their mannequin's body (1 = the default dress form)
    skin_color: str = "#f6e3d6"
    shoulder_width: float = 1.0
    waist_width: float = 1.0
    hip_width: float = 1.0
    height: float = 1.0
    created_at: datetime = Field(default_factory=_now)


class Outfit(SQLModel, table=True):
    """Mannequin outfit. layers = [{item_id, slot, dx, dy, scale}]"""
    id: Optional[int] = Field(default=None, primary_key=True)
    wardrobe_id: int = Field(foreign_key="wardrobe.id", index=True)
    name: str
    layers: list[dict[str, Any]] = Field(default_factory=list, sa_column=Column(JSON))
    render_path: Optional[str] = None     # unused: renders were removed (kept so older databases still load)
    background: str = ""                  # backdrop in the gallery / photos ("" = the mint rug)
    updated_at: datetime = Field(default_factory=_now)


class Gallery(SQLModel, table=True):
    """A named collection of saved outfits ("Date nights", "Office"). An outfit can be in several."""
    id: Optional[int] = Field(default=None, primary_key=True)
    wardrobe_id: int = Field(foreign_key="wardrobe.id", index=True)
    name: str
    outfit_ids: list[int] = Field(default_factory=list, sa_column=Column(JSON))
    updated_at: datetime = Field(default_factory=_now)


# ---------- request bodies ----------

class WardrobeIn(SQLModel):
    name: str
    theme: str = "blush"


class ItemPatch(SQLModel):
    name: Optional[str] = None
    category: Optional[Category] = None
    color: Optional[str] = None
    status: Optional[ItemStatus] = None
    tags: Optional[list[str]] = None
    price: Optional[float] = None
    shop_url: Optional[str] = None
    notes: Optional[str] = None
    wardrobe_id: Optional[int] = None


class BoardIn(SQLModel):
    wardrobe_id: int
    name: str
    placements: list[dict[str, Any]] = []


class PersonIn(SQLModel):
    name: str


class PersonPatch(SQLModel):
    name: Optional[str] = None
    head_scale: Optional[float] = None
    skin_color: Optional[str] = None
    shoulder_width: Optional[float] = None
    waist_width: Optional[float] = None
    hip_width: Optional[float] = None
    height: Optional[float] = None


class OutfitIn(SQLModel):
    wardrobe_id: int
    name: str
    layers: list[dict[str, Any]] = []
    background: str = ""


class GroupIn(SQLModel):
    wardrobe_id: int
    name: str
    item_ids: list[int] = []


class GalleryIn(SQLModel):
    wardrobe_id: int
    name: str
    outfit_ids: list[int] = []
