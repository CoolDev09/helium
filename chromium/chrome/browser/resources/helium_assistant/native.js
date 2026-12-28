// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

import {sendWithPromise} from 'chrome://resources/js/cr.js';

export function request(operation, data = {}) {
  return sendWithPromise('helium', operation, data).catch(message => {
    throw new Error(String(message));
  });
}

export const host = {
  active: () => request('active'),
  tab: id => request('tab', {id}),
  activate: id => request('activate', {id}),
  open: (url, options = {}) => request('open', {url, ...options}),
  async page({id, documentId}, action, args = [], source = null) {
    const result = await request('page', {id, documentId, action, args,
      ...(source ? {sourceId:source.id, sourceDocument:source.documentId, sourceUrl:source.url} : {})});
    return {documentId, result};
  },
  close: () => request('close')
};

// New tabs and the panel already had local preferences before profile
// settings were added. Copy each group once, preserving explicit choices.
export async function options(group, previous) {
  if (group && previous && !localStorage.getItem('migrated.'+group)) {
    const fields = group === 'appearance' ? ['theme','background','showLinks','showTools'] :
      ['autoPage','drafts'];
    const old = Object.fromEntries(fields.filter(k => k in previous).map(k=>[k,previous[k]]));
    const result = await request('saveOptions',{...old,migrate:true});
    localStorage.setItem('migrated.'+group,'1');
    return result;
  }
  return request('options');
}

export function binding(settings, action) {
  for (const key of ['A','W','S']) {
    if (settings['alt'+key] === action) return 'Alt + Shift + '+key;
  }
  return '';
}
