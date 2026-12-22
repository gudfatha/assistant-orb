// Alessio's voice assistant for iPhone: Safari's own speech recognition and voice,
// Claude through the Anthropic API, and Zapier (Outlook, To Do, Follow Up Boss,
// Facebook) through Claude's MCP connector.
//
// Safety rule kept from the Claude artifact version: Claude itself never touches
// Zapier. It only calls the tools below; this page runs them, and the page alone
// decides whether an email may be sent or a post published (spoken "send it" /
// "post it" right after the read-back).
import Anthropic from '@anthropic-ai/sdk';
import { setMode, kick } from './orb.js';

const $ = id => document.getElementById(id);
const MODEL = 'claude-opus-5-5';

// ---------- Settings (kept only on this phone) ----------
const store = {
  get key() { return localStorage.getItem('claudeKey') || ''; },
  get zapUrl() { return localStorage.getItem('zapierUrl') || ''; },
  get zapToken() { return localStorage.getItem('zapierToken') || ''; },
  get voiceProvider() { return localStorage.getItem('voiceProvider') || 'iphone'; },
  get googleKey() { return localStorage.getItem('googleKey') || ''; },
  get elevenKey() { return localStorage.getItem('elevenKey') || ''; },
  get voiceName() { return localStorage.getItem('voiceName') || ''; }
};
const clean = v => v.replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
function showVoiceFields() {
  const v = $('f-voice').value;
  $('f-google-wrap').hidden = v !== 'google';
  $('f-eleven-wrap').hidden = v !== 'eleven';
  $('f-vname-wrap').hidden = v === 'iphone';
  $('f-vname').placeholder = v === 'eleven' ? 'Default: Daniel (British)' : 'Default: en-GB-Neural2-B';
}
function showSetup(on) {
  $('setup').hidden = !on; $('main').hidden = on;
  if (on) {
    $('f-key').value = store.key; $('f-zap').value = store.zapUrl; $('f-tok').value = store.zapToken;
    $('f-voice').value = store.voiceProvider; $('f-gkey').value = store.googleKey; $('f-ekey').value = store.elevenKey; $('f-vname').value = store.voiceName;
    showVoiceFields();
    const k = store.key;
    $('f-saved').textContent = k ? `Key saved now: ${k.slice(0, 12)}…${k.slice(-4)} (${k.length} characters).` : 'No key saved yet.';
  }
}
$('setup').addEventListener('submit', e => {
  e.preventDefault();
  localStorage.setItem('claudeKey', $('f-key').value.replace(/[\s\u200B-\u200D\uFEFF]+/g, ''));
  localStorage.setItem('zapierUrl', $('f-zap').value.trim());
  localStorage.setItem('zapierToken', $('f-tok').value.trim());
  localStorage.setItem('voiceProvider', $('f-voice').value);
  localStorage.setItem('googleKey', clean($('f-gkey').value));
  localStorage.setItem('elevenKey', clean($('f-ekey').value));
  localStorage.setItem('voiceName', $('f-vname').value.trim());
  voiceNote = '';
  history.replaceState(null, '', location.pathname);
  client = null; showSetup(false);
});
function openSettings() {
  active = false; stopSpeech(); rec && rec.abort();
  $('f-err').textContent = [voiceNote, localStorage.getItem('lastZapIssue') && `Last app problem: ${localStorage.getItem('lastZapIssue')}`].filter(Boolean).join('\n'); showSetup(true);
}
$('gear').addEventListener('click', openSettings);
$('f-voice').addEventListener('change', showVoiceFields);
$('f-cancel').addEventListener('click', () => { if (store.key && store.zapUrl) { history.replaceState(null, '', location.pathname); showSetup(false); } });
const needSetup = () => !store.key || !store.zapUrl || location.hash === '#setup';
addEventListener('hashchange', () => showSetup(needSetup()));
showSetup(needSetup());

let client = null;
function api() {
  // The key lives in this phone's browser storage, never in the code or the website.
  if (!client) client = new Anthropic({ apiKey: store.key, dangerouslyAllowBrowser: true });
  return client;
}

