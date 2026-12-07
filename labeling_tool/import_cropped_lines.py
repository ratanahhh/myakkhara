
from pathlib import Path
import json
import shutil
import uuid
from datetime import datetime

# Paths
CROPS = Path("/My_Akkhara_Project/myakkhara/labeling_tool/data/cropped_line")
TASKS = Path("/My_Akkhara_Project/myakkhara/labeling_tool/data/tasks")
TRACKER = Path("/My_Akkhara_Project/myakkhara/labeling_tool/data/imported_crops.json")

# Configuration
LINES_PER_TASK = 10

SUPPORTED = {
    ".jpg", ".jpeg", ".png", ".tif",
    ".tiff", ".bmp", ".webp"
}


def main():
    CROPS.mkdir(parents=True, exist_ok=True)

    imported = (
        json.loads(TRACKER.read_text(encoding="utf-8"))
        if TRACKER.exists() else []
    )

    seen = set(imported)

    fresh = sorted(
        p for p in CROPS.iterdir()
        if p.is_file()
        and p.suffix.lower() in SUPPORTED
        and p.name not in seen
    )

    if not fresh:
        print("No new cropped lines found.")
        return

    total_imported = set()

    for start in range(0, len(fresh), LINES_PER_TASK):
        group = fresh[start:start + LINES_PER_TASK]

        task_id = "TXT-" + uuid.uuid4().hex[:8].upper()

        folder = TASKS / task_id
        images_dir = folder / "images"
        images_dir.mkdir(parents=True, exist_ok=True)

        names = []

        for src in group:
            # Preserve original cropped image filename
            shutil.copy2(src, images_dir / src.name)
            names.append(src.name)
            total_imported.add(src.name)

        meta = {
            "id": task_id,
            "name": f"Text Transcription {task_id}",
            "type": "transcription",
            "items": names,
            "created": datetime.now().isoformat(timespec="seconds")
        }

        (folder / "task.json").write_text(
            json.dumps(meta, ensure_ascii=False, indent=2),
            encoding="utf-8"
        )

        print(f"Created {task_id}: {len(names)} line(s)")

    TRACKER.parent.mkdir(parents=True, exist_ok=True)

    TRACKER.write_text(
        json.dumps(sorted(seen | total_imported), indent=2),
        encoding="utf-8"
    )

    print(f"\nImport completed: {len(total_imported)} new lines.")


if __name__ == "__main__":
    main()
