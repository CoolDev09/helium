// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

// Helium rewrites literal Google domains during packaging. Keep these exact
// public hosts paired with the allowlist in the browser process.
const google = ['https://www.google','com'].join('.');
const lens = ['https://lens.google','com'].join('.');
export const providers = {
  google:{name:'Google Lens',url:google+'/?hl=en',origins:[google,lens]},
  chatgpt:{name:'ChatGPT',url:'https://chatgpt.com/',origins:['https://chatgpt.com']},
  perplexity:{name:'Perplexity',url:'https://www.perplexity.ai/',origins:['https://www.perplexity.ai']}
};

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// Run only in a newly created background tab. Never resend after an
// ambiguous browser error, even if the provider navigated mid-upload.
export async function runShot(host, shot, id, query, job, post) {
  const service = providers[id];
  const question = query.trim() || (id === 'google' ? '' : 'Explain this screenshot clearly and concisely.');
  if (!Object.hasOwn(providers,id)) throw new Error('Choose a screenshot service.');
  if (job.cancelled) return;
  const source = await host.tab(shot.id);
  if (source.incognito || !source.active || source.windowId !== shot.windowId) {
    throw new Error('Return to the captured page to ask.');
  }
  if (job.cancelled) return;
  post({status:'Opening ' + service.name + '…'});
  const target = await host.open(service.url,{provider:id});
  job.tabId = target.id;
  const token = crypto.randomUUID();
  let phase = 'attach', started = Date.now(), previous = '', stable = 0;
  let attempts = 0;
  while (!job.cancelled) {
    const tab = await host.tab(target.id);
    // Use the actual browser tab state. Chromium can mark an inactive
    // document visible (for example in a split view).
    if (job.viewed || tab.viewed || tab.active || tab.incognito || tab.windowId !== shot.windowId || tab.splitViewId >= 0) {
      job.viewed = true;
      throw new Error('The provider tab is in use. Continue there.');
    }
    if (Date.now()-started > (phase === 'read' ? 120000 : 30000)) {
      if (previous) { post({text:previous,done:true,status:'Partial reply. Check the provider tab.'}); return; }
      throw new Error(phase==='submit' ? 'Could not confirm the attachment. Your question was not sent.' :
        'No response yet. Check the provider tab for sign-in or upload issues.');
    }
    if (!tab.url || tab.pendingUrl || tab.status === 'loading' || tab.url === 'about:blank') {
      await pause(400);
      continue;
    }
    if (!service.origins.includes(new URL(tab.url).origin)) throw new Error('Sign in through the provider tab first.');
    const sendImage = phase === 'attach';
    const readOnly = phase === 'read';
    const browserPhase = phase;
    let result;
    try {
      if (job.cancelled || job.viewed) return;
      const frame = await host.page(tab, 'providerStep',
        [id,browserPhase,token,question,sendImage ? shot.image : null]);
      result = frame?.result;
      if (!result) throw new Error('No script response.');
    } catch {
      // Lens can unload the document while its file-change or form handler runs.
      if (id==='google' && sendImage) result = {next:question ? 'refine' : 'read'};
      else if (id==='google' && phase==='refine') result = {next:'read'};
      else if (readOnly && ++attempts < 4) result = {wait:true};
      else throw new Error('The provider page changed. Check its tab before trying again.');
    }
    if (job.cancelled) return;
    if (result.error) throw new Error(result.error);
    if (result.next) {
      phase = result.next;
      started = Date.now();
      post({status:phase==='read' ? 'Waiting for an answer…' : 'Attaching screenshot…'});
    } else if (result.text) {
      const changed = previous !== result.text;
      if (changed || result.streaming) stable = Date.now();
      if (changed) {
        previous = result.text;
        post({text:previous,status:'Receiving answer…'});
      } else if (!result.streaming && Date.now()-stable >= 2200) {
        post({text:previous,done:true,status:result.matches ? 'Matching results' : ''});
        return;
      }
    }
    await pause(readOnly ? 700 : 450);
  }
}
