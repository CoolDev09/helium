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
  const deadline = Date.now() + (job.timeout || 90000);
  const source = await host.tab(shot.id);
  if (source.incognito || !source.active || source.windowId !== shot.windowId || source.documentId !== shot.documentId) {
    throw new Error('Return to the captured page to ask.');
  }
  if (job.cancelled) return;
  post({status:'Opening ' + service.name + '…'});
  const target = await host.open(service.url,{provider:id});
  job.tabId = target.id;
  const token = crypto.randomUUID();
  let lens = null;
  let phase = 'ready', started = Date.now(), previous = '', stable = 0;
  let attempts = 0, draftSince = 0, waiting = false;
  post({status:'Checking '+service.name+' for upload access…'});
  while (!job.cancelled) {
    const tab = await host.tab(target.id);
    // Use the actual browser tab state. Chromium can mark an inactive
    // document visible (for example in a split view).
    if (job.viewed || tab.viewed || tab.active || tab.incognito || tab.windowId !== shot.windowId || tab.splitViewId >= 0) {
      job.viewed = true;
      throw new Error('The provider tab is in use. Continue there.');
    }
    if (Date.now() >= deadline || (phase !== 'read' && Date.now()-started > (phase === 'submit' ? 60000 : 30000))) {
      if (previous) { post({text:previous,done:true,status:'Partial reply. Check the provider tab.'}); return; }
      const issue = {
        ready:'The upload controls did not appear. Check the tab for sign-in or a prompt.',
        attach:'The upload controls changed. Check the tab before trying again.',
        submit:'The image upload or Send button was not ready. Your question was not sent.',
        refine:'Lens did not offer a question box. Only the image may have arrived.',
        read:'No reply detected. Check the tab before retrying to avoid a duplicate.'
      };
      throw new Error(service.name+' · '+issue[phase]);
    }
    if (tab.unreachable && !tab.pendingUrl) throw new Error(service.name+' could not load. Check your connection and retry.');
    if (!waiting && phase==='ready' && Date.now()-started>5500) {
      waiting = true;
      post({status:service.name+' is still loading. Check View tab for sign-in or a verification prompt.'});
    }
    if (!tab.url || tab.pendingUrl || tab.url === 'about:blank') {
      await pause(400);
      continue;
    }
    if (!service.origins.includes(new URL(tab.url).origin)) throw new Error('Sign in through the provider tab first.');
    const sendImage = phase === 'attach';
    const readOnly = phase === 'read';
    const documentId = tab.documentId;
    const current = new URL(tab.url);
    if (id === 'google' && phase === 'refine' && !lens) {
      const key = ['vsrid','vsint','gsessionid'].find(k=>current.searchParams.get(k)?.trim());
      if (key) lens = {key,value:current.searchParams.get(key)};
    }
    let result;
    try {
      if (job.cancelled || job.viewed) return;
      const frame = await host.page(tab, 'providerStep',
        [id,phase,token,phase === 'ready' ? '' : question,sendImage ? shot.image : null]);
      result = frame?.result;
      if (!result) throw new Error('No script response.');
    } catch {
      // Lens can unload the document while its file-change or form handler runs.
      if (phase==='ready' && ++attempts < 5) result = {wait:true};
      else if (id==='google' && (sendImage || phase==='refine')) {
        const next = await host.tab(target.id);
        if (!next.pendingUrl && next.documentId === documentId) {
          throw new Error('Lens did not confirm the request. Check View tab before retrying.');
        }
        // The next step only inspects a new, verified Lens results page.
        result = {next:sendImage && question ? 'refine' : 'read'};
      }
      else if (readOnly && ++attempts < 4) result = {wait:true};
      else throw new Error('The provider page changed. Check its tab before trying again.');
    }
    if (job.cancelled) return;
    if (result.error) throw new Error(result.error);
    if (result.draft) {
      if (!draftSince) {
        draftSince = Date.now();
        post({status:'Draft is still in '+service.name+'. Waiting for confirmation…'});
      } else if (Date.now()-draftSince >= 4500) {
        throw new Error('Draft filled but sending was not confirmed. Check View tab before retrying.');
      }
    } else draftSince = 0;
    if (result.next) {
      phase = result.next;
      started = Date.now();
      attempts = 0;
      const label = {attach:'Attaching screenshot…', submit:'Draft filled. Checking the image upload…',
        refine:'Adding your question to Lens…', read:id==='google' ? 'Checking Lens results…' : 'Send requested. Waiting for a reply…'};
      post({status:label[phase]});
    } else if (result.text) {
      if (id === 'google' && question && (!lens || current.searchParams.get(lens.key) !== lens.value)) {
        throw new Error('The Lens image session changed. Check View tab to confirm the results.');
      }
      const changed = previous !== result.text;
      if (changed || result.streaming) stable = Date.now();
      if (changed) {
        previous = result.text;
        post({text:previous,status:'Receiving answer…'});
      } else if (!result.streaming && Date.now()-stable >= 2200) {
        post({text:previous,done:true,status:result.matches ? 'Matching results' : 'Answer received'});
        return;
      }
    }
    await pause(phase === 'attach' && result.next ? 160 : readOnly ? 700 : 450);
  }
}
