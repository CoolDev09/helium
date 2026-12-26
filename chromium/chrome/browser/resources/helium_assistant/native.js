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
  async page({id, documentId}, action, args = []) {
    const result = await request('page', {id, documentId, action, args});
    return {documentId, result};
  },
  close: () => request('close')
};
