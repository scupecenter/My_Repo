#!/usr/bin/env python3
"""Arabic OCR measurement on real scans (WH-23). Standard library only; needs the `tesseract` and `pdftoppm` programs on the PATH.

Design, metrics, sample and proposed thresholds: docs/plans/specs/wh23-ocr-measurement.md.

Reads a folder of scans that have a typed ground-truth text next to them, reads each scan with tesseract, and reports the character error rate (CER), the word error rate (WER), the
digit recall and, when a small manifest is given, whether the document number and the date were found. It sends nothing anywhere, stores no scan, and prints no document text: the
report holds numbers and (optionally hashed) file names only.

Folder layout (one pair per document):
  <name>.pdf | .png | .jpg | .jpeg | .tif | .tiff   the scan
  <name>.txt                                         the ground truth, UTF-8, typed by a person
  <name>.json                                        optional: {"class": "letter", "doc_number": "...", "date": "YYYY-MM-DD"}

Usage:
  python3 measure.py --self-test
  python3 measure.py --input DIR [--lang ara+eng] [--dpi 300] [--psm 3] [--anonymize] [--out-json report.json] [--out-md report.md]
"""
import argparse, hashlib, json, os, re, statistics, subprocess, sys, tempfile, unicodedata

SCANS = ('.pdf', '.png', '.jpg', '.jpeg', '.tif', '.tiff')
_TASHKEEL = re.compile('[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]')
_ALEF = str.maketrans({'\u0623': '\u0627', '\u0625': '\u0627', '\u0622': '\u0627', '\u0671': '\u0627', '\u0649': '\u064a', '\u0629': '\u0647', '\u06cc': '\u064a', '\u06a9': '\u0643'})
_DIGITS = str.maketrans('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669\u06f0\u06f1\u06f2\u06f3\u06f4\u06f5\u06f6\u06f7\u06f8\u06f9', '01234567890123456789')


def norm_strict(s: str) -> str:
    """NFKC and single spaces. Digits are written in Western form so Arabic-Indic and Western digits are one thing."""
    s = unicodedata.normalize('NFKC', s).translate(_DIGITS)
    return re.sub(r'\s+', ' ', s).strip()


def norm_loose(s: str) -> str:
    """Strict, plus no diacritics or tatweel, and the letter variants that scans and typists mix (alef forms, yeh forms, teh marbuta, kaf)."""
    s = _TASHKEEL.sub('', norm_strict(s)).replace('\u0640', '')
    return s.translate(_ALEF)


def edit_distance(a, b) -> int:
    """Levenshtein distance over two sequences (characters or words), two rows."""
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1]


def cer(ref: str, hyp: str) -> float:
    return edit_distance(ref, hyp) / max(1, len(ref))


def wer(ref: str, hyp: str) -> float:
    r, h = ref.split(), hyp.split()
    return edit_distance(r, h) / max(1, len(r))


def digit_recall(ref: str, hyp: str) -> float | None:
    """Share of the number tokens of the ground truth (2 or more digits) that are found as written in the OCR text."""
    toks = re.findall(r'\d[\d/\-.,]*\d', norm_strict(ref))
    if not toks:
        return None
    h = norm_strict(hyp)
    return sum(1 for t in toks if t in h) / len(toks)


def find_value(hyp: str, value: str | None) -> bool | None:
    if not value:
        return None
    v = norm_loose(value)
    h = norm_loose(hyp)
    if v in h:
        return True
    m = re.fullmatch(r'(\d{4})-(\d{2})-(\d{2})', v)
    if m:
        y, mo, d = m.groups()
        pats = [f'{d}/{mo}/{y}', f'{d}-{mo}-{y}', f'{d}.{mo}.{y}', f'{y}/{mo}/{d}', f'{int(d)}/{int(mo)}/{y}']
        return any(p in h for p in pats)
    return False


def read_scan(path: str, lang: str, dpi: int, psm: int) -> str:
    with tempfile.TemporaryDirectory() as tmp:
        images = [path]
        if path.lower().endswith('.pdf'):
            subprocess.run(['pdftoppm', '-r', str(dpi), '-png', path, os.path.join(tmp, 'p')], check=True, capture_output=True)
            images = sorted(os.path.join(tmp, f) for f in os.listdir(tmp) if f.endswith('.png'))
        out = []
        for im in images:
            r = subprocess.run(['tesseract', im, 'stdout', '-l', lang, '--psm', str(psm), '--dpi', str(dpi)], check=True, capture_output=True)
            out.append(r.stdout.decode('utf-8', 'replace'))
        return '\n'.join(out)


def summarize(vals):
    v = sorted(x for x in vals if x is not None)
    if not v:
        return None
    return {'n': len(v), 'mean': round(statistics.mean(v), 4), 'median': round(statistics.median(v), 4), 'p90': round(v[min(len(v) - 1, int(0.9 * len(v)))], 4), 'worst': round(v[-1], 4)}


