from pathlib import Path
import json
import shutil
import uuid
from datetime import datetime

# ROOT = Path(__file__).resolve().parent

# # Configure source folder here
# SOURCE = ROOT / "data" / "images"

# TASKS = ROOT / "data" / "tasks"
# TRACKER = ROOT / "data" / "imported_images.json"

SOURCE = Path("/My_Akkhara_Project/myakkhara/labeling_tool/images")
TASKS = Path("/My_Akkhara_Project/myakkhara/labeling_tool/data/tasks")
TRACKER = Path("/My_Akkhara_Project/myakkhara/labeling_tool/data/imported_images.json")
SUPPORTED = {
    ".jpg", ".jpeg", ".png", ".tif",
    ".tiff", ".bmp", ".webp"
}


def load_tracker():
    if not TRACKER.exists():
        return set()

    try:
        data = json.loads(TRACKER.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return set(data)
        return set(data.get("imported", []))
    except (json.JSONDecodeError, OSError):
        return set()


def save_tracker(imported):
    TRACKER.parent.mkdir(parents=True, exist_ok=True)
    TRACKER.write_text(
        json.dumps({"imported": sorted(imported)}, indent=2),
        encoding="utf-8"
    )


def create_task(paragraph_folder, image_files):
    task_id = "EXT-" + uuid.uuid4().hex[:8].upper()

    task_folder = TASKS / task_id
    images_dir = task_folder / "images"
    images_dir.mkdir(parents=True, exist_ok=True)

    names = []

    for src in image_files:
        dest = images_dir / src.name

        if dest.exists():
            dest = images_dir / f"{src.stem}_{uuid.uuid4().hex[:6]}{src.suffix}"

        shutil.copy2(src, dest)
        names.append(dest.name)

    paragraph_id = paragraph_folder.name

    meta = {
        "id": task_id,
        "name": f"Line Extraction - {paragraph_id}",
        "type": "extraction",
        "paragraph_id": paragraph_id,
        "source_folder": paragraph_id,
        "items": names,
        "created": datetime.now().isoformat(timespec="seconds")
    }

    (task_folder / "task.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2),
        encoding="utf-8"
    )

    print(f"Created {task_id}: {paragraph_id} ({len(names)} images)")


def main():
    if not SOURCE.is_dir():
        print(f"Folder not found: {SOURCE}")
        return

    imported = load_tracker()

    paragraph_folders = sorted(
        p for p in SOURCE.iterdir() if p.is_dir()
    )

    total_new = 0

    for paragraph_folder in paragraph_folders:

        candidates = sorted(
            p for p in paragraph_folder.iterdir()
            if p.is_file() and p.suffix.lower() in SUPPORTED
        )

        fresh = []

        for image in candidates:
            relative_path = (
                f"{paragraph_folder.name}/{image.name}"
            )

            if relative_path not in imported:
                fresh.append((image, relative_path))

        if not fresh:
            print(f"Skipped {paragraph_folder.name}: no new images")
            continue

        create_task(
            paragraph_folder,
            [item[0] for item in fresh]
        )

        for _, relative_path in fresh:
            imported.add(relative_path)

        total_new += len(fresh)
        save_tracker(imported)

    print(f"\nImport completed! {total_new} new images imported.")


if __name__ == "__main__":
    main()