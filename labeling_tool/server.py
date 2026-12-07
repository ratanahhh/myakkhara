from flask import Flask, jsonify, request, send_from_directory, render_template, send_file
from pathlib import Path
from PIL import Image
import json, uuid, csv, io, zipfile

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
TASKS = DATA / "tasks"
CROPS = DATA / "cropped_line"
TASKS.mkdir(parents=True, exist_ok=True)
CROPS.mkdir(parents=True, exist_ok=True)
app = Flask(__name__)

VALID_TYPES = {"extraction", "transcription"}

def read_json(path, default=None):
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return default

def write_json(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")

def task_path(task_id):
    return TASKS / task_id

def all_tasks():
    result = []
    for p in sorted(TASKS.iterdir()):
        meta = read_json(p / "task.json")
        if meta:
            result.append(meta)
    return result

@app.get("/")
def home():
    return render_template("index.html")

@app.get("/api/tasks")
def list_tasks():
    return jsonify(all_tasks())

@app.get("/api/tasks/<task_id>")
def get_task(task_id):
    p = task_path(task_id)
    meta = read_json(p / "task.json")
    if not meta:
        return jsonify(error="Task not found"), 404
    return jsonify(meta)

@app.get("/media/<task_id>/<path:filename>")
def task_media(task_id, filename):
    folder = task_path(task_id) / "images"
    return send_from_directory(folder, filename)

@app.get("/crops/<path:filename>")
def crop_media(filename):
    return send_from_directory(CROPS, filename)

# ---------- completed / reviewed status ----------

@app.get("/api/task-status")
def task_status():
    """Returns {task_id: true/false} for every task (true = marked completed)."""
    return jsonify({m["id"]: bool(m.get("completed")) for m in all_tasks()})

@app.post("/api/tasks/<task_id>/status")
def set_task_status(task_id):
    """Mark a task as completed (reviewed) or reopen it. Stored in the task's own task.json."""
    p = task_path(task_id)
    meta = read_json(p / "task.json")
    if not meta:
        return jsonify(error="Task not found"), 404
    payload = request.get_json(force=True)
    meta["completed"] = bool(payload.get("completed"))
    write_json(p / "task.json", meta)
    return jsonify(ok=True, completed=meta["completed"])

# ---------- saving work ----------

@app.post("/api/tasks/<task_id>/annotations")
def save_annotations(task_id):
    p = task_path(task_id)
    meta = read_json(p / "task.json")
    if not meta or meta["type"] != "extraction":
        return jsonify(error="Extraction task not found"), 404
    payload = request.get_json(force=True)
    item_name = payload.get("filename")
    if item_name not in meta["items"]:
        return jsonify(error="Image is not part of this task"), 400
    annotations = read_json(p / "annotations.json", {})
    annotations[item_name] = payload.get("boxes", [])
    write_json(p / "annotations.json", annotations)
    return jsonify(ok=True)

@app.post("/api/tasks/<task_id>/transcriptions")
def save_transcriptions(task_id):
    p = task_path(task_id)
    meta = read_json(p / "task.json")
    if not meta or meta["type"] != "transcription":
        return jsonify(error="Transcription task not found"), 404
    payload = request.get_json(force=True)
    name = payload.get("filename")
    if name not in meta["items"]:
        return jsonify(error="Line is not part of this task"), 400
    labels = read_json(p / "transcriptions.json", {})
    labels[name] = payload.get("text", "")
    write_json(p / "transcriptions.json", labels)
    return jsonify(ok=True)

@app.post("/api/tasks/<task_id>/make-crops")
def make_crops(task_id):
    p = task_path(task_id)
    meta = read_json(p / "task.json")
    if not meta or meta["type"] != "extraction":
        return jsonify(error="Extraction task not found"), 404
    annotations = read_json(p / "annotations.json", {})
    made = 0
    for filename, boxes in annotations.items():
        src = p / "images" / filename
        if not src.exists():
            continue
        try:
            image = Image.open(src).convert("RGB")
        except Exception:
            continue
        for i, box in enumerate(boxes, 1):
            x, y, w, h = [float(box[k]) for k in ("x", "y", "w", "h")]
            x1, y1 = max(0, int(x)), max(0, int(y))
            x2, y2 = min(image.width, int(x+w)), min(image.height, int(y+h))
            if x2 <= x1 or y2 <= y1:
                continue
            crop = image.crop((x1, y1, x2, y2))
            outname = f"{task_id}__{Path(filename).stem}__{i:04d}.png"
            crop.save(CROPS / outname)
            made += 1
    return jsonify(ok=True, crops_created=made, crop_folder="data/cropped_line")

# ---------- export ----------

def write_task_export(z, meta, prefix=""):
    """Write one task's export files into the open ZipFile `z`.
    `prefix` is a folder path inside the zip, e.g. "task_001/" (empty for a single-task export)."""
    p = task_path(meta["id"])
    if meta["type"] == "extraction":
        annotations = read_json(p / "annotations.json", {})
        rows = [["filename", "x", "y", "width", "height"]]
        for filename, boxes in annotations.items():
            for b in boxes:
                rows.append([filename, b["x"], b["y"], b["w"], b["h"]])
        out = io.StringIO()
        csv.writer(out).writerows(rows)
        z.writestr(f"{prefix}boxes.csv", out.getvalue())
        z.writestr(f"{prefix}annotations.json", json.dumps(annotations, ensure_ascii=False, indent=2))
    else:
        labels = read_json(p / "transcriptions.json", {})
        out = io.StringIO()
        w = csv.writer(out)
        w.writerow(["filename", "transcription"])
        for filename in meta["items"]:
            w.writerow([filename, labels.get(filename, "")])
        # utf-8-sig so Excel opens Khmer text correctly
        z.writestr(f"{prefix}transcriptions.csv", out.getvalue().encode("utf-8-sig"))
        z.writestr(f"{prefix}transcriptions.json", json.dumps(labels, ensure_ascii=False, indent=2))

@app.get("/api/tasks/export-completed")
def export_completed():
    """Zip every completed task of the requested type (?type=extraction|transcription).
    Each task gets its own folder inside the zip."""
    task_type = request.args.get("type", "extraction")
    if task_type not in VALID_TYPES:
        return jsonify(error=f"Unknown task type: {task_type}"), 400

    completed = [m for m in all_tasks() if m.get("type") == task_type and m.get("completed")]
    if not completed:
        return jsonify(error=f"No completed {task_type} tasks to export."), 404

    mem = io.BytesIO()
    with zipfile.ZipFile(mem, "w", zipfile.ZIP_DEFLATED) as z:
        for meta in completed:
            write_task_export(z, meta, prefix=f"{meta['id']}/")
    mem.seek(0)
    return send_file(mem, mimetype="application/zip", as_attachment=True,
                     download_name=f"completed_{task_type}_tasks.zip")

@app.get("/api/tasks/<task_id>/export")
def export_task(task_id):
    p = task_path(task_id)
    meta = read_json(p / "task.json")
    if not meta:
        return jsonify(error="Task not found"), 404
    mem = io.BytesIO()
    with zipfile.ZipFile(mem, "w", zipfile.ZIP_DEFLATED) as z:
        write_task_export(z, meta)
    mem.seek(0)
    return send_file(mem, mimetype="application/zip", as_attachment=True, download_name=f"{task_id}_export.zip")

# ---------- read routes used by the page ----------

@app.get("/api/tasks/<task_id>/annotation-data")
def annotation_data(task_id):
    p = task_path(task_id)
    meta = read_json(p / "task.json")
    if not meta or meta["type"] != "extraction":
        return jsonify(error="Extraction task not found"), 404
    return jsonify(read_json(p / "annotations.json", {}))

@app.get("/api/tasks/<task_id>/labels")
def labels_data(task_id):
    p = task_path(task_id)
    meta = read_json(p / "task.json")
    if not meta or meta["type"] != "transcription":
        return jsonify(error="Transcription task not found"), 404
    return jsonify(read_json(p / "transcriptions.json", {}))

if __name__ == "__main__":
    app.run(debug=True)