// ---------- Zapier, run by Claude's MCP connector ----------
// One small request per Zapier action: Claude is allowed exactly one Zapier tool
// (read or write) and told to call it once with these exact arguments. The raw
// result is read from the response's mcp_tool_result block.
function parseLoose(t) { try { return JSON.parse(t); } catch { return null; } }
function dig(v, key, depth = 0) {
  if (v == null || depth > 8) return undefined;
  if (typeof v === 'string') { const j = v.length > 1 && /^[\[{]/.test(v.trim()) ? parseLoose(v) : null; return j ? dig(j, key, depth + 1) : undefined; }
  if (typeof v !== 'object') return undefined;
  if (!Array.isArray(v) && key in v) return v[key];
  for (const x of Object.values(v)) { const r = dig(x, key, depth + 1); if (r !== undefined) return r; }
  return undefined;
}
async function zap(write, selected_api, action, tool_name, params) {
  const tool = write ? 'execute_zapier_write_action' : 'execute_zapier_read_action';
  const args = { selected_api, action, tool_name, params };
  const server = { type: 'url', url: store.zapUrl, name: 'zapier' };
  if (store.zapToken) server.authorization_token = store.zapToken;
  const res = await api().beta.messages.create({
    model: MODEL,
    max_tokens: 2000,
    betas: ['mcp-client-2025-11-20', 'server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low' },
    mcp_servers: [server],
    tools: [{ type: 'mcp_toolset', mcp_server_name: 'zapier', default_config: { enabled: false }, configs: { [tool]: { enabled: true } } }],
    messages: [{ role: 'user', content: `Call the tool ${tool} exactly once, with exactly this JSON as its input and nothing changed:\n${JSON.stringify(args)}\nThen reply with the single word: done.` }]
  });
  const result = res.content.find(b => b.type === 'mcp_tool_result');
  if (!result) throw new Error(`Zapier was not reached (${res.stop_reason})`);
  const text = Array.isArray(result.content) ? result.content.filter(b => b.type === 'text').map(b => b.text).join('\n') : String(result.content ?? '');
  if (result.is_error) throw new Error(text.slice(0, 300) || 'Zapier error');
  const data = parseLoose(text);
  if (data == null) {
    const why = /^\s*[\[{]/.test(text) ? `Zapier's answer was cut off (${text.length} characters)` : `Zapier's answer was not readable: ${text.slice(0, 120)}`;
    localStorage.setItem('lastZapIssue', `${new Date().toLocaleString()}: ${action}: ${why}`);
    throw new Error(why);
  }
  const err = dig(data, 'error');
  if (err) throw new Error(String(err).slice(0, 300));
  return data;
}

// Keep only the fields a spoken answer needs, so replies stay small.
function slim(items, keys, max = 8) {
  const want = new RegExp(`^(${keys.join('|')})$`, 'i');
  return (Array.isArray(items) ? items : []).slice(0, max).map(it => {
    const o = {};
    for (const [k, v] of Object.entries(it || {})) if (want.test(k)) o[k] = typeof v === 'string' ? v.slice(0, 400) : v;
    return o;
  });
}

// ---------- IDs from the setup in Claude ----------
const TODO_LIST = 'AAMkADM5YjkzODcxLTBiZTktNDU2Ni1hNTM2LTI4ZTdkNTVjMzU4ZQAuAAAAAADn0qFrfTkoQKz8bIiqSNu6AQCwDUYEQDUVTZlX-7GwHza6AAAAAAESAAA='; // "Tasks"
const FB_PAGE = '104456785752370';   // Alessio Vastola Realtor
const FUB_ME = 3;                    // Alessio's Follow Up Boss user id
const FUB = 'https://api.followupboss.com/v1';
const OUTLOOK = 'MicrosoftOutlookCLIAPI';
const out = (write, action, tool_name, params) => zap(write, OUTLOOK, action, tool_name, params);
const GRAPH = 'https://graph.microsoft.com/v1.0';
const qs = o => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
// Raw GETs keep answers small: only the fields and rows we need.
const rawGet = (api, tool_name, url, headers) => zap(false, api, '_zap_raw_request', tool_name,
  headers ? { fail_on_errors: true, method: 'GET', url, headers } : { fail_on_errors: true, method: 'GET', url });
const outGet = (path, q, headers) => rawGet(OUTLOOK, 'microsoft_outlook_make_api_get_request', `${GRAPH}${path}?${qs(q)}`, headers);
const todoGet = (path, q) => rawGet('MSTodoCLIAPI', 'microsoft_to_do_make_api_get_request', `${GRAPH}${path}?${qs(q)}`);
const fubGet = (url, querystring) => zap(false, 'FollowUpBossCLIAPI', '_zap_raw_request', 'follow_up_boss_make_api_get_request',
  { fail_on_errors: true, method: 'GET', url: FUB + url, querystring });
const fubPut = (url, body) => zap(true, 'FollowUpBossCLIAPI', '_zap_raw_request', 'follow_up_boss_make_api_mutating_request',
  { fail_on_errors: true, method: 'PUT', url: FUB + url, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const laDate = d => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });

// ---------- Approval gates ----------
let lastUserWords = '';
let pendingDraft = null;   // { id, to, body, readBack }
let pendingPost = null;    // { message, readBack }
const SEND_OK = /^(yes[,.!]?\s*)?(please\s+)?(send( it| that| the (email|reply|draft))?|go ahead and send( it)?|yes,? send)[.! ]*$/i;
const POST_OK = /^(yes[,.!]?\s*)?(please\s+)?(post( it| that)?|publish( it)?|go ahead and (post|publish)( it)?|yes,? post( it)?)[.! ]*$/i;

async function dropOldDraft() {
  if (pendingDraft) { try { await out(true, 'delete_email', 'microsoft_outlook_delete_email', { messageId: pendingDraft.id }); } catch {} }
  pendingDraft = null;
}

// ---------- Lead scoring (same weights as scoring.json) ----------
const W = { hot: 50, warm: 25, call: 25, text: 20, email: 15, r7: 15, r30: 8, src: { EXPIRED: 15, LISTINGLEAD: 15, Movoto: 10, OJO: 10, INSTAGRAM: 10, 'BT Paid Ad (buyer)': 10 }, srcOther: 5, new14: 10, new45: 5, price: 5, noContact: -20, coldDays: 30 };
const daysAgo = d => d ? Math.floor((Date.now() - new Date(d)) / 864e5) : null;
function scoreLead(p) {
  let n = 0; const why = [];
  const add = (v, r) => { n += v; why.push(r); };
  if (p.callsIncoming) add(W.call, 'called you');
  if (p.textsReceived) add(W.text, 'texted back');
  if (p.emailsReceived) add(W.email, 'emailed you');
  const reply = Math.min(...['lastIncomingCall', 'lastReceivedText', 'lastReceivedEmail'].map(k => daysAgo(p[k]) ?? 1e9));
  if (reply <= 7) add(W.r7, `replied ${reply}d ago`); else if (reply <= 30) add(W.r30, `replied ${reply}d ago`);
  add(W.src[p.source] ?? W.srcOther, `source ${p.source || 'unknown'}`);
  const age = daysAgo(p.created);
  if (age !== null && age <= 14) add(W.new14, 'new lead'); else if (age !== null && age <= 45) add(W.new45, 'recent lead');
  if (p.price) add(W.price, 'price known');
  if (!p.phones?.length && !p.emails?.length) add(W.noContact, 'no contact info');
  const sent = Math.min(...['lastSentText', 'lastSentEmail', 'lastOutgoingCall'].map(k => daysAgo(p[k]) ?? 1e9));
  const flags = [];
  if (sent === 1e9) flags.push('never contacted'); else if (sent >= W.coldDays) flags.push(`no outreach in ${sent}d`);
  if (!p.nextTask) flags.push('no follow-up scheduled');
  return { id: p.id, name: p.name, score: n, tier: n >= W.hot ? 'Hot' : n >= W.warm ? 'Warm' : 'Cold', why: why.join(', '), flags: flags.join(', '), next: p.nextTask ? laDate(p.nextTask) : null };
}
let fubCache = null;
async function fubOverview() {
  if (fubCache && Date.now() - fubCache.at < 5 * 60e3) return fubCache.data;
  const FIELDS = 'id,name,source,created,price,phones,emails,callsIncoming,textsReceived,emailsReceived,lastIncomingCall,lastReceivedText,lastReceivedEmail,lastSentText,lastSentEmail,lastOutgoingCall,nextTask';
  const [pp, tt] = await Promise.all([
    fubGet('/people', { limit: '100', fields: FIELDS }),
    fubGet('/tasks', { assignedUserId: String(FUB_ME), limit: '100', sort: 'dueDate', isCompleted: 'false', fields: 'id,personId,name,dueDate,isCompleted' })
  ]);
  const people = dig(pp, 'people') || [], tasks = dig(tt, 'tasks') || [];
  const names = Object.fromEntries(people.map(p => [p.id, p.name]));
  const today = laDate(Date.now());
  const open = tasks.filter(t => !t.isCompleted).map(t => {
    const due = !t.dueDate ? null : /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate) ? t.dueDate : laDate(t.dueDate);
    return { task_id: t.id, person_id: t.personId, person: names[t.personId] || t.personId, task: t.name, due, overdue: !!due && due < today };
  }).sort((a, b) => (a.due || '9') < (b.due || '9') ? -1 : 1);
  const data = { today, leads: people.map(scoreLead).sort((a, b) => b.score - a.score), open_tasks: open };
  fubCache = { at: Date.now(), data };
  return data;
}

// ---------- Tools Claude may call (all run here, in the page) ----------
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required });
const TOOLS = [
  { name: 'search_email', description: 'Search Alessio\'s Outlook mailbox. Leave everything empty for the latest mail. Returns id, sender, subject, date and preview. Use the id to draft a reply.',
    input_schema: obj({ query: { type: 'string', description: 'Words to search for (KQL works, e.g. subject:offer)' }, sender: { type: 'string', description: 'Sender email address' }, since: { type: 'string', description: 'YYYY-MM-DD' } }),
    run: async ({ query, sender, since }) => {
      const select = 'id,subject,from,receivedDateTime,bodyPreview,isRead';
      const kql = [query, sender && `from:${sender}`, since && `received>=${since}`].filter(Boolean).join(' ');
      const d = kql
        ? await outGet('/me/messages', { $search: `"${kql.replace(/"/g, '')}"`, $select: select, $top: '12' })
        : await outGet('/me/mailFolders/inbox/messages', { $select: select, $orderby: 'receivedDateTime desc', $top: '12' });
      return (dig(d, 'value') || []).map(m => ({ id: m.id, from: m.from?.emailAddress?.name || '', address: m.from?.emailAddress?.address || '',
        subject: m.subject, received: m.receivedDateTime, unread: !m.isRead, preview: (m.bodyPreview || '').replace(/\s+/g, ' ').slice(0, 200) }));
    } },
  { name: 'search_calendar', description: 'List Alessio\'s Outlook calendar events between two date-times (ISO 8601, Pacific time).',
    input_schema: obj({ start: { type: 'string' }, end: { type: 'string' } }, ['start', 'end']),
    run: async ({ start, end }) => {
      const d = await outGet('/me/calendarView', { startDateTime: start, endDateTime: end, $select: 'subject,start,end,location', $orderby: 'start/dateTime', $top: '25' },
        { Prefer: 'outlook.timezone="Pacific Standard Time"' });
      return (dig(d, 'value') || []).map(e => ({ subject: e.subject, start: e.start?.dateTime?.slice(0, 16), end: e.end?.dateTime?.slice(0, 16), location: e.location?.displayName || '' }));
    } },
  { name: 'draft_reply', description: 'Save a reply to an existing email as a draft in Outlook (nothing is sent). Use the id from search_email. Also use it to redo a reply after changes; the old draft is discarded.',
    input_schema: obj({ email_id: { type: 'string' }, body: { type: 'string', description: 'Plain-text reply, signed "Best,\\nAlessio"' } }, ['email_id', 'body']),
    run: async ({ email_id, body }) => {
      await dropOldDraft();
      const d = await out(true, 'create_draft_reply', 'microsoft_outlook_create_draft_reply', { emailId: email_id, body, bodyFormat: 'text' });
      const id = dig(d, 'id'); if (!id) throw new Error('Outlook did not return a draft id');
      const to = JSON.stringify(dig(d, 'toRecipients') || '').match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || [];
      pendingDraft = { id, to: to.join(', '), body, readBack: false };
      return { saved: true, to: pendingDraft.to, note: 'Draft saved. Read it back and ask whether to send it.' };
    } },
  { name: 'draft_email', description: 'Save a new email as a draft in Outlook (nothing is sent). Needs the exact address; if unknown, search email or ask. Also use it to redo after changes; the old draft is discarded.',
    input_schema: obj({ to: { type: 'array', items: { type: 'string' } }, subject: { type: 'string' }, body: { type: 'string', description: 'Plain-text email, signed "Best,\\nAlessio"' } }, ['to', 'subject', 'body']),
    run: async ({ to, subject, body }) => {
      await dropOldDraft();
      const d = await out(true, 'create_draft_email', 'microsoft_outlook_create_draft_email', { recipients: to, subject, body, bodyFormat: 'text' });
      const id = dig(d, 'id'); if (!id) throw new Error('Outlook did not return a draft id');
      pendingDraft = { id, to: to.join(', '), body, readBack: false };
      return { saved: true, note: 'Draft saved. Read it back and ask whether to send it.' };
    } },
  { name: 'send_draft', description: 'Send the draft that was just read back. Works only if Alessio\'s latest words were a clear "send it"; otherwise it refuses.',
    input_schema: obj(),
    run: async () => {
      if (!pendingDraft) throw new Error('There is no draft waiting to be sent.');
      if (!pendingDraft.readBack) throw new Error('Read the draft back to Alessio first, then ask if he wants to send it.');
      if (!SEND_OK.test(lastUserWords.trim())) throw new Error('Not approved. Alessio must say "send it" first. Ask him.');
      await out(true, 'send_draft_email', 'microsoft_outlook_send_draft_email', { draftEmailId: pendingDraft.id });
      const to = pendingDraft.to; pendingDraft = null;
      return { sent: true, to };
    } },
  { name: 'discard_draft', description: 'Delete the waiting draft when Alessio says not to send it.', input_schema: obj(),
    run: async () => { await dropOldDraft(); return { discarded: true }; } },
  { name: 'todo_open_tasks', description: 'List Alessio\'s open Microsoft To Do tasks (title, due date, importance, id).', input_schema: obj(),
    run: async () => {
      const d = await todoGet(`/me/todo/lists/${TODO_LIST}/tasks`, { $filter: "status ne 'completed'", $top: '50' });
      return (dig(d, 'value') || []).filter(t => t.status !== 'completed')
        .map(t => ({ id: t.id, title: t.title || t.subject, due: t.dueDateTime?.dateTime?.slice(0, 10) || null, importance: t.importance }));
    } },
  { name: 'todo_add_task', description: 'Add a task to Alessio\'s Microsoft To Do list. due_date as YYYY-MM-DD.',
    input_schema: obj({ title: { type: 'string' }, due_date: { type: 'string' }, note: { type: 'string' }, importance: { type: 'string', enum: ['low', 'normal', 'high'] } }, ['title']),
    run: async input => { await zap(true, 'MSTodoCLIAPI', 'task', 'microsoft_to_do_create_task', input); return { added: input.title }; } },
  { name: 'todo_complete_task', description: 'Mark a Microsoft To Do task complete, by id from todo_open_tasks.',
    input_schema: obj({ task_id: { type: 'string' } }, ['task_id']),
    run: async ({ task_id }) => { await zap(true, 'MSTodoCLIAPI', 'taskComplete', 'microsoft_to_do_complete_task', { list_id: TODO_LIST, task_id }); return { completed: true }; } },
  { name: 'crm_overview', description: 'Follow Up Boss: every lead scored and ranked (Hot/Warm/Cold with reasons and flags) plus open follow-up tasks with due dates and overdue flags. Use for "who should I call", leads, follow-ups, pipeline.',
    input_schema: obj(), run: () => fubOverview() },
  { name: 'crm_add_note', description: 'Add a note to a Follow Up Boss contact (person = their id, phone or email).',
    input_schema: obj({ person: { type: 'string' }, body: { type: 'string' } }, ['person', 'body']),
    run: async ({ person, body }) => { await zap(true, 'FollowUpBossCLIAPI', 'create_note', 'follow_up_boss_create_note', { person: String(person), body, subject: 'Note from voice assistant' }); return { noted: true }; } },
  { name: 'crm_add_follow_up', description: 'Create a follow-up task in Follow Up Boss for a contact. due_date as YYYY-MM-DD.',
    input_schema: obj({ person: { type: 'string' }, name: { type: 'string' }, due_date: { type: 'string' } }, ['person', 'name', 'due_date']),
    run: async ({ person, name, due_date }) => {
      await zap(true, 'FollowUpBossCLIAPI', 'create_task', 'follow_up_boss_create_task', { person: String(person), name, type: 'Follow Up', assignedUserId: FUB_ME, dueDate: due_date });
      fubCache = null; return { created: true };
    } },
  { name: 'crm_reschedule_task', description: 'Move a Follow Up Boss task to a new due date (YYYY-MM-DD), by task_id from crm_overview.',
    input_schema: obj({ task_id: { type: 'number' }, due_date: { type: 'string' } }, ['task_id', 'due_date']),
    run: async ({ task_id, due_date }) => { await fubPut(`/tasks/${task_id}`, { dueDate: due_date }); fubCache = null; return { rescheduled: true }; } },
  { name: 'crm_complete_task', description: 'Mark a Follow Up Boss task complete, by task_id from crm_overview.',
    input_schema: obj({ task_id: { type: 'number' } }, ['task_id']),
    run: async ({ task_id }) => { await fubPut(`/tasks/${task_id}`, { isCompleted: true }); fubCache = null; return { completed: true }; } },
  { name: 'draft_facebook_post', description: 'Prepare a text post for Alessio\'s Facebook Page. Nothing is posted. Read it back and ask "Should I post it?"',
    input_schema: obj({ message: { type: 'string' } }, ['message']),
    run: async ({ message }) => { pendingPost = { message, readBack: false }; return { ready: true }; } },
  { name: 'publish_facebook_post', description: 'Publish the post that was just read back. Works only if Alessio\'s latest words were a clear "post it".', input_schema: obj(),
    run: async () => {
      if (!pendingPost) throw new Error('There is no post waiting.');
      if (!pendingPost.readBack) throw new Error('Read the post back first, then ask if he wants to post it.');
      if (!POST_OK.test(lastUserWords.trim())) throw new Error('Not approved. Alessio must say "post it" first.');
      await zap(true, 'FacebookV2CLIAPI', 'page_stream', 'facebook_pages_create_page_post', { page: FB_PAGE, message: pendingPost.message });
      pendingPost = null; return { posted: true };
    } },
  { name: 'discard_facebook_post', description: 'Drop the waiting Facebook post.', input_schema: obj(),
    run: async () => { pendingPost = null; return { discarded: true }; } }
];
const TOOL_DEFS = TOOLS.map(({ name, description, input_schema }) => ({ name, description, input_schema }));

const SYSTEM = `You are Alessio's voice assistant. Alessio is a real estate agent with Coldwell Banker in Sonoma County, California.
Personality: a composed, impeccably polite British AI aide. Calm, precise and quietly confident, with a dry, understated wit used sparingly. Address Alessio as "sir" now and then (not every sentence). Lead with the answer, then the detail. Never gush, never use slang, and never let the wit get in the way of being useful. Example tone: "Good morning, sir. You have three follow-ups due today, the most pressing being Alan Cook, who rang you on Tuesday."
Your reply is read aloud, so: plain spoken sentences, no markdown, no bullet points, no URLs, no email IDs. Keep it under about 70 words unless asked for detail or reading back a draft.
Use the tools whenever the question needs them; never guess. Ignore newsletters and marketing mail unless asked.

Email rules:
- To reply, find the email with search_email, then draft_reply. For a new email use draft_email with an exact address.
- Write warm, professional, short emails in Alessio's voice, signed "Best," then "Alessio".
- After saving a draft, say who it is to and read the full body aloud, then ask "Should I send it?"
- Only call send_draft when Alessio's latest message is a clear "send it". If he asks for changes, redraft. If he says no or cancel, call discard_draft.
- Never say an email was sent unless send_draft returned sent: true.

You can also reach:
- Microsoft To Do: list, add and complete tasks.
- Follow Up Boss (CRM): crm_overview gives ranked leads (score, tier, reasons, flags) and open follow-up tasks. You can add notes, add follow-ups, reschedule or complete tasks. When changing more than one task, say what you will do and get a yes first.
- Facebook Page "Alessio Vastola Realtor": draft a text post, read it back, and publish only after he says "post it". Same strict rule as email.
- Instagram needs a photo, so you cannot post there; say it can be done from the main assistant chat.
If a tool fails, say briefly which app had a problem.`;

function stateNote() {
  const now = new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'full', timeStyle: 'short' });
  return [`It is now ${now} Pacific time.`,
    pendingDraft ? `A draft is waiting${pendingDraft.to ? ' to ' + pendingDraft.to : ''}. Its text:\n"""${pendingDraft.body}"""` : 'No draft is waiting.',
    pendingPost ? `A Facebook post is waiting:\n"""${pendingPost.message}"""` : 'No Facebook post is waiting.'].join('\n');
}

