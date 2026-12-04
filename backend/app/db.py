from sqlmodel import Session, SQLModel, create_engine

from .storage import MEDIA_DIR

engine = create_engine(
    f"sqlite:///{MEDIA_DIR / 'closet.db'}",
    connect_args={"check_same_thread": False},  # background jobs use other threads
)


def init_db() -> None:
    from . import models  # noqa: F401  (register tables)
    SQLModel.metadata.create_all(engine)
    with engine.begin() as conn:
        # leftover from the removed DINOv2 "similar items" feature
        conn.exec_driver_sql("DROP TABLE IF EXISTS itemembedding")
        # create_all() doesn't add columns to an existing table, so add new ones by hand
        cols = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(item)")}
        if "color" not in cols:
            conn.exec_driver_sql("ALTER TABLE item ADD COLUMN color VARCHAR NOT NULL DEFAULT ''")
        if "ai_generated" not in cols:
            conn.exec_driver_sql("ALTER TABLE item ADD COLUMN ai_generated BOOLEAN NOT NULL DEFAULT 0")
        # undo the short-lived "two picture versions per item" columns (Dec 2026); keep each item's shown picture
        if "display" in cols:
            _drop_item_versions(conn)
        # the "✨ Dreamed" and "🛍️ To buy" tabs are gone: dreamed items keep a ✨ and go to the wishlist
        conn.exec_driver_sql("UPDATE item SET status = 'wishlist', ai_generated = 1 WHERE status = 'generated'")
        conn.exec_driver_sql("UPDATE item SET status = 'wishlist' WHERE status = 'to_buy'")
        # an outfit's backdrop in the gallery (added after the outfit table existed)
        ocols = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(outfit)")}
        if ocols and "background" not in ocols:
            conn.exec_driver_sql("ALTER TABLE outfit ADD COLUMN background VARCHAR NOT NULL DEFAULT ''")
        # each person's mannequin body (added after the person table existed)
        pcols = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(person)")}
        for col, ddl in [("skin_color", "VARCHAR NOT NULL DEFAULT '#f6e3d6'"), ("shoulder_width", "FLOAT NOT NULL DEFAULT 1.0"), ("waist_width", "FLOAT NOT NULL DEFAULT 1.0"),
                         ("hip_width", "FLOAT NOT NULL DEFAULT 1.0"), ("height", "FLOAT NOT NULL DEFAULT 1.0")]:
            if pcols and col not in pcols:
                conn.exec_driver_sql(f"ALTER TABLE person ADD COLUMN {col} {ddl}")
        # undo the short-lived "two face versions" columns (Dec 2026): keep the round face
        if "face_show" in pcols:
            _drop_face_versions(conn)


def _drop_item_versions(conn) -> None:
    """Delete the extra picture files those columns pointed to (not the shown one), then the columns."""
    from .storage import MEDIA_DIR
    for shown, shape, photo in conn.exec_driver_sql("SELECT cutout_path, shape_path, photo_path FROM item").fetchall():
        for rel in {shape, photo} - {shown, None}:
            (MEDIA_DIR / rel).unlink(missing_ok=True)
    for col in ("shape_path", "photo_path", "photo_crop", "crop_box", "display"):
        conn.exec_driver_sql(f"ALTER TABLE item DROP COLUMN {col}")


def _drop_face_versions(conn) -> None:
    """face_path goes back to the round face; the rectangle files are deleted, then the columns."""
    from .storage import MEDIA_DIR
    for pid, shown, rnd, photo in conn.exec_driver_sql("SELECT id, face_path, face_round, face_photo FROM person").fetchall():
        keep = rnd or (shown if shown != photo else None)
        for rel in {shown, photo} - {keep, None}:
            (MEDIA_DIR / rel).unlink(missing_ok=True)
        conn.exec_driver_sql("UPDATE person SET face_path = ? WHERE id = ?", (keep, pid))
    for col in ("face_round", "face_photo", "face_show"):
        conn.exec_driver_sql(f"ALTER TABLE person DROP COLUMN {col}")


def get_session():
    with Session(engine) as session:
        yield session
