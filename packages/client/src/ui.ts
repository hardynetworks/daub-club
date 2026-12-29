export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll(sel)] as T[];
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

let toastT = 0;
export function toast(text: string, opts: { error?: boolean; ms?: number } = {}) {
  const t = $('#toast');
  t.textContent = text;
  t.className = opts.error ? 'err' : '';
  t.hidden = false;
  clearTimeout(toastT);
  toastT = window.setTimeout(() => { t.hidden = true; }, opts.ms ?? 2600);
}

export function modal(html: string, onClose?: () => void) {
  const m = $('#M');
  m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><button class="x" aria-label="Close">✕</button>${html}</div>`;
  m.hidden = false;
  const close = () => { m.hidden = true; m.innerHTML = ''; onClose?.(); };
  $('.x', m).addEventListener('click', close);
  m.onclick = e => { if (e.target === m) close(); };
  return { el: m, close };
}