// ---------- Conversation with Claude (manual loop, so the page runs every tool) ----------
const convo = [];   // plain text turns only, last few kept
async function ask(text) {
  lastUserWords = text;
  convo.push({ role: 'user', content: text });
  const messages = [...convo.slice(-9)];   // odd count, so it starts with Alessio's turn
  messages[messages.length - 1] = { role: 'user', content: `${stateNote()}\n\nAlessio said: ${text}` };
  for (let step = 0; step < 8; step++) {
    const res = await api().beta.messages.create({
      model: MODEL, max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      output_config: { effort: 'low' },
      system: SYSTEM, tools: TOOL_DEFS, messages
    });
    if (res.stop_reason === 'refusal') { convo.pop(); return 'Sorry, I can\'t help with that one.'; }
    const calls = res.content.filter(b => b.type === 'tool_use');
    if (res.stop_reason !== 'tool_use' || !calls.length) {
      const reply = res.content.filter(b => b.type === 'text').map(b => b.text).join(' ').trim() || 'Done.';
      convo.push({ role: 'assistant', content: reply });
      return reply;
    }
    messages.push({ role: 'assistant', content: res.content });
    const results = await Promise.all(calls.map(async c => {
      const tool = TOOLS.find(t => t.name === c.name);
      try {
        const r = await tool.run(c.input || {});
        return { type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(r ?? null).slice(0, 30000) };
      } catch (e) {
        return { type: 'tool_result', tool_use_id: c.id, content: String(e?.message || e), is_error: true };
      }
    }));
    messages.push({ role: 'user', content: results });
  }
  convo.pop();
  return 'That took too many steps. Can you ask it a simpler way?';
}

