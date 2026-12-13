'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

function phone(rootChildren = 1) {
  class Storage {
    constructor() { this.values = new Map(); }
    get length() { return this.values.size; }
    key(index) { return [...this.values.keys()][index] ?? null; }
    getItem(key) { return this.values.get(key) ?? null; }
    setItem(key, value) { this.values.set(String(key), String(value)); }
    removeItem(key) { this.values.delete(key); }
    clear() { this.values.clear(); }
  }
  const events = new Map(), outgoing = [];
  const timers = new Map(); let timerId = 0;
  const root = {childElementCount: rootChildren, workspace: false, querySelector() {return this.workspace ? {} : null;}};
  let mutation;
  const port = {postMessage: raw => outgoing.push(JSON.parse(raw)), start() {}};
  const scope = {
    localStorage: new Storage(), location: {href: 'https://appassets.opencore.local/index.html'},
    document: {
      readyState: 'complete', documentElement: {},
      querySelector: selector => selector.includes('nonce') ? {content: 'trusted-page'} : null,
      getElementById: id => id === 'root' ? root : null,
      addEventListener(name, callback) { events.set(name, callback); },
    },
    addEventListener(name, callback) { events.set(name, callback); }, dispatchEvent() {},
    MutationObserver: class {constructor(callback) {mutation = callback;} observe() {} disconnect() {}},
    fetch: async () => new Response('{}'), Headers, Response, ReadableStream, URL, TextEncoder,
    StorageEvent: class {}, Map, Promise, Error, Object,
    setTimeout(callback, delay) {const id=++timerId; timers.set(id,{callback,delay}); return id;},
    clearTimeout(id) {timers.delete(id);},
  };
  scope.window = scope; scope.globalThis = scope;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assets/mobile-shim.js'), 'utf8'), scope);
  events.get('message')({data: 'opencore-mobile-port:trusted-page', ports: [port]});
  return {scope, port, outgoing, root, timers, events, mutate: () => mutation?.()};
}

test('native loading stays visible until the real app root renders', () => {
  const client = phone(0);
  assert.equal(client.outgoing.some(item => item.kind === 'phone-ready'), false);
  client.root.childElementCount = 1; client.mutate();
  assert.equal(client.outgoing.some(item => item.kind === 'phone-ready'), false, 'An account loading card is not a ready workspace');
  client.root.workspace = true; client.mutate();
  assert.equal(client.outgoing.filter(item => item.kind === 'phone-ready').length, 1);
  client.mutate();
  assert.equal(client.outgoing.filter(item => item.kind === 'phone-ready').length, 1);
});

test('a stalled startup command times out and offers native connection recovery', async () => {
  const client=phone();
  const pending=client.scope.__TAURI_INTERNALS__.invoke('account_action',{action:'startup_status',args:{}});
  await Promise.resolve();
  const timeout=[...client.timers.values()].find(item=>item.delay<=20000);
  assert.ok(timeout,'Startup requests need a bounded deadline');
  timeout.callback();
  await assert.rejects(pending,/PC.*respond|timed out/i);
  assert.ok(client.outgoing.some(item=>item.kind==='phone-startup-error'));
});

test('successful replies clear deadlines and streaming responses have no whole-generation deadline', async () => {
  const client=phone();
  const pending=client.scope.__TAURI_INTERNALS__.invoke('get_snapshot');
  await Promise.resolve();
  const request=client.outgoing.find(item=>item.command==='get_snapshot');
  client.port.onmessage({data:JSON.stringify({type:'result',id:request.id,ok:true,value:{}})});
  await pending; assert.equal(client.timers.size,0);
  const stream=client.scope.fetch('http://127.0.0.1:1/api/private/send',{method:'POST',body:'{}'});
  await Promise.resolve();
  const job=client.outgoing.find(item=>item.path==='/api/private/send');
  client.port.onmessage({data:JSON.stringify({type:'stream-start',id:job.id,status:200,contentType:'text/event-stream'})});
  assert.equal(client.timers.size,0);
  await stream;
});

test('a lost PC connection rejects pending and new commands instead of leaving them hanging', async () => {
  const client = phone();
  const pending = client.scope.__TAURI_INTERNALS__.invoke('get_snapshot');
  await Promise.resolve();
  client.port.onmessage({data: JSON.stringify({type: 'connection-lost', error: 'PC disconnected. Reconnecting…'})});
  const result = await Promise.race([pending.then(() => 'resolved', error => error.message), new Promise(resolve => setTimeout(() => resolve('still waiting'), 30))]);
  assert.equal(result, 'PC disconnected. Reconnecting…');
  await assert.rejects(client.scope.__TAURI_INTERNALS__.invoke('get_snapshot'), /PC disconnected/);
});

