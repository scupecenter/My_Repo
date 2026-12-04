#!/usr/bin/env bash
# Run test of measure.py with a fake `tesseract` on the PATH (no OCR program or real scan needed): the report numbers, the by-class
# split, --anonymize, the skip of a scan without ground truth, and that no document text reaches the report.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fail() { echo "FAIL: $1" >&2; exit 1; }
python3 "$HERE/measure.py" --self-test >/dev/null
mkdir -p "$T/bin" "$T/in"
# The fake tesseract prints the text file named like the image, with .ocr in place of the extension (the test writes those).
cat > "$T/bin/tesseract" <<'SH'
#!/usr/bin/env bash
if [ "${1:-}" = "--version" ]; then echo "tesseract 0.0-fake"; exit 0; fi
cat "${1%.*}.ocr"
SH
chmod +x "$T/bin/tesseract"
# doc1: perfect read, with number and date. doc2: one wrong letter in the middle. doc3: no ground truth, must be skipped.
printf 'رقم 4455 بتاريخ 2026-12-03\n' > "$T/in/doc1.txt"; cp "$T/in/doc1.txt" "$T/in/doc1.ocr"; : > "$T/in/doc1.png"
echo '{"class":"letter","doc_number":"4455","date":"2026-12-03"}' > "$T/in/doc1.json"
printf 'abcdefghij 12345\n' > "$T/in/doc2.txt"; printf 'abcdeXghij 12345\n' > "$T/in/doc2.ocr"; : > "$T/in/doc2.png"
echo '{"class":"invoice","doc_number":"99999"}' > "$T/in/doc2.json"
: > "$T/in/doc3.png"; printf 'x' > "$T/in/doc3.ocr"
PATH="$T/bin:$PATH" python3 "$HERE/measure.py" --input "$T/in" --out-json "$T/r.json" --out-md "$T/r.md" >/dev/null 2>"$T/err"
grep -q 'skip doc3.png' "$T/err" || fail "scan without ground truth was not skipped"
python3 - "$T/r.json" <<'PY'
import json, sys
r = json.load(open(sys.argv[1], encoding='utf-8'))
assert r['all']['documents'] == 2, r['all']['documents']
assert set(r['by_class']) == {'letter', 'invoice'}
by = {x['class']: x for x in r['rows']}
assert by['letter']['cer_strict'] == 0 and by['letter']['doc_number_found'] is True and by['letter']['date_found'] is True
assert abs(by['invoice']['cer_strict'] - 1 / 16) < 1e-9, by['invoice']['cer_strict']
assert by['invoice']['doc_number_found'] is False and by['invoice']['date_found'] is None
assert r['all']['doc_number_hit_rate'] == 0.5 and r['all']['date_hit_rate'] == 1.0
PY
[ -s "$T/r.md" ] || fail "no markdown report"
# The report holds numbers: none of the document text is in either output file.
if grep -q 'abcdefghij' "$T/r.json" "$T/r.md"; then fail "document text found in the report"; fi
# --anonymize replaces file names with a short hash.
PATH="$T/bin:$PATH" python3 "$HERE/measure.py" --input "$T/in" --anonymize --out-json "$T/a.json" >/dev/null 2>&1
if grep -q 'doc1.png' "$T/a.json"; then fail "file name kept with --anonymize"; fi
python3 -c "import json,sys; f=json.load(open(sys.argv[1]))['rows'][0]['file']; assert len(f)==10 and all(c in '0123456789abcdef' for c in f)" "$T/a.json"
# A folder that does not exist is refused.
if PATH="$T/bin:$PATH" python3 "$HERE/measure.py" --input "$T/nope" >/dev/null 2>&1; then fail "missing folder accepted"; fi
echo "ocr-measure run test: ok"