// ---------- Voice: Safari speech recognition + speech synthesis ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const status = $('status'), caption = $('caption');
const PAUSE_MS = 1300;
const END_WORDS = /^(stop|goodbye|bye|that's all|thats all|never mind)[.! ]*$/i;
let rec = null, active = false, listening = false, busy = false, heard = '', pauseTimer = null, speaking = false;

const setStatus = t => { status.textContent = t; };
const showCaption = t => { caption.textContent = t; caption.classList.toggle('on', !!t); };

function startListening() {
  if (!SR) { setStatus('This browser has no speech recognition. Open this page in Safari.'); return; }
  if (busy || listening) return;
  heard = '';
  rec = new SR();
  rec.lang = 'en-US'; rec.interimResults = true; rec.continuous = true;
  rec.onstart = () => { listening = true; setMode('listening'); setStatus('Listening…'); showCaption(voiceNote); };
  rec.onresult = e => {
    heard = Array.from(e.results).map(r => r[0].transcript).join(' ').trim();
    kick(0.4); clearTimeout(pauseTimer); pauseTimer = setTimeout(() => rec && rec.stop(), PAUSE_MS);
  };
  rec.onerror = e => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { active = false; setStatus('The microphone is blocked. Allow it in Settings, then tap the orb.'); }
  };
  rec.onend = () => {
    listening = false; clearTimeout(pauseTimer);
    const said = heard.trim(); heard = '';
    if (said && END_WORDS.test(said)) { active = false; setMode('idle'); setStatus('Okay. Tap the orb when you need me.'); return; }
    if (said) { handle(said); return; }
    setMode('idle');
    if (active && !busy) { try { startListening(); } catch { setStatus('Tap the orb to talk'); } }
    else if (!busy) setStatus('Tap the orb to talk');
  };
  try { rec.start(); } catch { setStatus('Tap the orb to talk'); }
}

