// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

export const $ = id => document.getElementById(id);
const paths = {
  stop: 'M6 6h12v12H6z',
  chat: 'M20.5 11.5a8.5 8.5 0 0 1-12.2 7.7L3 21l1.7-5.3a8.5 8.5 0 1 1 15.8-4.2ZM8 12h.1m3.8 0h.1m3.8 0h.1',
  arrow: 'M12 20V4m-7 7 7-7 7 7',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  write: 'm4 16 12-12q1.5-1.5 3 0l1 1q1.5 1.5 0 3L8 20l-5 1zM14 6l4 4M5 16l3 3',
  compose: 'M12 4H6Q3 4 3 7v11q0 3 3 3h11q3 0 3-3v-6M10 12l9-9 2 2-9 9-3 1z',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3c-5 4-5 14 0 18 5-4 5-14 0-18',
  scan:'M3 9V6q0-3 3-3h3m6 0h3q3 0 3 3v3m0 6v3q0 3-3 3h-3m-6 0H6q-3 0-3-3v-3M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  sliders:'M3 7h4m5 0h9M3 17h9m5 0h4M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  plus:'M5 12h14M12 5v14', x:'M6 6l12 12m0-12L6 18',down:'m6 9 6 6 6-6',
  spark:'M10 4Q11 12 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4ZM19 2v6m-3-3h6',
  page:'M13 3H6Q4 3 4 5v14q0 2 2 2h12q2 0 2-2V10L13 3v7h7M8 14h8m-8 3h5',
  image:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M3 18l6-6 4 4 3-3 5 5M16 8a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 1 1 2.6 0',
  lines:'M4 5h16M4 10h12M4 15h16M4 20h9',
  check:'M12 3 4 6v5q0 7 8 10 8-3 8-10V6zM8 12l3 3 5-6',
  translate:'M3 6h12M9 3v3m3 0Q11 15 3 18m3-8q2 4 6 6m1 5 4-11 4 11m-6-4h5'
};
export function icon(name) {
  const url = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(url,'svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const path = document.createElementNS(url,'path');
  path.setAttribute('d',paths[name]);
  svg.append(path);
  return svg;
}
document.querySelectorAll('i[data-icon]').forEach(el => el.replaceWith(icon(el.dataset.icon)));
document.querySelectorAll('.close').forEach(el => el.onclick = () => el.closest('dialog').close());
export function status(text = '') { $('status').textContent = text; }
export function guard(fn) {
  return async (...args) => {
    try { status(); await fn(...args); }
    catch (e) { status(e.message || 'Please try again.'); }
  };
}
export const store = globalThis.chrome?.storage?.local || {
  async get(key) { return {[key]: JSON.parse(localStorage.getItem(key) || 'null')}; },
  async set(values) { for (const [key,v] of Object.entries(values)) localStorage.setItem(key, JSON.stringify(v)); }
};