test('execution settings use a phone-native action and never a forwarded PC command', async () => {
  const client=phone();const pending=client.scope.__opencoreExecutionSettings();await Promise.resolve();
  const outgoing=client.outgoing.find(item=>item.kind==='phone-execution-settings');
  assert.ok(outgoing);assert.equal(outgoing.command,undefined);
  client.port.onmessage({data:JSON.stringify({type:'result',id:outgoing.id,ok:true,value:null})});await pending;
});

test('routine update action requests only web UI assets', async () => {
  const client=phone(),pending=client.scope.__opencoreCheckAppUpdates();await Promise.resolve();
  const outgoing=client.outgoing.find(item=>item.kind==='phone-ui-check');assert.ok(outgoing);
  assert.equal(client.outgoing.some(item=>item.kind==='phone-app-update'),false);
  client.port.onmessage({data:JSON.stringify({type:'result',id:outgoing.id,ok:true})});await pending;
});

test('live reload waits for a ready idle page, empty drafts and finished commands', async () => {
  const client=phone();let fields=[];client.scope.document.querySelectorAll=()=>fields;
  const probe=()=>{client.port.onmessage({data:JSON.stringify({type:'ui-reload-probe',ticket:'next'})});return client.outgoing.at(-1).safe;};
  assert.equal(probe(),false);client.root.workspace=true;client.mutate();assert.equal(probe(),true);
  fields=[{value:'Unsent private draft',type:'text'}];assert.equal(probe(),false);fields=[];
  const pending=client.scope.__TAURI_INTERNALS__.invoke('get_snapshot');await Promise.resolve();assert.equal(probe(),false);
  const request=client.outgoing.find(item=>item.command==='get_snapshot');
  client.port.onmessage({data:JSON.stringify({type:'result',id:request.id,ok:true,value:{activeConversationIds:['running']}})});await pending;assert.equal(probe(),false);
  client.port.onmessage({data:JSON.stringify({type:'event',payload:{event:'opencore-generation',payload:{done:true}}})});assert.equal(probe(),true);
});

test('reconnect retains the document, restores subscriptions and never replays a send', async () => {
  const client=phone();client.root.workspace=true;client.mutate();
  const listen=client.scope.__TAURI_INTERNALS__.invoke('plugin:event|listen',{event:'opencore-generation',handler:17});await Promise.resolve();
  let request=client.outgoing.find(item=>item.command==='plugin:event|listen');client.port.onmessage({data:JSON.stringify({type:'result',id:request.id,ok:true,value:3})});await listen;
  const send=client.scope.__TAURI_INTERNALS__.invoke('send_chat_message',{request:{text:'Send exactly once'}});await Promise.resolve();
  client.port.onmessage({data:JSON.stringify({type:'connection-lost'})});await assert.rejects(send,/disconnect/i);
  const next=[],port={postMessage:raw=>next.push(JSON.parse(raw)),start(){}};
  client.events.get('message')({data:'opencore-mobile-reconnect:trusted-page',ports:[port]});await Promise.resolve();
  assert.equal(client.root.workspace,true,'No page reload or composer replacement');
  assert.equal(next.filter(item=>item.command==='plugin:event|listen').length,1);
  assert.equal(next.some(item=>item.command==='send_chat_message'),false);
  request=next.find(item=>item.command==='plugin:event|listen');port.onmessage({data:JSON.stringify({type:'result',id:request.id,ok:true,value:9})});await Promise.resolve();await Promise.resolve();
  const unlisten=client.scope.__TAURI_INTERNALS__.invoke('plugin:event|unlisten',{eventId:3});await Promise.resolve();
  request=next.find(item=>item.command==='plugin:event|unlisten');assert.equal(request.args.eventId,9);
  port.onmessage({data:JSON.stringify({type:'result',id:request.id,ok:true})});await unlisten;
});

test('a studio output opened from the phone is downloaded from the paired PC, not opened in PC Explorer', async () => {
  const client=phone();
  client.scope.__TAURI_INTERNALS__.invoke('open_studio_output',{id:'job-1',path:'C:\\Users\\me\\AppData\\Roaming\\ai.opencore.control-center\\studio\\job-1\\song.wav'});
  await Promise.resolve();
  const open=client.outgoing.find(item=>item.kind==='phone-open');
  assert.ok(open,'The phone must open the file itself');
  assert.equal(open.args.path,'C:\\Users\\me\\AppData\\Roaming\\ai.opencore.control-center\\studio\\job-1\\song.wav');
  assert.equal(client.outgoing.some(item=>item.kind==='invoke'&&item.command==='open_studio_output'),false,'Explorer must not open on the PC');
});