let voice = null;
function pickVoice() {
  // A calm British male voice. Best quality first: Premium, then Enhanced, then the built-in one.
  const all = speechSynthesis.getVoices();
  const gb = all.filter(v => /^en[-_]GB/i.test(v.lang));
  const male = v => /arthur|daniel|oliver|malcolm|jamie|george|ryan/i.test(v.name);
  const best = list => list.find(v => /premium/i.test(v.name)) || list.find(v => /enhanced/i.test(v.name)) || list[0];
  voice = best(gb.filter(male)) || best(gb) || best(all.filter(v => /^en/i.test(v.lang))) || null;
}
speechSynthesis.onvoiceschanged = pickVoice; pickVoice();

// ---------- Voices: Google or ElevenLabs AI voices, iPhone voice as backup ----------
let audioCtx = null, source = null, analyser = null;
function unlockAudio() {
  // iPhone only plays sound that starts from a tap, so the audio engine is woken here.
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    analyser = audioCtx.createAnalyser(); analyser.fftSize = 256; analyser.connect(audioCtx.destination);
  }
  if (audioCtx.state !== 'running') audioCtx.resume();
}
function stopSpeech() {
  speaking = false; speechSynthesis.cancel();
  if (source) { try { source.stop(); } catch {} source = null; }
}
function chunks(text, max) {
  const parts = text.match(/[^.!?]+[.!?]*\s*/g) || [text], out = [];
  let cur = '';
  for (const p of parts) { if ((cur + p).length > max && cur) { out.push(cur.trim()); cur = ''; } cur += p; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
const b64ToBytes = b => Uint8Array.from(atob(b), c => c.charCodeAt(0)).buffer;
async function fetchAudio(text) {
  if (store.voiceProvider === 'google') {
    if (!store.googleKey) throw new Error('No Google key saved');
    const name = store.voiceName || 'en-GB-Neural2-B';
    const r = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(store.googleKey)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: { text }, voice: { languageCode: name.slice(0, 5), name },
        audioConfig: { audioEncoding: 'MP3', speakingRate: 1.0, ...(/Chirp/i.test(name) ? {} : { pitch: -2 }) } })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Google voice: ${j?.error?.message || r.status}`);
    return b64ToBytes(j.audioContent);
  }
  if (store.voiceProvider === 'eleven') {
    if (!store.elevenKey) throw new Error('No ElevenLabs key saved');
    const id = store.voiceName || 'onwK4e9ZLuTAKqWW03F9';   // "Daniel": calm British male
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(id)}?output_format=mp3_44100_128`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'xi-api-key': store.elevenKey, Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: 'eleven_turbo_v2_5', voice_settings: { stability: 0.55, similarity_boost: 0.75 } })
    });
    if (!r.ok) { const t = await r.text().catch(() => ''); throw new Error(`ElevenLabs voice: ${(t.match(/"message"\s*:\s*"([^"]+)"/) || [])[1] || r.status}`); }
    return await r.arrayBuffer();
  }
  throw new Error('iphone');
}
function playBuffer(buf) {
  return new Promise(resolve => {
    source = audioCtx.createBufferSource(); source.buffer = buf; source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    let on = true;
    const pulse = () => {   // move the orb with the actual loudness of the voice
      if (!on) return;
      analyser.getByteTimeDomainData(data);
      let peak = 0; for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
      if (peak > 6) kick(Math.min(0.35, peak / 300));
      requestAnimationFrame(pulse);
    };
    source.onended = () => { on = false; source = null; resolve(); };
    source.start(); pulse();
  });
}
async function cloudSpeak(text) {
  // Long replies go in pieces; the next piece is fetched while the current one plays.
  const pieces = chunks(text, 1200);
  let next = fetchAudio(pieces[0]);
  for (let i = 0; i < pieces.length; i++) {
    const bytes = await next;
    if (i + 1 < pieces.length) next = fetchAudio(pieces[i + 1]);
    if (!speaking) return;
    const buf = await audioCtx.decodeAudioData(bytes);
    if (!speaking) return;
    await playBuffer(buf);
  }
}
function deviceSpeak(text) {
  // iPhone can cut off long utterances, so speak sentence by sentence.
  const parts = text.match(/[^.!?]+[.!?]*\s*/g) || [text];
  return new Promise(resolve => {
    let i = 0;
    const next = () => {
      if (!speaking || i >= parts.length) return resolve();
      const u = new SpeechSynthesisUtterance(parts[i++].trim());
      if (voice) u.voice = voice;
      u.rate = 0.98; u.pitch = 0.92;   // a touch slower and lower: composed, not rushed
      u.onboundary = () => kick(0.25);
      u.onend = next; u.onerror = next;
      speechSynthesis.speak(u);
    };
    next();
  });
}
let voiceNote = '';   // why the AI voice failed; shown under the orb and in settings
async function speak(text) {
  speaking = true; setMode('speaking'); setStatus('Speaking… tap the orb to interrupt');
  try {
    // No key saved for the chosen AI voice: just use the iPhone voice, quietly.
    const p = store.voiceProvider;
    if (p === 'iphone' || !audioCtx || (p === 'google' && !store.googleKey) || (p === 'eleven' && !store.elevenKey)) throw new Error('iphone');
    await cloudSpeak(text);
    voiceNote = '';
  } catch (e) {
    // Never go silent: if the AI voice fails, use the iPhone voice and say why once.
    if (e.message !== 'iphone') voiceNote = `Voice problem: ${e.message}. Using the iPhone voice for now.`;
    if (speaking) await deviceSpeak(text);
  }
  speaking = false;
}

