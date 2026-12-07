# MyAkkhara — task-based Khmer text annotation

This is a local Flask app with two independent task types:

- **Line Extraction**: draw bounding boxes around text lines on full-page images.
- **Text Transcription**: type the Khmer text for one cropped line at a time.

## 1. Install

Python 3.10+ recommended.

```bash
python -m venv .venv
# Windows:
.venv\Scripts\activate
# macOS/Linux:
source .venv/bin/activate

pip install -r requirements.txt
```

## 2. Import full-page images

Put source images in a folder, then run:

```bash
python import_images.py "C:/path/to/page_images" --images-per-task 10
```

The script creates `EXT-...` tasks in `data/tasks/`. It tracks imported **filenames** in
`data/imported_images.json`, so rerunning it skips filenames already imported.
Use unique filenames if different source folders may contain files with the same name.

## 3. Run the app

```bash
python server.py
```

Open http://127.0.0.1:5000

Choose **Line Extraction**, open a task, draw boxes around text lines, and save as you go.
Use **Create Cropped Lines** after annotating to write crops into `data/cropped_line/`.

## 4. Create transcription tasks

After making crops, run:

```bash
python import_cropped_lines.py --lines-per-task 50
```

This creates `TXT-...` tasks. Open **Text Transcription**, choose a task, and type each
line's transcription. Your text is saved when you move between lines or click Save.

## 5. Export

Each task has an **Export ZIP** button:
- Extraction task: `boxes.csv` and `annotations.json`.
- Transcription task: `transcriptions.csv` and `transcriptions.json`.

## Notes / current MVP boundaries

- Annotation coordinates are stored in original image pixels.
- Tasks are created by the Python import scripts, not by uploading files in the browser.
- Import tracking is filename-based as requested. If you reuse filenames for different
  images, rename them before importing.
- This is a local single-user starter version. It does not yet include user accounts,
  simultaneous editing, undo/redo, or database-backed audit history.
