const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function setup(){
  let probes=0,fail=false;const requests=[];
  const source=fs.readFileSync(path.join(__dirname,'hub-ui.js'),'utf8').split('async function $hubRefresh')[0];
  const context={window:{__TAURI_INTERNALS__:{invoke:async()=>({hubBridge:{available:true,url:'http://127.0.0.1:'+ (++probes===1?4100:4200),secret:'private'}})}},
    fetch:async(url,options)=>{requests.push({url,method:options.method});if(fail){fail=false;throw new TypeError('Failed to fetch');}return new Response('{}');},
    AbortController,setTimeout,clearTimeout,Response,Error,Date,JSON};
  vm.createContext(context);vm.runInContext(source+';this.request=$hubRequest;',context);
  return {context,requests,breakConnection(){fail=true;},get probes(){return probes;}};
}
test('a restarted managed helper is rediscovered after a failed read',async()=>{
  const h=setup();await h.context.request('/status');h.breakConnection();await h.context.request('/status');
  assert.equal(h.probes,2);assert.match(h.requests.at(-1).url,/:4200/);
});
test('an ambiguous failed write is not replayed; the next request uses the new helper',async()=>{
  const h=setup();await h.context.request('/status');h.breakConnection();
  await assert.rejects(h.context.request('/images/generate',{request:{prompt:'private'}}));
  assert.equal(h.requests.filter(r=>r.url.endsWith('/images/generate')).length,1);
  await h.context.request('/status');assert.equal(h.probes,2);
});

test('a saved profile reconnects before sending even when the selected mode needs verification',async()=>{
  let probes=0;
  const calls=[],entry={id:'hf-local',providerId:'local-provider',profileId:'api:local',repository:'local/model',
    status:'installed',category:'text',runtimeReady:false,operatingMode:'echo',
    operatingModes:[{id:'native',contextTokens:262144},{id:'echo',contextTokens:8192}]};
  const context=vm.createContext({AbortController,setTimeout,clearTimeout,Response,entry,sc:'provider-change',
    document:{createElement:()=>({}),head:{appendChild(){}}},
    CustomEvent:class{},window:{dispatchEvent(){},__TAURI_INTERNALS__:{invoke:async(command,args)=>{
      if(command==='runtime_setup_probe')return {hubBridge:{available:true,url:'http://127.0.0.1:'+ (++probes===1?61992:49741),secret:'fixture'}};
      if(command==='api_provider_save'){calls.push(['save',args.input.baseUrl,args.input.contextTokens]);return {id:entry.providerId};}
      if(command==='api_provider_model')return {models:[{id:entry.id,profileId:entry.profileId}]};
      throw Error(command);
    }}},
    fetch:async(url)=>{
      if(url.includes(':61992'))throw new TypeError('The old bridge stopped');
      const route=new URL(url).pathname;
      if(route==='/api/status')return new Response(JSON.stringify({catalog:[entry]}));
      calls.push([route]);return new Response('{}');
    }});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'hub-ui.js'),'utf8')+`
    $hubState={...$hubState,loaded:true,catalog:[entry]};
    globalThis.__opencoreHubSelectedProfile='api:local';
    this.send=()=> $hubInvoke('send_chat_message',{request:{conversationId:'chat',submissionId:'turn'}},async()=> 'sent');
  `,context);
  assert.equal(await context.send(),'sent');
  assert.deepEqual(calls,[['save','http://127.0.0.1:49741/v1',8192],['/api/catalog/profile'],['/api/context'],['/api/context/release']]);
});