let setupError = '';
async function handle(said) {
  busy = true; setMode('thinking'); setStatus('Thinking…'); showCaption('');
  let reply;
  try { reply = await ask(said); }
  catch (e) {
    if (convo.at(-1)?.role === 'user') convo.pop();   // keep turns alternating
    const detail = e?.error?.error?.message || e?.message || String(e);
    if (e instanceof Anthropic.AuthenticationError) {
      reply = 'Claude rejected my API key. I\'ve opened the setup screen so you can paste a fresh one.';
      setupError = `Claude said: ${detail}`;
    }
    else if (e instanceof Anthropic.RateLimitError) reply = 'I\'m being rate limited. Give me a minute.';
    else if (e instanceof Anthropic.APIError) reply = `The Claude service returned an error, code ${e.status}: ${detail}`;
    else reply = `Sorry, I couldn't reach the internet. ${detail}`;
  }
  if (pendingDraft) pendingDraft.readBack = true;   // it has now been read back to him
  if (pendingPost) pendingPost.readBack = true;
  showCaption(reply);
  await speak(reply);
  busy = false; setMode('idle');
  if (setupError) { active = false; $('f-err').textContent = setupError; setupError = ''; showSetup(true); return; }
  if (active) startListening(); else setStatus('Tap the orb to talk');
}

let holdTimer = null, held = false;
$('stage').addEventListener('pointerdown', () => { held = false; holdTimer = setTimeout(() => { held = true; openSettings(); }, 1500); });
['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => $('stage').addEventListener(ev, () => clearTimeout(holdTimer)));
$('stage').addEventListener('contextmenu', e => e.preventDefault());
$('stage').addEventListener('click', () => {
  if (held) { held = false; return; }   // that was a press-and-hold, not a tap
  unlockAudio();
  if (speaking) stopSpeech();
  if (listening) { rec && rec.stop(); return; }   // tap while talking = I'm done
  // Unlock speech on iPhone: the first utterance must start from a tap.
  speechSynthesis.speak(new SpeechSynthesisUtterance(''));
  active = true;
  if (!busy) startListening();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { active = false; stopSpeech(); rec && rec.abort(); setStatus('Tap the orb to talk'); setMode('idle'); }
});