def run(args) -> dict:
    rows = []
    for f in sorted(os.listdir(args.input)):
        base, ext = os.path.splitext(f)
        if ext.lower() not in SCANS:
            continue
        gt = os.path.join(args.input, base + '.txt')
        if not os.path.exists(gt):
            print(f'skip {f}: no ground-truth .txt', file=sys.stderr)
            continue
        meta = {}
        mp = os.path.join(args.input, base + '.json')
        if os.path.exists(mp):
            with open(mp, encoding='utf-8') as fh:
                meta = json.load(fh)
        with open(gt, encoding='utf-8') as fh:
            ref = fh.read()
        hyp = read_scan(os.path.join(args.input, f), args.lang, args.dpi, args.psm)
        name = hashlib.sha256(f.encode()).hexdigest()[:10] if args.anonymize else f
        rows.append({
            'file': name, 'class': meta.get('class', 'unclassified'), 'ref_chars': len(norm_strict(ref)),
            'cer_strict': cer(norm_strict(ref), norm_strict(hyp)), 'cer_loose': cer(norm_loose(ref), norm_loose(hyp)),
            'wer_loose': wer(norm_loose(ref), norm_loose(hyp)), 'digit_recall': digit_recall(ref, hyp),
            'doc_number_found': find_value(hyp, meta.get('doc_number')), 'date_found': find_value(hyp, meta.get('date')),
        })
    classes = sorted({r['class'] for r in rows})
    def block(rs):
        found = lambda k: [r[k] for r in rs if r[k] is not None]
        return {
            'documents': len(rs), 'cer_strict': summarize([r['cer_strict'] for r in rs]), 'cer_loose': summarize([r['cer_loose'] for r in rs]),
            'wer_loose': summarize([r['wer_loose'] for r in rs]), 'digit_recall': summarize([r['digit_recall'] for r in rs]),
            'doc_number_hit_rate': (round(sum(found('doc_number_found')) / len(found('doc_number_found')), 4) if found('doc_number_found') else None),
            'date_hit_rate': (round(sum(found('date_found')) / len(found('date_found')), 4) if found('date_found') else None),
        }
    return {'tool': 'ocr-measure', 'lang': args.lang, 'dpi': args.dpi, 'psm': args.psm, 'tesseract': subprocess.run(['tesseract', '--version'], capture_output=True).stdout.decode().splitlines()[:1],
            'all': block(rows), 'by_class': {c: block([r for r in rows if r['class'] == c]) for c in classes}, 'rows': rows}


def markdown(rep: dict) -> str:
    def line(name, b):
        g = lambda k, s='median': (f"{b[k][s]:.3f}" if b.get(k) else '-')
        pct = lambda k: (f"{b[k]*100:.0f}%" if b.get(k) is not None else '-')
        return f"| {name} | {b['documents']} | {g('cer_loose')} | {g('cer_loose','p90')} | {g('cer_strict')} | {g('wer_loose')} | {g('digit_recall')} | {pct('doc_number_hit_rate')} | {pct('date_hit_rate')} |"
    out = [f"# OCR measurement ({rep['lang']}, {rep['dpi']} dpi, psm {rep['psm']})", '', '| Class | Docs | CER loose (median) | CER loose (p90) | CER strict (median) | WER loose (median) | Digit recall (median) | Number found | Date found |', '|---|---|---|---|---|---|---|---|---|', line('all', rep['all'])]
    out += [line(c, b) for c, b in rep['by_class'].items()]
    return '\n'.join(out) + '\n'


def self_test() -> None:
    assert edit_distance('kitten', 'sitting') == 3 and edit_distance('', 'abc') == 3 and edit_distance(['a', 'b'], ['a']) == 1
    assert norm_strict('\u0661\u0662\u0663  x') == '123 x'
    assert norm_loose('\u0623\u062d\u0645\u062f\u0640') == norm_loose('\u0627\u062d\u0645\u062f')
    assert norm_loose('\u0645\u062d\u0645\u0651\u062f') == norm_loose('\u0645\u062d\u0645\u062f')
    assert cer('abcd', 'abcd') == 0 and abs(cer('abcd', 'abed') - 0.25) < 1e-9 and wer('a b c', 'a x c') == 1 / 3
    assert digit_recall('ref 2026/12/03 and 4455', 'x 2026/12/03 y 4455') == 1 and digit_recall('none', 'x') is None
    assert find_value('Date: 03/12/2026', '2026-12-03') is True and find_value('no', '2026-12-03') is False and find_value('x', None) is None
    assert find_value('\u0631\u0642\u0645 \u0661\u0662\u0663\u0664', '1234') is True
    print('self-test ok')


def main() -> int:
    ap = argparse.ArgumentParser(description='Measure Arabic OCR on real scans against typed ground truth.')
    ap.add_argument('--self-test', action='store_true')
    ap.add_argument('--input')
    ap.add_argument('--lang', default='ara+eng')
    ap.add_argument('--dpi', type=int, default=300)
    ap.add_argument('--psm', type=int, default=3)
    ap.add_argument('--anonymize', action='store_true', help='report a short hash instead of each file name')
    ap.add_argument('--out-json')
    ap.add_argument('--out-md')
    a = ap.parse_args()
    if a.self_test:
        self_test()
        return 0
    if not a.input or not os.path.isdir(a.input):
        ap.error('--input must be a folder')
    rep = run(a)
    md = markdown(rep)
    print(md)
    if a.out_json:
        with open(a.out_json, 'w', encoding='utf-8') as fh:
            json.dump(rep, fh, ensure_ascii=False, indent=2)
    if a.out_md:
        with open(a.out_md, 'w', encoding='utf-8') as fh:
            fh.write(md)
    return 0


if __name__ == '__main__':
    sys.exit(main())
