// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

export function chatPath(tab, windowId) {
  if (!tab?.url || tab.windowId !== windowId || tab.incognito || tab.pendingUrl) return null;
  const url = new URL(tab.url);
  return url.origin === 'https://chatgpt.com' && /^\/(?:c\/[\w-]+\/?)?$/.test(url.pathname) &&
    !url.search && !url.hash ? url.pathname : null;
}

export async function transfer(host, target, windowId, text, image, valid) {
  // A newly created tab can still contain about:blank. Retry only before
  // injection, never after any possible insertion.
  for (let i = 0; i < 60 && valid(); i++) {
    const tab = await host.tab(target);
    if (!valid() || !tab.active || tab.windowId !== windowId) return 'away';
    const path = chatPath(tab, windowId);
    if (path && tab.status !== 'loading') {
      const token = crypto.randomUUID();
      let frame = await host.page(tab, 'startDraft', [token, path, text, image]);
      for (let count = 0; frame?.result === 'pending' && count < 90 && valid(); count++) {
        await new Promise(resolve => setTimeout(resolve, 120));
        frame = await host.page(tab, 'draftStatus', [token]);
      }
      return frame?.result || 'unavailable';
    }
    if (tab.status !== 'loading' && !tab.pendingUrl && tab.url !== 'about:blank') return 'unavailable';
    await new Promise(resolve => setTimeout(resolve, 160));
  }
  return 'unavailable';
}
