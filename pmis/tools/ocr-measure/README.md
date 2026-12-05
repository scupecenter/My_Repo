# ocr-measure

Measures OCR quality on real scans against typed ground truth (WH-23). Design, metrics, sample and proposed thresholds: `docs/plans/specs/wh23-ocr-measurement.md`.

    python3 measure.py --self-test
    python3 measure.py --input DIR --lang ara+eng --anonymize --out-json report.json --out-md report.md

Standard library only. Needs `tesseract` (with `ara` and `eng`) and `pdftoppm`. Offline; no scan or text leaves the machine; the report holds numbers only.
