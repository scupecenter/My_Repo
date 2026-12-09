# WH-23: Arabic OCR measurement on real scans (design and script)

Spec and tool only. No contract change, no migration, no setting, no code in `apps/`. It prepares the measurement that the WH-23 row waits on before image OCR and the suggested document number and date are built (see the WH-23 spec, PR #1614).

## What is measured
How well tesseract (`ara+eng`, the same engine and languages as the guarded `documents.ocr` path) reads the documents the site actually uploads, against a typed ground truth.

| Metric | Meaning |
|---|---|
| CER (loose) | Character error rate after folding diacritics, tatweel, alef forms, yeh forms, teh marbuta and digit shapes. The headline figure for search. |
| CER (strict) | Same, with only Unicode NFKC and digit shapes folded. Shows how much the folding hides. |
| WER (loose) | Word error rate. Search matches words, so this is the closest figure to a missed search hit. |
| Digit recall | Share of the numbers in the ground truth (2 or more digits) found as written. Document numbers and dates are digits. |
| Number found / date found | Per document, from an optional manifest: was the document number, and the date (in any of the usual written forms), found in the OCR text. This is the figure the suggested number/date feature needs. |

Each is reported as median, 90th percentile and worst, for all documents and per document class.

## The sample
- 60 to 100 real scans, kept by the owner of the documents and never copied into the repository or a PR.
- Mix: typed letters and forms, stamped and signed documents, photos of paper taken by phone, low-quality scans, handwritten fields on printed forms, mixed Arabic and English, tables.
- A person types the ground truth for each (`<name>.txt`, UTF-8). For long documents the first page is enough if the scan is the first page.
- A manifest `<name>.json` is optional: `{"class": "letter", "doc_number": "...", "date": "YYYY-MM-DD"}`.

## Running it
Needs `tesseract` with `ara` and `eng` data, and `poppler-utils` (`pdftoppm`) for PDFs.

    python3 pmis/tools/ocr-measure/measure.py --self-test
    python3 pmis/tools/ocr-measure/measure.py --input /path/to/sample --lang ara+eng --dpi 300 --anonymize --out-json report.json --out-md report.md

The script runs offline, uploads nothing, prints no document text, and with `--anonymize` writes a short hash instead of each file name. The report holds numbers only and is safe to attach to a PR. It can also be run with `--psm 4`, `6` or `11` and other `--dpi` values to compare page-segmentation and resolution choices on the same sample.

## How the result is used (proposal, not decided)
These thresholds are a proposal for the owner to confirm or change; nothing here is approved.
- Image OCR into search: median loose CER of 0.10 or lower and median loose WER of 0.20 or lower, on the classes the owner cares about.
- Suggested document number: number found in 90% or more of the documents that carry one. Suggested date: 90% or more.
- Below that, the feature stays off and the report says which classes fail, so the next step (image clean-up, a different `--psm`, a better language model) is chosen from data.
- Any feature built after the measurement stays OFF by default and Settings-controlled, like the rest of the list.

## Not in this change
Reading the scans of the system itself, any upload of documents to a service, storing the sample, and any code in the application. Production still needs tesseract with `ara+eng` and `poppler-utils` before `documents.ocr` is switched on (flagged in #1614).

## Tests
`measure.py --self-test` covers the edit distance, the folding rules, CER and WER, digit recall and the number/date finder. It was also run end to end on a generated English image (CER 0, number and date found).
