import assert from 'node:assert/strict';
import test from 'node:test';
let install;
globalThis.window = { __ModuleLoader__: { load: ({ factory }) => { install = factory().installQueueEnterShortcut; } } };
await import('../lib/client.js');

function setup(t) {
  const events = new EventTarget();
  const input = { draft: 'first', phase: 'plain', attachmentIds: [], queue: [] };
  const session = { running: true, subagent: null };
  const native = [];
  class Key extends Event { constructor(type, props) { super(type, props); Object.assign(this, {key: 'Enter', code: 'Enter', ...Object.fromEntries(Object.entries(props).filter(([k]) => !['bubbles','cancelable','composed'].includes(k)))}); } }
  let focused = true, menu = false, inComposer = true;
  const doc = { defaultView: { KeyboardEvent: Key }, get activeElement() { return focused ? editor : null; } };
  const editor = { ownerDocument: doc, isContentEditable: true, contains: x => x === editor, hasAttribute: () => false,
    closest: s => s === '[data-conversation-session]' ? {getAttribute: () => 's1'} : null,
    dispatchEvent: e => { native.push([e.key,e.ctrlKey]); return true; } };
  events.closest = () => inComposer ? editor : null;
  const shell = { state: { getSnapshot: () => input }, editor: { getRootElement: () => editor } };
  const binding = { session: {getSnapshot: () => session}, ctx: {get: k => k === 'conversation' ? {input: {for: () => shell}} : null} };
  const ctx = { get: k => k === 'sessions' ? { binding: id => id === 's1' ? binding : null } : k === 'inputTriggers' ? {sessionOf: () => ({menu:{getSnapshot: () => ({open: menu})}})} : null };
  const dispose = install(ctx, events);
  t.after(dispose);
  return {input, session, native, dispose, key(props={}) { const e=new Key('keydown',{cancelable:true,...props}); events.dispatchEvent(e); return e.defaultPrevented; },
    blur() { focused=false; events.dispatchEvent(new Event('focusout')); }, focus() { focused=true; }, menu(v){menu=v;}, outside(){inComposer=false;} };
}

test('native queue then automatic blur/refocus: bare Enter is exactly one Ctrl+Enter', t=>{
  const h=setup(t); assert.equal(h.key(),false);
  h.input.phase='sending'; h.blur(); h.input.phase='plain'; h.input.draft=''; h.input.queue=[{id:'old'},{id:'new'}]; h.focus();
  assert.equal(h.key(),true); assert.deepEqual(h.native,[['Enter',true]]);
});
for(const [label,modify,props] of [
  ['idle',h=>h.session.running=false],['no queue',h=>h.input.queue=[]],['new draft',h=>h.input.draft='new'],
  ['attachments',h=>h.input.attachmentIds=['img']],['pending admission',h=>h.input.phase='sending'],['open menu',h=>h.menu(true)],
  ['other editor',h=>h.outside()],['unfocused',h=>h.blur()],['IME',()=>{},{isComposing:true}],['IME legacy',()=>{},{keyCode:229}],
  ['held Enter',()=>{},{repeat:true}],['newline',()=>{},{shiftKey:true}],['native shortcut',()=>{},{ctrlKey:true}],['unloaded',h=>h.dispose()],
]) test(`${label}: leave key native`,t=>{const h=setup(t); h.input.draft=''; h.input.queue=[{id:'a'}]; modify(h); assert.equal(h.key(props),false); assert.deepEqual(h.native,[]);});
