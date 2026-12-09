/**
 * Print or save as PDF a register record or a list view (review backlog E15). The browser's print dialog builds the file (it has Save as PDF); nothing is stored or
 * sent. A view prints the live page: the sidebar and top bar are hidden by the print rules of index.css, and a head (product, title, filters, who and when) and a foot
 * (the note set in Settings > Screens > Interface > Print) are added for the time the dialog is open. A record prints alone: the record's panel is copied into a
 * print-only sheet (the typed values of its fields are copied with it) and everything else is hidden. The paper orientation comes from the same setting.
 */
export type PrintOpts = {
  title: string;
  product: string;
  orientation: 'landscape' | 'portrait';
  filters?: string[];
  filtersLabel?: string;
  printedBy?: string | null;
  footer?: string;
  /** Present: print this element alone (a record); absent: print the live page (a view). */
  record?: HTMLElement | null;
};

function el(tag: string, attr: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  e.setAttribute(attr, '1');
  if (text) e.textContent = text;
  return e;
}

function head(o: PrintOpts): HTMLElement {
  const h = el('header', 'data-print-head');
  h.appendChild(el('div', 'data-print-brand', o.product));
  h.appendChild(el('h1', 'data-print-title', o.title));
  if (o.filters?.length) h.appendChild(el('p', 'data-print-meta', `${o.filtersLabel ?? ''}${o.filtersLabel ? ': ' : ''}${o.filters.join(' | ')}`));
  if (o.printedBy) h.appendChild(el('p', 'data-print-meta', o.printedBy));
  return h;
}

function foot(o: PrintOpts): HTMLElement {
  return el('footer', 'data-print-foot', [o.product, o.title, o.footer].filter(Boolean).join(' | '));
}

/** The typed values live in the DOM properties, not in the markup: copy them to the clone so the printed record shows what is on screen. */
function copyValues(from: HTMLElement, to: HTMLElement): void {
  const a = from.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select');
  const b = to.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select');
  a.forEach((src, i) => {
    const dst = b[i];
    if (!dst) return;
    if (src instanceof HTMLInputElement && dst instanceof HTMLInputElement && (src.type === 'checkbox' || src.type === 'radio')) {
      if (src.checked) dst.setAttribute('checked', ''); else dst.removeAttribute('checked');
    } else if (src instanceof HTMLTextAreaElement && dst instanceof HTMLTextAreaElement) dst.textContent = src.value;
    else if (src instanceof HTMLSelectElement && dst instanceof HTMLSelectElement) Array.from(dst.options).forEach((op, k) => { op.selected = src.options[k]?.selected ?? false; });
    else dst.setAttribute('value', src.value);
  });
}

export function printPage(o: PrintOpts): void {
  const root = document.documentElement;
  const added: HTMLElement[] = [];
  const style = document.createElement('style');
  style.setAttribute('data-print-page-style', '1');
  style.textContent = `@page { size: A4 ${o.orientation}; margin: 10mm; }`;
  document.head.appendChild(style);
  added.push(style);
  if (o.record) {
    const sheet = el('div', 'data-print-sheet');
    sheet.setAttribute('dir', document.documentElement.getAttribute('dir') ?? 'ltr');
    sheet.appendChild(head(o));
    const copy = o.record.cloneNode(true) as HTMLElement;
    copyValues(o.record, copy);
    sheet.appendChild(copy);
    sheet.appendChild(foot(o));
    document.body.appendChild(sheet);
    added.push(sheet);
    root.setAttribute('data-printing-record', '1');
  } else {
    const main = document.querySelector<HTMLElement>('main') ?? document.body;
    const h = head(o), f = foot(o);
    main.prepend(h);
    main.appendChild(f);
    added.push(h, f);
    root.setAttribute('data-printing-view', '1');
  }
  const done = () => {
    added.forEach((e) => e.remove());
    root.removeAttribute('data-printing-record');
    root.removeAttribute('data-printing-view');
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
}
