/* Managed Hub imports use the installed model library and installation admission. */
const $hubListeners = new Set();
let $hubDescriptor = null, $hubConnecting = null, $hubStatusPending = null, $hubStatusAt = 0, $hubNativeLibrary=null,$connectorProfilesPending=null;
let $hubState = {catalog: [], progress: null, available: false, loaded: false, error: '', tokenConfigured: false};
let $hubTimer = null;
const $hubProviderSync=new Map();
function $hubContext(entry){const mode=entry.operatingMode||'echo';return Math.min(entry.runtimePreparation?.contextTokens||entry.operatingModes?.find(item=>item.id===mode)?.contextTokens||entry.contextTokens||32768,mode==='native'?1048576:32768);}
function $hubTitle(entry){
  return [entry.familyLabel||entry.repository?.split('/').at(-1)||entry.name||'Local model',
    entry.quantization,entry.operatingMode==='native'?'Native':'ECHO'].filter(Boolean).join(' · ');
}
function $hubPublish(value) {
  if(value.connectorProfiles&&typeof $publishConnectorProfiles==='function'&&JSON.stringify(value.connectorProfiles.disconnected)!==JSON.stringify($connectorProfiles.disconnected))$publishConnectorProfiles(value.connectorProfiles);
  if(value.catalog){
    globalThis.__opencoreManagedModelIds=new Set(value.catalog.map(entry=>entry.id));
    const local=value.catalog.filter(entry=>entry.profileId&&(entry.category||entry.libraryCategory||'text')==='text');
    globalThis.__opencoreHubEchoProfiles=new Set(local.filter(entry=>entry.operatingMode!=='native').map(entry=>entry.profileId));
    globalThis.__opencoreLocalProfiles=new Map(local.map(entry=>[entry.profileId,{label:$hubTitle(entry),
      description:'Local model · '+$hubContext(entry).toLocaleString()+' context tokens'+(entry.runtimePreparation?.runtimeBackend?' · '+entry.runtimePreparation.runtimeBackend.toUpperCase():'')}]));
  }
  if (Object.entries(value).some(([key,item])=>item!==$hubState[key]&&JSON.stringify(item)!==JSON.stringify($hubState[key]))) {
    $hubState = {...$hubState,...value}; $hubListeners.forEach(fn => fn());
  }
}
async function $hubConnect() {
  if ($hubDescriptor) return $hubDescriptor;
  if (!$hubConnecting) $hubConnecting = window.__TAURI_INTERNALS__.invoke('runtime_setup_probe', {}).then(inventory => {
    const descriptor = inventory?.hubBridge;
    if (!descriptor?.available || !/^http:\/\/127\.0\.0\.1:\d+$/.test(descriptor.url) || !descriptor.secret) throw new Error(descriptor?.reason || 'The managed Hugging Face service could not start.');
    $hubDescriptor = descriptor; $hubProviderSync.clear(); $hubPublish({available:true, error:''}); return descriptor;
  }).catch(error => { $hubPublish({available:false, loaded:true, error:String(error)}); throw error; }).finally(() => {$hubConnecting=null;});
  return $hubConnecting;
}
async function $hubRequest(path, body, method, retried=false) {
  const descriptor = await $hubConnect(), controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), path==='/speech/transcribe'?185000:path==='/memory/recover'||path==='/prompts/improve'?90000:45000);
  try {
    const response = await fetch(descriptor.url + '/api' + path, {method:method || (body === undefined ? 'GET' : 'POST'),
      headers:{'Content-Type':'application/json', [descriptor.authHeader || 'X-OpenCore-Hub-Secret']:descriptor.secret,
        ...(path==='/status'&&/^[a-f0-9]{64}$/.test($hubState.catalogRevision||'')?{'X-OpenCore-Catalog-Revision':$hubState.catalogRevision}:{})},
      ...(body===undefined?{}:{body:JSON.stringify(body)}), signal:controller.signal});
    if(response.status===401||response.status===403){
      if($hubDescriptor===descriptor)$hubDescriptor=null;
      $hubStatusAt=0;
      if(body===undefined&&(!method||method==='GET')&&!retried)return $hubRequest(path,body,method,true);
    }
    const value = await response.json();
    if (!response.ok) throw new Error(value.error?.message || value.error || 'The Hugging Face operation failed.');
    return value;
  } catch(error) {
    // A helper restart changes its port and secret. Retire stale descriptors,
    // retry reads once, and leave writes to the caller to prevent duplicate jobs.
    if(error?.name==='TypeError'||error?.name==='AbortError'){
      if($hubDescriptor===descriptor)$hubDescriptor=null;$hubStatusAt=0;
      if(body===undefined&&(!method||method==='GET')&&!retried)return $hubRequest(path,body,method,true);
    }
    throw error;
  } finally {clearTimeout(timeout);}
}
async function $hubRefresh(force=false) {
  if ($hubStatusPending) return $hubStatusPending;
  if (!force && Date.now()-$hubStatusAt<800) return $hubState;
  $hubStatusPending=$hubRequest('/status').then(value=>{
    const old=$hubState.catalog;
    $hubStatusAt=Date.now();$hubPublish({...value,available:true,loaded:true,error:''});
    const changed=old!==$hubState.catalog;
    if(changed&&$hubNativeLibrary)window.dispatchEvent(new CustomEvent('opencore-model-library-changed',{detail:$hubAugment($hubNativeLibrary)}));
    for(const entry of value.catalog||[]){
      if((entry.status==='installed'||entry.runtimeReady)&&(entry.category||entry.libraryCategory||'text')==='text'&&entry.providerId)
        void $hubSyncProvider(entry).catch(()=>{});
    }
    return $hubState;
  }).catch(error=>{$hubPublish({error:String(error),loaded:true});throw error;}).finally(()=>{$hubStatusPending=null;});
  return $hubStatusPending;
}
function $useHub() {
  return p.useSyncExternalStore(listener=>{
    $hubListeners.add(listener);
    if(!$hubTimer)$hubTimer=setInterval(()=>void $hubRefresh().catch(()=>{}),1200);
    void $hubRefresh().catch(()=>{});
    return ()=>{$hubListeners.delete(listener);if(!$hubListeners.size&&$hubTimer){clearInterval($hubTimer);$hubTimer=null;}};
  },()=>$hubState,()=>$hubState);
}
function $hubProgress() {
  const job=$hubState.progress;if(!job)return null;
  const preparing=job.kind==='prepare'||/^(installing-runtime|installing-dependencies|checking-hardware|loading-model|verifying-files|verifying-inference|verifying-speech|preparing-quantization|preparing-echo|verifying-echo)$/.test(job.stage);
  const phase=job.status==='cancelling'?'cancelling':job.status==='cancelled'?'cancelled':job.status==='running'||job.status==='pausing'?preparing?'preparing':/verif/.test(job.stage)?'verifying':'downloading':
    job.status==='paused'?'paused':job.status==='failed'?'failed':job.status==='ready'||job.status==='installed'?'ready':null;
  return phase?{modelId:job.id,operationId:job.jobId,phase,downloadedBytes:job.bytesDone||0,totalBytes:preparing?0:job.bytesTotal||0,
    currentFile:job.detail||job.currentFile||String(job.stage||'').replaceAll('-',' '),error:job.status==='failed'?job.error:null}:null;
}
function $hubModel(entry) {
  return {id:entry.id,label:entry.familyLabel||entry.repository.split('/').at(-1),description:entry.repository,precision:entry.quantization,
    variantOf:'hub-family-'+(entry.familyId||entry.repository.toLowerCase()).replace(/[^a-z0-9]+/g,'-'),memoryMode:entry.category==='text'&&entry.runtime?.adapter?entry.operatingMode||'echo':'native',backend:'hub',hubModel:true,hubEntry:entry,
    selectable:(entry.category||entry.libraryCategory||'text')==='text'&&!!entry.runtimeReady&&!!entry.profileId,installed:entry.status==='installed',runtimeReady:!!entry.runtimeReady,installable:entry.installable,
    category:entry.libraryCategory||entry.category||'text',contextTokens:$hubContext(entry),totalBytes:entry.bytes,downloadBytes:entry.status==='installed'?0:entry.bytes,
    weightBytes:entry.files.filter(f=>f.role==='model').reduce((n,f)=>n+f.bytes,0),experimental:false,sourceUrl:entry.sourceUrl,
    note:entry.origin==='autoloop'?'Locally generated AutoLoop checkpoint. Confirmed improvement applies to its recorded benchmark only. The original model remains unchanged.':'Hugging Face checkpoint. Download, runtime preparation and actual generation are verified separately.',license:entry.license||'Publisher terms'};
}
function $hubPrecision(value){return String(value||'').toUpperCase().replace(/^FP16$/,'F16').replace(/^FP32$/,'F32').replace(/[\s_-]+/g,'');}
function $hubNativeFamilies(models,catalog=$hubState.catalog){
  const families=new Map(),byId=new Map(models.map(model=>[model.id,model]));
  for(const entry of catalog)for(const id of entry.nativeModelIds||[])families.set(id,entry.familyId||entry.repository.toLowerCase());
  for(const model of models){
    let current=model;const seen=new Set();
    while(current&&!seen.has(current.id)){
      seen.add(current.id);
      if(families.has(current.id)){families.set(model.id,families.get(current.id));break;}
      current=byId.get(current.variantOf);
    }
  }
  return families;
}
function $hubInstallEntry(id){
  const exact=$hubState.catalog.find(entry=>entry.id===id);if(exact)return exact;
  const models=$hubNativeLibrary?.models||[],family=$hubNativeFamilies(models).get(id);
  const candidates=$hubState.catalog.filter(entry=>family?(entry.familyId||entry.repository.toLowerCase())===family:entry.nativeModelIds?.includes(id));
  if(!candidates.length)return null;
  const native=models.find(model=>model.id===id);
  if(native?.installed)return null;
  const matches=native?candidates.filter(entry=>$hubPrecision(entry.quantization)===$hubPrecision(native.precision)&&entry.installable):[];
  if(native&&!matches.length)return null;
  if(matches.length!==1)throw Error('Refresh Models and choose an exact published quantization before installing this package.');
  return matches[0];
}
function $hubAugment(library) {
  if(!library?.models)return library;
  library=globalThis.__opencoreModelModes?.augment(library)||library;
  const families=new Map(),nativeFamilies=$hubNativeFamilies(library.models);
  for(const entry of $hubState.catalog){const family=entry.familyId||entry.repository.toLowerCase();if(!families.has(family))families.set(family,[]);families.get(family).push(entry);}
  const imported=new Set($hubState.catalog.map(entry=>entry.repository.toLowerCase())),parents=new Set(library.models.map(model=>model.variantOf).filter(Boolean));
  const models=library.models.filter(model=>{if(nativeFamilies.has(model.id))return false;
    if(model.backend==='external'&&!model.installed&&!parents.has(model.id)){try{const url=new URL(model.sourceUrl||model.setupUrl);if(['huggingface.co','hf.co'].includes(url.hostname)&&imported.has(url.pathname.split('/').filter(Boolean).slice(0,2).join('/').toLowerCase()))return false;}catch{}}
    return true;}).map(model=>{const adapter=$hubBuiltInAdapter(model);return adapter?{...model,hubModel:true,hubEntry:adapter}:model;});
  const precision=$hubPrecision;
  for(const [family,entries] of families){
    const managedNativeIds=new Set(entries.filter(entry=>entry.nativeWeightProfile).flatMap(entry=>entry.nativeModelIds||[]));
    const packaged=library.models.filter(model=>nativeFamilies.get(model.id)===family&&!managedNativeIds.has(model.id)&&(model.installed||model.id===globalThis.__opencoreHubSelectedProfile||model.totalBytes>0||model.weightBytes>0));
    // Preserve installed native profiles. Uninstalled catalog rows must not
    // replace the managed package with a legacy install/verification path.
    const nativeQuants=new Set(packaged.filter(model=>model.installed).map(model=>precision(model.precision)));
    const variants=entries.filter(entry=>!nativeQuants.has(precision(entry.quantization))).map($hubModel);
    const hubQuants=new Set(variants.map(model=>precision(model.precision)));
    for(const native of packaged.filter(model=>model.installed||!hubQuants.has(precision(model.precision)))){
      const first=entries[0],selectedMode=globalThis.__opencoreModelModes?.mode(first)||native.memoryMode||'native',entry={id:native.id,nativeProfile:true,familyId:family,familyLabel:first.familyLabel,repository:first.originalRepository||first.repository,
        name:native.label,quantization:native.precision,bytes:native.totalBytes||native.weightBytes||0,status:native.installed?'installed':'not-installed',
        installable:native.installable!==false&&native.runtimeReady!==false,runtimeReady:!!native.installed&&native.selectable!==false&&native.runtimeReady!==false&&(!native.preparedRuntime||native.preparedReady!==false),profileId:native.modeProfiles?.[selectedMode]||native.operatingProfileId||native.id,
        runtime:{adapter:native.runtimeReady===false?null:'native',reason:native.note||'Existing installed OpenCore profile'},category:native.category||'text'};
      variants.push({...native,operatingProfileId:entry.profileId,memoryMode:selectedMode,hubModel:true,hubEntry:entry});
    }
    if(!variants.length)continue;
    for(const [index,model] of variants.entries()){if(index)model.variantOf=variants[0].id;else delete model.variantOf;models.push(model);}
  }
  return {...library,models};
}
async function $hubRegister(entry) {
  const descriptor=await $hubConnect();
  const input={...(entry.providerId?{id:entry.providerId}:{}),name:$hubTitle(entry),baseUrl:descriptor.url+'/v1',model:entry.id,
    contextTokens:$hubContext(entry),apiKey:descriptor.secret};
  let provider=await window.__TAURI_INTERNALS__.invoke('api_provider_save',{input});
  provider=await window.__TAURI_INTERNALS__.invoke('api_provider_model',{id:provider.id,model:entry.id,enabled:true,manual:true});
  const profile=provider.models?.find(m=>m.id===entry.id);
  if(!profile?.profileId)throw new Error('The local model ran, but its chat profile could not be registered.');
  await $hubRequest('/catalog/profile',{id:entry.id,providerId:provider.id,profileId:profile.profileId});
  window.dispatchEvent(new CustomEvent(sc,{detail:{action:'saved',provider}}));
  await $hubRefresh(true);return profile.profileId;
}

async function $hubSyncProvider(entry){
  const descriptor=await $hubConnect();
  const key=JSON.stringify([descriptor.url,entry.id,entry.providerId,entry.operatingMode,$hubContext(entry)]);
  let pending=$hubProviderSync.get(key);
  if(!pending){
    pending=$hubRegister(entry).catch(error=>{if($hubProviderSync.get(key)===pending)$hubProviderSync.delete(key);throw error;});
    $hubProviderSync.set(key,pending);
  }
  return pending;
}

const $legacyDory=/^dory-4b(?:-[a-z0-9_]+)?(?:-mode-native)?$/i;
let $hubDoryMigration=null;
async function $hubResolveDory(profile){
  if(!$legacyDory.test(profile||'')||globalThis.__OPENCORE_PHONE__===true)return profile;
  if($hubDoryMigration?.profile===profile)return $hubDoryMigration.promise;
  const promise=(async()=>{
    await $hubRefresh();
    const entry=$hubState.catalog.find(value=>value.familyId==='publisher-dory-4b'&&value.nativeModelIds?.includes(profile)&&value.status==='installed');
    if(!entry)throw Error('Open Models and prepare the exact Dory quantization with its CUDA runtime.');
    const mode=profile.endsWith('-mode-native')?'native':'echo';
    const prepared=(entry.operatingMode||'echo')===mode?entry:await $hubRequest('/runtime/mode',{id:entry.id,operatingMode:mode});
    return prepared.profileId||$hubRegister(prepared);
  })();
  $hubDoryMigration={profile,promise};
  try{return await promise;}finally{if($hubDoryMigration?.promise===promise)$hubDoryMigration=null;}
}

async function $hubLoad(entry){
  const job=await $hubRequest('/prepare',{id:entry.id});
  if(!job?.jobId)throw Error('OpenCore could not start loading this model.');
  const deadline=Date.now()+20*60*1000;
  while(Date.now()<deadline){
    const state=await $hubRefresh(true);
    if(state.progress?.jobId!==job.jobId)throw Error('The model load was replaced by another operation.');
    if(state.progress.status==='ready')return;
    if(!['running','pausing'].includes(state.progress.status))throw Error(state.progress.error||'Model loading stopped.');
    await new Promise(resolve=>setTimeout(resolve,850));
  }
  throw Error('Model loading is still running. Follow its progress in Models.');
}

globalThis.__opencoreChangeModelRuntime=async (profile,action)=>{
  const native=(command,args)=>window.__TAURI_INTERNALS__.invoke(command,args);
  if(globalThis.__OPENCORE_PHONE__===true)return action==='unload'?native('stop_runtime',{}):
    native('start_profile',{request:{profile,attachUrl:null}});
  const snapshot=await native('get_snapshot',{});
  const resolved=action==='load'?await $hubResolveDory(profile):profile;
  const entry=$hubState.catalog.find(value=>value.profileId===resolved);
  if(snapshot?.activeConversationIds?.length&&!(entry&&action==='unload'))throw Error('Finish or stop the current response first.');
  if(entry){
    if(action==='unload')await $hubRequest('/runtime/unload',{id:entry.id});
    else {
      if(snapshot?.runtime?.status==='running'&&!snapshot.runtime.profile.startsWith('api:'))await native('stop_runtime',{});
      await $hubLoad(entry);
    }
  }else if(action==='load')await Ue('start_profile',{request:{profile:resolved,attachUrl:null}});
  else {
    if(snapshot?.runtime?.profile!==profile)throw Error('The loaded model changed. Reopen the model picker.');
    await native('stop_runtime',{});
  }
  if(resolved!==profile)await native('select_profile',{profile:resolved});
  globalThis.__opencoreRuntimeSample={profile:resolved,runtime:{status:action==='load'?'running':'stopped',profile:resolved}};
  window.dispatchEvent(new Event('opencore-model-runtime'));
  if(resolved!==profile)window.dispatchEvent(new CustomEvent('opencore-profile-resolved',{detail:resolved}));
};

async function $hubInvoke(command,args,run) {
  if(command.startsWith('speech_')){const speech=await $phononSpeech.invoke(command,args,run);if(speech.handled)return speech.value;}
  if(command==='download_queue_action') {
    if(globalThis.__OPENCORE_PHONE__===true)return run();
    return $hubRequest('/download-queue/action',args);
  }
  const original=command==='select_profile'?args.profile:command==='start_profile'?args.request?.profile:
    command==='send_chat_message'?globalThis.__opencoreHubSelectedProfile||localStorage.getItem('opencore.model-profile'):null;
  const resolved=await $hubResolveDory(original);
  if(resolved!==original){
    if(command==='select_profile')args.profile=resolved;
    else if(command==='start_profile')args.request.profile=resolved;
    else {
      const native=(name,value)=>window.__TAURI_INTERNALS__.invoke(name,value);
      const snapshot=await native('get_snapshot',{});
      if(snapshot.activeConversationIds?.length)throw Error('Finish or stop the current Dory response before switching it to CUDA.');
      if(snapshot.runtime?.profile===original&&snapshot.runtime.status==='running')await native('stop_runtime',{});
      await native('select_profile',{profile:resolved});
      globalThis.__opencoreHubSelectedProfile=resolved;
      window.dispatchEvent(new CustomEvent('opencore-profile-resolved',{detail:resolved}));
    }
  }
  await globalThis.__opencoreModelModes?.before(command,args);
  const historyPath=command==='list_saved_conversations'?'/conversations/list':command==='delete_empty_projects'?'/projects/delete-empty':null;
  if(historyPath)return $hubRequest(historyPath,args);
  if(command==='get_snapshot'){
    const snapshot=globalThis.__opencoreImageConversationInvoke?await globalThis.__opencoreImageConversationInvoke(command,args,run):await run();
    if(typeof $connectorProfiles!=='undefined'&&!$connectorProfiles.loaded&&!$connectorProfilesPending)$connectorProfilesPending=$hubRequest('/connectors/status').then($publishConnectorProfiles).catch(()=>{}).finally(()=>{$connectorProfilesPending=null;});
    if(snapshot?.connectors&&typeof $connectorView==='function')return {...snapshot,connectors:snapshot.connectors.map(row=>$connectorView(row,$connectorProfiles))};
    return snapshot;
  }
  if(command==='start_history_sync')$publishConnectorProfiles(await $hubRequest('/connectors/history-enable',{id:args.id}));
  if(command==='send_chat_message'&&args.request?.generationSettings){
    const {generationSettings,...request}=args.request;args.request=request;
    await $hubRequest('/generation/settings',{conversationId:request.conversationId,modelId:generationSettings.modelId,parameters:generationSettings.parameters});
  }
  if(['model_removal_plan','uninstall_model'].includes(command)&&$hubState.catalog.some(entry=>entry.id===args.id&&!entry.nativeProfile)){
    const value=await $hubRequest(command==='model_removal_plan'?'/removal-plan':'/uninstall',args);
    if(command==='uninstall_model')await $hubRefresh(true);
    return value;
  }
  if(command==='uninstall_model'&&globalThis.__OPENCORE_PHONE__!==true){
    const value=await run();
    void $hubRequest('/runtimes/prune',{modelId:args.id}).then(()=>window.dispatchEvent(new CustomEvent('opencore-runtimes-changed'))).catch(()=>{});
    return value;
  }
  if(globalThis.__opencoreImageConversationInvoke&&['get_snapshot','list_conversations','get_conversation','list_studio_jobs','rename_conversation','set_conversation_pinned','move_conversation_to_project','delete_conversation'].includes(command))return globalThis.__opencoreImageConversationInvoke(command,args,run);
  if(command==='list_model_library'){
    const library=await run();$hubNativeLibrary=library;await $hubRefresh().catch(()=>{});return $hubAugment(library);
  }
  if(command==='model_install_progress'){
    const native=await run();if($hubDescriptor)await $hubRefresh().catch(()=>{});
    const hub=$hubProgress();return native&&['preparing','downloading','verifying','uninstalling'].includes(native.phase)?native:hub||native;
  }
  if(command==='install_model'||command==='runtime_setup_start'){
    if(!$hubState.loaded)await $hubRefresh().catch(()=>{});
    const selected=command==='runtime_setup_start'?args.targetId:args.id;
    if(!$hubNativeLibrary?.models?.some(model=>model.id===selected)&&$hubState.catalog.some(entry=>entry.nativeModelIds?.includes(selected))){
      const library=await window.__TAURI_INTERNALS__.invoke('list_model_library',{});
      if(!Array.isArray(library?.models))throw Error('Cannot resolve the selected native quantization. Refresh Models and retry.');
      $hubNativeLibrary=library;
    }
    const entry=$hubInstallEntry(selected);
    if(entry){
      const value=await $hubRequest(command==='runtime_setup_start'&&args.options?.installWeights===false?'/prepare':'/install',{id:entry.id});
      await $hubRefresh(true);return value;
    }
  }
  if(command==='hub_prepare_model'){
    const value=await $hubRequest('/prepare',{id:args.id});await $hubRefresh(true);return value;
  }
  if(command==='cancel_model_install'&&['running','pausing'].includes($hubState.progress?.status)){
    const value=await $hubRequest('/pause',{jobId:$hubState.progress.jobId});await $hubRefresh(true);return value;
  }
  if(command==='cancel_model_installation'){
    if(globalThis.__OPENCORE_PHONE__===true)return run();
    await $hubRefresh(true);
    const job=$hubState.progress;
    if(job?.id===args.modelId&&['running','pausing','cancelling','paused'].includes(job.status)){
      if(args.operationId&&args.operationId!==job.jobId)throw Error('The current installation changed before cancellation.');
      const value=await $hubRequest('/cancel',{jobId:job.jobId});await $hubRefresh(true);return value;
    }
    const native=(command,args)=>window.__TAURI_INTERNALS__.invoke(command,args);
    const status=await native(args.jobId?'runtime_setup_status':'model_install_progress',{});
    const current=args.jobId?status?.jobs?.find(value=>value.id===args.jobId):status;
    if(!current||(args.jobId?current.targetId:current.modelId)!==args.modelId)throw Error('The native installation changed before cancellation.');
    const stopping=args.jobId?'runtime_setup_cancel':'cancel_model_install';
    await native(stopping,args.jobId?{jobId:args.jobId}:{});
    const deadline=Date.now()+35000;
    for(;;){
      const next=await native(args.jobId?'runtime_setup_status':'model_install_progress',{});
      const own=args.jobId?next?.jobs?.find(value=>value.id===args.jobId):next;
      if(own&&(args.jobId?own.targetId:own.modelId)!==args.modelId)throw Error('Another native installation replaced the cancelled job. Its files were kept.');
      if(own&&!['queued','running','cancelling','preparing','downloading','verifying'].includes(args.jobId?own.status:own.phase))break;
      if(Date.now()>=deadline)throw Error('The installation is still stopping. Its partial files were kept; retry Cancel when it has stopped.');
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    return $hubRequest('/native/cancel',{id:args.modelId});
  }
  if(command==='stop_runtime'&&$hubDescriptor){await $hubRequest('/stop',{});return run();}
  if(command==='send_chat_message'&&($hubDescriptor||String(original||'').startsWith('api:'))){
    if(!$hubState.loaded)await $hubRefresh().catch(()=>{});
    const request=args.request||{},selected=globalThis.__opencoreHubSelectedProfile||resolved;
    let entry=$hubState.catalog.find(e=>e.profileId===selected);
    if(entry){
      await $hubRefresh(true);
      entry=$hubState.catalog.find(value=>value.id===entry.id);
      if(!entry||entry.status!=='installed')throw Error('The selected local model is no longer installed.');
      const currentProfile=await $hubSyncProvider(entry);
      if(currentProfile!==selected){
        await nativeSelectHubProfile(currentProfile);
      }
      const requestId=request.submissionId||crypto.randomUUID();await $hubRequest('/context',{modelId:entry.id,conversationId:request.conversationId,requestId});
      try{return await run();}finally{await $hubRequest('/context/release',{requestId}).catch(()=>{});}}
  }
  if(command==='select_profile'||command==='start_profile'){
    const selected=args.profile||args.request?.profile;
    if($hubDescriptor&&!$hubState.catalog.some(e=>e.profileId===selected))await $hubRequest('/stop',{});
    if(command==='start_profile'){
      const entry=$hubState.catalog.find(value=>value.profileId===selected);
      if(entry)await $hubLoad(entry);
    }
    const result=await run();
    globalThis.__opencoreHubSelectedProfile=selected;
    if(resolved!==original)window.dispatchEvent(new CustomEvent('opencore-profile-resolved',{detail:resolved}));
    return result;
  }
  return run();
}
async function nativeSelectHubProfile(profile){
  await window.__TAURI_INTERNALS__.invoke('select_profile',{profile});
  globalThis.__opencoreHubSelectedProfile=profile;
  window.dispatchEvent(new CustomEvent('opencore-profile-resolved',{detail:profile}));
}
const $hubSearchCache=new Map();
function $HubBrowser({onChanged,onNotice}) {
  const state=$useHub(),[repository,setRepository]=p.useState(''),[plan,setPlan]=p.useState(null),[selected,setSelected]=p.useState([]),[busy,setBusy]=p.useState(false),[error,setError]=p.useState(''),checking=p.useRef(false);
  const [filters,setFilters]=p.useState({match:'prefix',task:'',library:'',author:'',license:'',sort:'downloads',private:false}),[results,setResults]=p.useState(null),[searching,setSearching]=p.useState(false),[browse,setBrowse]=p.useState(false),[page,setPage]=p.useState(0),searchId=p.useRef(0),pages=p.useRef([]),resultList=p.useRef(null);
  const tabs=[['downloads','Popular'],['trendingScore','Trending'],['lastModified','Recently updated'],['likes','Most liked'],['createdAt','Newly added'],['name','A–Z']];
  const h=p.createElement;
  async function search(cursor=null,target=0){
    const id=++searchId.current,options={query:repository,...filters,limit:100,...(cursor?{cursor}:{})},key=JSON.stringify([state.instanceId,options]),cached=!filters.private&&$hubSearchCache.get(key);
    function show(value){if(target===0)pages.current=[value];else pages.current[target]=value;setPage(target);setResults(value);if(resultList.current)resultList.current.scrollTop=0;}
    setError('');if(cached&&Date.now()-cached.at<300000){show(cached.value);setSearching(false);return;}
    setSearching(true);
    try{const value=await $hubRequest('/search',options);if(id!==searchId.current)return;
      if(!filters.private){$hubSearchCache.set(key,{at:Date.now(),value});if($hubSearchCache.size>32)$hubSearchCache.delete($hubSearchCache.keys().next().value);}
      show(value);
    }catch(e){if(id===searchId.current){if(cursor&&String(e).toLowerCase().includes('search page expired')){const first={query:repository,...filters,limit:100};$hubSearchCache.delete(JSON.stringify([state.instanceId,first]));pages.current=[];setPage(0);setResults(null);await search();return;}if(target===0)setResults(null);setError(String(e));}}finally{if(id===searchId.current)setSearching(false);}
  }
  p.useEffect(()=>{++searchId.current;setSearching(false);setResults(null);setPage(0);pages.current=[];if((!repository.trim()&&!browse)||repository.includes('/'))return;
    const timer=setTimeout(()=>void search(),350);return()=>{clearTimeout(timer);++searchId.current;};},[repository,JSON.stringify(filters),browse]);
  p.useEffect(()=>{if(state.loaded&&!state.tokenConfigured&&filters.private)setFilters(old=>({...old,private:false}));},[state.loaded,state.tokenConfigured,filters.private]);
  function filter(key,value){setFilters(old=>({...old,[key]:value}));}
  function selectTab(value){if(repository.includes('/'))setRepository('');setBrowse(true);setPlan(null);filter('sort',value);}
  function picker(key,label,values){return h('label',null,label,h('select',{'aria-label':label,value:filters[key],onChange:e=>filter(key,e.target.value)},...values.map(([value,text])=>h('option',{key:value,value},text))));}
  async function inspectRepository(value){if(checking.current)return;checking.current=true;setBusy(true);setError('');setPlan(null);setRepository(value);
    try{const plan=await $hubRequest('/plan',{repository:value});setPlan(plan);const seen=new Set();setSelected(plan.variants.filter(v=>{if(!v.installable||seen.has(v.quantization))return false;seen.add(v.quantization);return true;}).map(v=>v.id));}
    catch(e){setError(String(e));}finally{checking.current=false;setBusy(false);}}
  p.useEffect(()=>{const onBase=event=>{const repo=event.detail?.repository;if(typeof repo==='string'&&/^[^/]+\/[^/]+$/.test(repo)){setBrowse(false);void inspectRepository(repo);document.querySelector('.hub-browser[aria-label="Add from Hugging Face"]')?.scrollIntoView({behavior:'smooth',block:'start'});}};window.addEventListener('opencore-hub-find-base',onBase);return()=>window.removeEventListener('opencore-hub-find-base',onBase);},[]);
  async function inspect(event){event.preventDefault();if(repository.includes('/'))await inspectRepository(repository);else await search();}
  function previousPage(){if(page>0){setPage(page-1);setResults(pages.current[page-1]);if(resultList.current)resultList.current.scrollTop=0;}}
  function nextPage(){if(pages.current[page+1]){setPage(page+1);setResults(pages.current[page+1]);if(resultList.current)resultList.current.scrollTop=0;}else if(results?.nextCursor)void search(results.nextCursor,page+1);}
  async function add(){setBusy(true);setError('');try{const value=await $hubRequest('/catalog/add',{planId:plan.planId,variantIds:selected});await $hubRefresh(true);await onChanged?.();onNotice?.(`Added ${value.added.length} published variants. Choose a quantization to install.`);setPlan(null);}
    catch(e){setError(String(e));}finally{setBusy(false);}}
  return h('section',{className:'hub-browser','aria-label':'Add from Hugging Face'},
    h('h3',null,'Add from Hugging Face'),h('p',null,'Search by name or words, or paste a repository link. Choose a result to see its published packages.'),
    h('form',{onSubmit:inspect,className:'hub-repository-form'},h('input',{'aria-label':'Hugging Face repository',placeholder:'Search models or enter owner/model',value:repository,onChange:e=>{setRepository(e.target.value);setPlan(null);}}),
      h('button',{type:'submit',disabled:busy||searching||!repository.trim()},busy?'Checking…':searching?'Searching…':repository.includes('/')?'Check repository':'Search models')),
    h('div',{role:'tablist','aria-label':'Browse Hugging Face models',className:'hub-discovery-tabs'},...tabs.map(([value,label],index)=>h('button',{
      key:value,type:'button',role:'tab','aria-selected':filters.sort===value,tabIndex:filters.sort===value?0:-1,
      onClick:()=>selectTab(value),onKeyDown:e=>{
        if(!['ArrowRight','ArrowLeft','Home','End'].includes(e.key))return;e.preventDefault();
        const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(index+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
        selectTab(tabs[next][0]);e.currentTarget.parentElement.querySelectorAll('[role="tab"]')[next]?.focus();
      }},label))),
    h('div',{className:'hub-search-filters'},
      picker('match','Match',[['prefix','Starts with'],['words','All words'],['contains','Contains']]),
      picker('task','Task',[['','All tasks'],['text-generation','Text / coding'],['image-text-to-text','Vision / text'],['text-to-image','Image generation'],['image-to-image','Image editing'],['automatic-speech-recognition','Speech recognition'],['text-to-speech','Speech generation'],['text-to-video','Video generation'],['feature-extraction','Embeddings']]),
      picker('library','Format / library',[['','All libraries'],['gguf','GGUF'],['transformers','Transformers'],['diffusers','Diffusers'],['mlx','MLX'],['peft','LoRA / PEFT']]),
      picker('sort','Sort',[['downloads','Downloads'],['likes','Likes'],['lastModified','Recently updated'],['createdAt','Newest'],['trendingScore','Trending'],['name','Name']]),
      h('label',null,'Publisher',h('input',{'aria-label':'Publisher',placeholder:'Any publisher',value:filters.author,onChange:e=>filter('author',e.target.value)})),
      h('label',null,'License',h('input',{'aria-label':'License',placeholder:'e.g. apache-2.0',value:filters.license,onChange:e=>filter('license',e.target.value)}))),
    h('label',{className:'hub-private-search'},h('input',{type:'checkbox',checked:filters.private,disabled:!state.tokenConfigured&&!filters.private,onChange:e=>filter('private',e.target.checked)}),'Include models accessible with my token'),
    h('details',null,h('summary',null,state.tokenConfigured?'Hugging Face access · token saved':'Private / gated models · add access token'),h($HubSettings,{inline:true})),
    searching?h('p',{role:'status'},'Searching Hugging Face…'):null,
    results?h('section',{'aria-label':'Hugging Face search results'},
      h('div',{className:'hub-pagination','aria-label':'Search result pages'},h('button',{type:'button',disabled:searching||page===0,onClick:previousPage},'Previous page'),
        h('span',{role:'status'},`Page ${page+1} · ${results.models.length} models`),
        h('button',{type:'button',disabled:searching||!(pages.current[page+1]||results.nextCursor),onClick:nextPage},'Next page')),
      !results.models.length?h('p',{role:'status'},results.nextCursor?'No matches on this page. More results are available.':'No matching models. Try All words or another publisher.'):null,
      h('div',{className:'hub-search-results',ref:resultList},...results.models.map(model=>h('button',{key:model.repository,type:'button',disabled:busy,onClick:()=>void inspectRepository(model.repository)},
        h('strong',null,model.repository),h('span',null,[model.task,model.library,`${model.downloads.toLocaleString()} downloads`,model.private?'Private':model.gated?'Gated':'Public'].filter(Boolean).join(' · ')))))):null,
    error?h('p',{role:'alert'},error):null,
    plan?h('div',{className:'hub-plan'},h('strong',null,plan.repository),h('p',null,`${plan.variants.length} published model variants · Revision ${plan.revision.slice(0,8)}`),
      h('p',null,'Select quantizations to add. Weights download only when you press Install on a card.'),
      h('p',{role:'status'},`${plan.quantizationCount??new Set(plan.variants.map(v=>v.quantization)).size} distinct quantizations in this repository`),
      h('div',{className:'hub-variant-list'},...plan.variants.map(v=>h('label',{key:v.id},h('input',{type:'checkbox',checked:selected.includes(v.id),disabled:busy||!v.installable,onChange:e=>setSelected(s=>e.target.checked?[...s,v.id]:s.filter(id=>id!==v.id))}),
        h('span',null,v.quantization,' · ',(v.bytes/1e9).toFixed(3),' GB · ',v.repository,v.reason?' · '+v.reason:'')))),
      h('button',{disabled:busy||!selected.length,onClick:add},busy?'Adding…':`Add ${selected.length} variants`)):null,
    state.error&&!state.available?h('p',{role:'status'},state.error):null);
}
function $HubSettings({inline=false}) {
  const state=$useHub(),[token,setToken]=p.useState(''),[busy,setBusy]=p.useState(false),[message,setMessage]=p.useState('');const h=p.createElement;
  async function save(event){event.preventDefault();setBusy(true);setMessage('');try{await $hubRequest('/token',{token},'PUT');setToken('');await $hubRefresh(true);setMessage('Hugging Face token saved securely for this Windows user.');}catch(e){setMessage(String(e).replaceAll(token||'\u0000','[redacted]'));}finally{setBusy(false);}}
  async function remove(){setBusy(true);try{await $hubRequest('/token',undefined,'DELETE');await $hubRefresh(true);setMessage('Token removed. Public model downloads remain available.');}catch(e){setMessage(String(e));}finally{setBusy(false);}}
  const section=h('section',{className:'hub-browser','aria-label':inline?'Hugging Face access for model browser':'Hugging Face access'},!inline&&globalThis.__opencoreDownloadQueueUI?h(globalThis.__opencoreDownloadQueueUI.Settings):null,h('h2',null,'Hugging Face access'),h('p',null,'Public models work without a token. A read token enables private and gated repositories your account can access.'),
    h('p',{role:'status'},state.tokenConfigured?'Access token saved':'No token saved'),h('form',{onSubmit:save,className:'hub-repository-form'},h('input',{type:'password',autoComplete:'off',value:token,'aria-label':inline?'Hugging Face access token for model browser':'Hugging Face access token',placeholder:'hf_…',onChange:e=>setToken(e.target.value)}),
      h('button',{disabled:busy||!token},busy?'Saving…':'Save token')),state.tokenConfigured?h('button',{disabled:busy,onClick:remove},'Remove token'):null,message?h('p',{role:'status'},message):null);
  return inline?section:h(p.Fragment,null,section,h($HubRuntimes));
}
function $hubSize(bytes) {
  const value=Math.max(0,Number(bytes)||0),[unit,divisor,short]=value>=1e9?['gigabyte',1e9,'GB']:value>=1e6?['megabyte',1e6,'MB']:['kilobyte',1e3,'KB'];
  const amount=value/divisor,digits=amount<10&&amount>0?1:0;
  try{return new Intl.NumberFormat(undefined,{style:'unit',unit,unitDisplay:'short',maximumFractionDigits:digits}).format(amount);}
  catch{return amount.toFixed(digits)+' '+short;}
}
function $hubErrorText(error) {
  return String(error?.message||error||'The operation failed.').replace(/^Error:\s*/,'');
}
function $HubRuntimeVariants() {
  const h=p.createElement,[data,setData]=p.useState(null),[error,setError]=p.useState(''),[working,setWorking]=p.useState(''),alive=p.useRef(true),running=p.useRef(false);
  const load=p.useCallback(async()=>{
    try{const value=await $hubRequest('/runtimes/variants');if(!alive.current)return;
      const rows=Array.isArray(value?.runtimes)?value.runtimes:[],active=rows.some(row=>row.job?.status==='running');
      // A finished install changes the runtime list above; ask it to refresh.
      if(running.current&&!active)window.dispatchEvent(new Event('opencore-runtimes-changed'));
      running.current=active;setData(value);}
    catch(e){if(alive.current)setError($hubErrorText(e));}
  },[]);
  p.useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false;};},[load]);
  p.useEffect(()=>{if(!data?.runtimes?.some(row=>row.job?.status==='running'))return;const timer=setTimeout(()=>void load(),2000);return()=>clearTimeout(timer);},[data,load]);
  async function install(row,alternative){setWorking(row.id+':'+alternative.variant);setError('');
    try{await $hubRequest('/runtimes/install-variant',{runtime:row.id,variant:alternative.variant});}
    catch(e){setError($hubErrorText(e));}finally{setWorking('');await load();}}
  const rows=Array.isArray(data?.runtimes)?data.runtimes:[],hardware=data?.hardware||{};
  const pc=hardware.gpuName?`this PC (${hardware.gpuName})`:'this PC';
  return h('section',{className:'hub-runtime-variants','aria-label':'Install another variant'},h('h3',null,'Install another variant'),
    h('p',null,`OpenCore installs one build of each runtime, chosen for ${pc}: CUDA on NVIDIA GPUs, Vulkan on other GPUs and CPU when there is no GPU. Other builds are downloaded only if you choose them here, for example if the recommended one does not start.`),
    !data&&!error?h('p',{role:'status'},'Checking this PC…'):null,
    rows.length?h('ul',{className:'hub-runtime-list'},...rows.map(row=>{const busy=row.job?.status==='running';
      return h('li',{key:row.id},h('div',{className:'hub-runtime-row'},h('span',{className:'hub-runtime-name'},row.label||row.id)),
        row.note?h('span',{className:'hub-runtime-detail'},row.note):null,
        row.job?h('p',{role:row.job.status==='failed'?'alert':'status'},row.job.status==='running'?`Installing ${row.job.variant.toUpperCase()}: ${row.job.stage||'working'}…`:
          row.job.status==='failed'?`The ${row.job.variant.toUpperCase()} build could not be installed: ${row.job.error}. The previous build is still used.`:`${row.job.variant.toUpperCase()} build installed.`):null,
        h('ul',{className:'hub-variant-list'},...(row.alternatives||[]).map(alternative=>h('li',{key:alternative.variant},
          h('span',{className:'hub-runtime-name'},alternative.label,alternative.recommended?' · Recommended':'',alternative.installed?' · Installed':''),
          h('span',{className:'hub-runtime-detail'},alternative.reason),
          alternative.installed?null:h('button',{type:'button',disabled:Boolean(working||busy||!alternative.compatible),
            'aria-label':`Install the ${alternative.label} build of ${row.label||row.id}`,onClick:()=>void install(row,alternative)},
            working===row.id+':'+alternative.variant?'Starting…':`Install ${alternative.label}`)))));})):null,
    error?h('p',{role:'alert'},error):null);
}
function $HubRuntimes() {
  const h=p.createElement,[data,setData]=p.useState(null),[loadError,setLoadError]=p.useState(''),[error,setError]=p.useState(''),[message,setMessage]=p.useState(''),
    [working,setWorking]=p.useState(''),[confirming,setConfirming]=p.useState(''),alive=p.useRef(true);
  const load=p.useCallback(async()=>{
    try{const value=await $hubRequest('/runtimes');if(alive.current){setData(value&&typeof value==='object'?value:{});setLoadError('');}}
    catch(e){if(alive.current)setLoadError($hubErrorText(e));}
  },[]);
  p.useEffect(()=>{alive.current=true;void load();let timer;
    const later=()=>{clearTimeout(timer);timer=setTimeout(()=>void load(),1500);};
    window.addEventListener('opencore-model-library-invalidated',later);window.addEventListener('opencore-runtimes-changed',later);
    return()=>{alive.current=false;clearTimeout(timer);window.removeEventListener('opencore-model-library-invalidated',later);window.removeEventListener('opencore-runtimes-changed',later);};},[load]);
  // Removed folders are deleted in the background; refresh until that space is free.
  p.useEffect(()=>{if(!(data?.pendingBytes>0))return;const timer=setTimeout(()=>void load(),4000);return()=>clearTimeout(timer);},[data,load]);
  const runtimes=Array.isArray(data?.runtimes)?data.runtimes:[],labels=new Map(runtimes.map(row=>[row.id,row.label||row.id]));
  const native=new Map(($hubNativeLibrary?.models||[]).map(model=>[model.id,model.name||model.label||model.displayName]));
  const modelName=id=>data?.modelNames?.[id]||native.get(id)||id;
  const names=(ids,lookup)=>{const values=[...new Set((ids||[]).map(lookup))];return values.length>3?`${values.slice(0,3).join(', ')} and ${values.length-3} more`:values.join(', ');};
  const describe=row=>row.status==='in-use'?`Used by ${names(row.installedUsers,modelName)}`:
    row.status==='shared'?`Shares its packages with ${names(row.sharedWith,id=>labels.get(id)||id)}`:
    row.status==='feature'?'Used by an OpenCore feature':row.status==='unused'?'No installed model uses it':'Not linked to an installed model';
  const consequence=row=>row.status==='in-use'?`${names(row.installedUsers,modelName)} will download and set it up again the next time you use ${row.installedUsers.length>1?'them':'it'}.`:
    row.status==='shared'?`${names(row.sharedWith,id=>labels.get(id)||id)} will be set up again the next time ${row.sharedWith.length>1?'they are':'it is'} used.`:
    row.status==='feature'?'The feature that uses it sets it up again the next time you turn it on.':
    'It is set up again automatically if a model needs it later.';
  async function remove(row){setWorking(row.id);setMessage('');setError('');
    try{const result=await $hubRequest('/runtimes/remove',{id:row.id});setConfirming('');
      setMessage(`Removed ${result.label||row.label}${result.bytes?` and freed ${$hubSize(result.bytes)}`:''}.`);}
    catch(e){setError($hubErrorText(e));}finally{setWorking('');await load();}}
  async function prune(){setWorking('unused');setMessage('');setError('');
    try{const result=await $hubRequest('/runtimes/prune',{});const removed=Array.isArray(result.removed)?result.removed:[],kept=Array.isArray(result.kept)?result.kept:[];
      if(result.skipped)setMessage(`Nothing was removed: ${result.skipped}.`);
      else setMessage([removed.length?`Removed ${removed.length} unused ${removed.length===1?'runtime':'runtimes'} and freed ${$hubSize(result.freedBytes)}.`:'No unused runtimes were removed.',
        kept.some(item=>item.reason==='recently-changed')?'Runtimes set up in the last few minutes are kept; try again shortly.':'',
        kept.some(item=>item.reason==='in-use')?'Some runtimes are open in another process. Stop the model that uses them, then try again.':''].filter(Boolean).join(' '));}
    catch(e){setError($hubErrorText(e));}finally{setWorking('');await load();}}
  const disabled=Boolean(working||data?.busy);
  return h('section',{className:'hub-browser hub-runtimes','aria-label':'Model runtimes'},h('h2',null,'Model runtimes'),
    h('p',null,'A runtime is the set of libraries a model needs to run. OpenCore downloads one only when you install or first use a model that needs it, shares large libraries between runtimes where it can, and removes a runtime when you uninstall the last model that uses it. Anything you delete here is set up again when a model needs it.'),
    data?h('p',{role:'status'},runtimes.length?`${runtimes.length} ${runtimes.length===1?'runtime uses':'runtimes use'} ${$hubSize(data.totalBytes)}${data.unusedBytes>0?`, ${$hubSize(data.unusedBytes)} of it unused`:''}.`:'No model runtimes are installed.',
      data.pendingBytes>0?` Freeing ${$hubSize(data.pendingBytes)} in the background…`:''):h('p',{role:'status'},loadError?'':'Checking runtimes…'),
    data?.busy?h('p',{role:'status'},`${data.busy}, then you can remove runtimes.`):null,
    data?.unusedBytes>0?h('button',{type:'button',disabled,onClick:prune},working==='unused'?'Removing…':`Remove unused runtimes (${$hubSize(data.unusedBytes)})`):null,
    runtimes.length?h('ul',{className:'hub-runtime-list'},...runtimes.map(row=>h('li',{key:row.id},
      h('div',{className:'hub-runtime-row'},h('span',{className:'hub-runtime-name'},row.label||row.id),h('span',{className:'hub-runtime-size'},typeof row.bytes==='number'?$hubSize(row.bytes):'')),
      h('span',{className:'hub-runtime-detail'},describe(row),row.missingShared?' · Needs repair: it is set up again on next use':''),
      confirming===row.id?h('div',{className:'hub-runtime-confirm',role:'group','aria-label':`Confirm deleting ${row.label||row.id}`},
        h('p',null,`Delete ${row.label||row.id}${typeof row.bytes==='number'?` (${$hubSize(row.bytes)})`:''}? ${consequence(row)}`),
        h('button',{type:'button',disabled,onClick:()=>void remove(row)},working===row.id?'Deleting…':'Delete runtime'),
        h('button',{type:'button',disabled:working===row.id,onClick:()=>setConfirming('')},'Cancel')):
      h('button',{type:'button',disabled,'aria-label':`Delete ${row.label||row.id}`,onClick:()=>{setConfirming(row.id);setMessage('');}},'Delete')))):null,
    h($HubRuntimeVariants),
    message?h('p',{role:'status'},message):null,error?h('p',{role:'alert'},error):null,
    loadError?h('p',{role:'status'},`The runtime list could not be loaded: ${loadError}`):null);
}
function $HubOCR({entry}) {
  const h=p.createElement,[file,setFile]=p.useState(null),[job,setJob]=p.useState(null),[error,setError]=p.useState(''),[starting,setStarting]=p.useState(false);
  p.useEffect(()=>{let alive=true;
    async function poll(){try{const value=await $hubRequest('/specialist/ocr/status');if(alive&&value.status!=='idle')setJob(value);}catch(e){if(alive)setError(String(e));}}
    void poll();return()=>{alive=false;};},[entry.id]);
  p.useEffect(()=>{if(job?.status!=='running')return;let alive=true,timer;
    async function poll(){try{const value=await $hubRequest('/specialist/ocr/status');if(!alive)return;setJob(value);if(value.status==='running')timer=setTimeout(poll,1200);}catch(e){if(alive)setError(String(e));}}
    timer=setTimeout(poll,1200);return()=>{alive=false;clearTimeout(timer);};},[job?.id,job?.status]);
  async function recognize(){if(!file)return;setError('');setStarting(true);try{
    if(file.size>5*1024*1024)throw new Error('Choose an image up to 5 MB.');
    const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('The image could not be opened.'));reader.readAsDataURL(file);});
    const image=data.slice(data.indexOf(',')+1);setJob(await $hubRequest('/specialist/ocr',{id:entry.id,image}));
  }catch(e){setError(String(e));}finally{setStarting(false);}}
  const busy=starting||job?.status==='running';
  return h('section',{className:'hub-ocr','aria-label':'Unlimited OCR'},h('p',null,'Choose an image to extract text locally on this PC. PNG, JPEG or WebP, up to 5 MB.'),
    h('input',{type:'file',accept:'image/png,image/jpeg,image/webp','aria-label':'Image for OCR',disabled:busy,onChange:e=>{setFile(e.target.files?.[0]||null);setJob(null);setError('');}}),
    h('button',{type:'button',disabled:busy||!file,onClick:recognize},busy?'Reading image…':'Extract text'),
    job?.status==='complete'?h('label',null,'Recognized text',h('textarea',{readOnly:true,value:job.text||'',rows:6,'aria-label':'Recognized text'})):null,
    job?.status==='complete'&&!job.text?h('p',{role:'status'},'No text was recognized.'):null,
    job?.status==='failed'?h('p',{role:'alert'},job.error):null,error?h('p',{role:'alert'},error):null);
}
function $hubRepositoryOf(url) {
  try {const parsed=new URL(url||'');return ['huggingface.co','hf.co'].includes(parsed.hostname)?parsed.pathname.split('/').filter(Boolean).slice(0,2).join('/').toLowerCase():'';}catch{return '';}
}
function $HubComputer({entry}) {
  const h=p.createElement,[task,setTask]=p.useState(''),[state,setState]=p.useState(''),[image,setImage]=p.useState(''),
    [candidates,setCandidates]=p.useState('[]'),[job,setJob]=p.useState(null),[error,setError]=p.useState(''),[clock,setClock]=p.useState(Date.now());
  const visual=entry.computerRuntime!=='hobbylm-v1',policy=entry.computerRuntime==='gui-jepa-v1',active=job?.status==='running';
  p.useEffect(()=>{let alive=true,timer;const poll=async()=>{try{const result=await $hubRequest('/specialist/computer/status');
    if(!alive)return;if(result.modelId===entry.id){setJob(result);if(result.status==='running')timer=setTimeout(poll,1000);}
  }catch(e){if(alive)setError(String(e));}};void poll();return()=>{alive=false;clearTimeout(timer);};},[entry.id,job?.id,job?.status]);
  p.useEffect(()=>{if(!active)return;const timer=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(timer);},[active]);
  let candidateCount=0;try{const rows=JSON.parse(candidates);if(Array.isArray(rows))candidateCount=rows.length;}catch{}
  async function screenshot(event){const file=event.target.files?.[0];if(!file)return;setError('');
    if(file.size>5*1024*1024){setError('Choose a PNG or JPEG screenshot up to 5 MB.');return;}
    try{const reader=new FileReader();const value=await new Promise((resolve,reject)=>{reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(file);});setImage(value.split(',')[1]||'');}catch{setError('The screenshot could not be read.');}}
  async function run(){setError('');try{const body={id:entry.id,task,state,...(visual?{image}:{}),...(policy?{candidates:JSON.parse(candidates)}:{})};setJob(await $hubRequest('/specialist/computer',body));}catch(e){setError(String(e));}}
  async function stop(){try{await $hubRequest('/specialist/computer/stop',{});}catch(e){setError(String(e));}}
  const elapsed=job?.elapsedSeconds??Math.max(0,(clock/1000-(job?.startedAt||clock/1000)));
  return h('section',{className:'hub-computer','aria-label':'Computer-use prediction'},
    h('h4',null,'Predict the next action'),
    h('p',null,policy?'GUI-JEPA scores a screenshot and Android accessibility candidates. It is a one-step policy, with each suggested action shown for review.':
      visual?'Give TernaryPilot a screenshot and task. The PC runs the base model and LoRA locally and shows its proposed next action.':'HobbyLM generates its trained macOS action vocabulary on the local Windows CPU. Review the suggestion; platform-specific actions are not run automatically.'),
    h('label',null,'Task',h('textarea',{value:task,rows:3,maxLength:3000,disabled:active,placeholder:'Describe the task or target',onChange:event=>setTask(event.target.value)})),
    visual?h('label',null,'Screenshot',h('input',{type:'file',accept:'image/png,image/jpeg',disabled:active,onChange:event=>void screenshot(event)})):null,
    policy?h('label',null,'Accessibility candidates (JSON)',h('textarea',{value:candidates,rows:4,disabled:active,placeholder:'[{"text":"Save","bounds":[0.1,0.2,0.3,0.4],"clickable":true}]',onChange:event=>setCandidates(event.target.value)})):null,
    policy?h('small',null,'Use 1–80 real elements from the screenshot’s accessibility tree. Bounds are [left, top, right, bottom], normalized to 0–1.'):null,
    !policy?h('details',null,h('summary',null,'Current state or previous actions (optional)'),h('textarea',{value:state,rows:3,maxLength:3000,disabled:active,onChange:event=>setState(event.target.value)})):null,
    active?h('div',{className:'model-prediction-progress',role:'status'},h('strong',null,job.stage||'Running the local model'),h('progress',{'aria-label':'Computer-use prediction progress'}),h('span',null,'Elapsed '+elapsed.toFixed(0)+'s'),h('button',{onClick:()=>void stop()},'Stop prediction')):
      h('button',{disabled:!task.trim()||(visual&&!image)||(policy&&(candidateCount<1||candidateCount>80)),onClick:()=>void run()},'Predict action'),
    job?.status==='complete'?h('div',{className:'computer-prediction-result'},h('strong',null,'Suggested action'),h('pre',null,job.result?.text||JSON.stringify(job.result?.action,null,2)),h('small',null,'Took '+elapsed.toFixed(1)+'s'+(job.result?.outputTokens?' · '+job.result.outputTokens+' output tokens':''))):null,
    job?.status==='failed'?h('p',{role:'alert'},job.error):null,error?h('p',{role:'alert'},error):null);
}
function $hubIsAdapterCheckpoint(model) {
  if(model?.packageKind==='adapter'||model?.format==='lora')return true;
  // Only known publisher LoRA repositories, rather than loosely excluding fine-tunes by name.
  const repository=$hubRepositoryOf(model?.sourceUrl);
  return ['lightx2v/qwen-image-2.1-lightning','akhaliq/qwen-image-2.1-multiple-angles-lora',
    'akhaliq/qwen-image-2.1-next-scene-lora','gribbliest/qwen-image-2.1-qma-camera-angles',
    'ausboss/qwen-image-2.1-outfit-swap-consistency-lora'].includes(repository);
}
function $hubBuiltInAdapter(model) {
  const repo=$hubRepositoryOf(model.sourceUrl);
  if(!['lightx2v/qwen-image-2.1-lightning','akhaliq/qwen-image-2.1-multiple-angles-lora'].includes(repo))return null;
  return {id:model.id,nativeProfile:true,repository:repo,baseRepository:'Qwen/Qwen-Image-2.1',packageKind:'adapter',
    format:'lora',familyLabel:model.label,quantization:model.precision,bytes:model.totalBytes||model.downloadBytes||0,
    category:'image',installable:model.installable!==false,status:model.installed?'installed':'not-installed',
    runtime:{adapter:null,reason:'This is a LoRA add-on, not a standalone base generator. Select an installed compatible Qwen checkpoint.'}};
}
function $hubBaseModels(entry) {
  const baseRepositories=[entry?.baseRepository,...(entry?.baseRepositories||[])].filter(value=>typeof value==='string').map(value=>value.toLowerCase());
  const repository=baseRepositories[0]||'';
  if(!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(repository))return [];
  const native=$hubNativeLibrary?.models||[];
  const catalog=$hubState.catalog||[];
  const all=[...native.map(model=>({...model,native:true})),...catalog.map(model=>({...model,native:false}))];
  const byId=new Map(all.map(model=>[model.id,model]));
  // Only expand a quantization family after a publisher-declared or explicitly researched anchor matches.
  function family(model,seen=new Set()) {
    if(!model?.id||seen.has(model.id))return '';
    seen.add(model.id);
    return model.variantOf&&byId.has(model.variantOf)?family(byId.get(model.variantOf),seen):model.id;
  }
  const knownArchitecture=baseRepositories.includes('qwen/qwen-image-2.1')?'qwen21':repository==='openmoss-team/moss-image-sft'?'moss-sft':entry.repository?.startsWith('Muapi/ltx-2-2.3-')?'ltx23':'';
  function matches(model) {
    if(!model||model.category!==entry.category||$hubIsAdapterCheckpoint(model))return null;
    if(model.id===entry.id)return null;
    if(!model.native) {
      if(knownArchitecture==='qwen21'&&model.repository?.toLowerCase()==='qwen/qwen-image-2.1-turbo')return 'related';
      if(knownArchitecture==='ltx23'&&model.repository?.toLowerCase()==='lightricks/ltx-2.3')return 'family';
      if(knownArchitecture==='ltx23'&&model.repository?.toLowerCase()==='lightricks/ltx-2.5')return 'related';
      if(model.repository?.toLowerCase()===repository&&model.packageKind!=='adapter')return 'exact';
      return null;
    }
    const fromSource=$hubRepositoryOf(model.sourceUrl);
    const lineage=String(model.installation?.sourceIdentity||'').split('@')[0].toLowerCase();
    if(fromSource===repository||lineage===repository)return 'exact';
    if(knownArchitecture==='moss-sft'&&['moss-image-sft','moss-image-sft-int4-convrot','moss-image-sft-int8-convrot'].includes(model.id))return 'family';
    if(knownArchitecture==='ltx23') {
      if(model.id.startsWith('ltx-25-'))return 'related'; // Official LTX reports many, but not all, 2.3 LoRAs work with 2.5.
      if(model.id==='ltx-2'||model.id.startsWith('ltx-2-published-')||model.id.startsWith('ltx-23-'))return 'family';
      if(model.id==='ltx-video'||model.id.startsWith('ltx-video-'))return 'related';
    }
    if(knownArchitecture==='qwen21') {
      if(model.id==='qwen-image-21-turbo'||fromSource==='qwen/qwen-image-2.1-turbo'||lineage==='qwen/qwen-image-2.1-turbo')return 'related';
      if(model.id==='qwen-image-21'||model.id.startsWith('qwen-image-21-gguf'))return 'family';
      // Publisher labels these as Qwen Image 2.1 derived/quantized checkpoints, not identical weights.
      if(model.id==='qwen-image-21-uc'||model.id.startsWith('qwen-image-21-uc-'))return 'related';
    }
    // Other architectures can still reuse quantizations of the same authoritative base model.
    return null;
  }
  const anchors=new Map(all.map(model=>[model.id,matches(model)]).filter(([,kind])=>kind));
  const suggestions=all.filter(model=>model.id&&!$hubIsAdapterCheckpoint(model)&&model.category===entry.category)
    .map(model=>({model,compatibility:anchors.get(model.id)||anchors.get(family(model))}))
    .filter(item=>item.compatibility)
    .map(({model,compatibility})=>({
      id:model.id,label:model.label||model.name||model.repository||model.id,precision:model.precision||model.quantization||'Publisher format',
      bytes:model.totalBytes||model.bytes||model.downloadBytes||0,installed:model.native?!!model.installed:model.status==='installed',
      installable:model.installable!==false,backend:model.backend||model.runtime?.adapter||null,
      native:!!model.native,category:model.category,compatibility,sourceRepository:$hubRepositoryOf(model.sourceUrl)||model.repository||'',
      runtimeSupported:!!model.native&&['comfyui','diffusers'].includes(model.backend)&&model.runtimeReady!==false||model.format==='diffusers'
    }));
  const unique=new Map();
  for(const model of suggestions)if(!unique.has(model.id))unique.set(model.id,model);
  const order={exact:0,family:1,related:2};
  return [...unique.values()].sort((a,b)=>Number(b.installed)-Number(a.installed)||order[a.compatibility]-order[b.compatibility]||a.label.localeCompare(b.label)||a.precision.localeCompare(b.precision));
}
function $hubChosenAdapterPath(entry) {
  if(entry?.status!=='installed'||!Array.isArray(entry.installReceipt?.files))return null;
  return entry.installReceipt.files.find(file=>file.role==='model'&&typeof file.localPath==='string')?.localPath||null;
}
function $HubCard({group,disabled,onSelect,onNotice,onChanged,onNativeRemove,selectedProfile}) {
  const state=$useHub(),shared=$useInstallState(),h=p.createElement,[choice,setChoice]=p.useState(()=>group.variants.find(v=>v.hubEntry?.profileId===selectedProfile||v.hubEntry?.speechSelected)?.id||group.variants.find(v=>v.installed)?.id||group.variants[0].id),[busy,setBusy]=p.useState(false),[error,setError]=p.useState(''),[ocrOpen,setOCROpen]=p.useState(false),[baseChoice,setBaseChoice]=p.useState(''),[adapterPrompt,setAdapterPrompt]=p.useState(''),[adapterStrength,setAdapterStrength]=p.useState(0.8),[pairedBaseId,setPairedBaseId]=p.useState(()=>{try{return JSON.parse(window.localStorage.getItem('opencore-lora-base-pairings-v1')||'{}')[group.variants[0].id]||'';}catch{return '';}});
  const model=group.variants.find(v=>v.id===choice)||group.variants[0],rawEntry=state.catalog.find(v=>v.id===model.id)||model.hubEntry,entry=globalThis.__opencoreModelModes?.entry(rawEntry)||rawEntry;
  const runtimeName=entry.format==='safetensors'?'Transformers':'llama.cpp';
  const queued=shared.queue?.items?.find(item=>item.modelId===entry.id&&['queued','starting','downloading','preparing','paused'].includes(item.phase));
  const active=shared.active?.modelId===entry.id||!!queued&&shared.queue.activeIds.includes(queued.id),locked=disabled||!!shared.active||busy;
  const downloadLocked=busy||active||!!queued||!!disabled&&!shared.queue;
  const cardProgress=$installCoordinator.visibleProgress(shared.progress);
  const adapter=!entry.computerRuntime&&(entry.packageKind==='adapter'||entry.format==='lora');
  const bases=adapter?$hubBaseModels(entry):[];
  const selectedBase=bases.find(item=>item.id===baseChoice)||bases.find(item=>item.id===pairedBaseId)||bases[0]||null;
  p.useEffect(()=>{try{setPairedBaseId(JSON.parse(window.localStorage.getItem('opencore-lora-base-pairings-v1')||'{}')[entry.id]||'');}catch{setPairedBaseId('');}},[entry.id]);
  const pair=bases.find(item=>item.id===pairedBaseId&&item.installed);
  const connected=!!pair&&selectedBase?.id===pair.id;
  function connectBase() {
    if(!selectedBase?.installed)return;
    try {
      const key='opencore-lora-base-pairings-v1';
      const current=JSON.parse(window.localStorage.getItem(key)||'{}');
      current[entry.id]=selectedBase.id;
      window.localStorage.setItem(key,JSON.stringify(current));
      setPairedBaseId(selectedBase.id);
      onNotice?.('Connected this LoRA to the existing '+selectedBase.label+' checkpoint. No base model was downloaded.');
    }catch(e){setError('The model pairing could not be saved: '+e);}
  }
  function disconnectBase() {
    try {
      const key='opencore-lora-base-pairings-v1';
      const current=JSON.parse(window.localStorage.getItem(key)||'{}');
      delete current[entry.id];
      window.localStorage.setItem(key,JSON.stringify(current));
      setPairedBaseId('');
    }catch(e){setError('The model pairing could not be cleared: '+e);}
  }
  const readyMoss=adapter&&entry.repository==='axiomofmind/Moss-image-nsfw-uncensored-lora'&&entry.variantKey?.toLowerCase().includes('comfyui')&&selectedBase?.backend==='comfyui'&&selectedBase.installed&&connected&&entry.status==='installed';
  const readyQwen=adapter&&entry.repository==='f23gg/NSFW-LORA-Qwen-Image-2.1'&&entry.variantKey==='lora:NSFW Qwen Lora.safetensors'&&selectedBase?.installed&&connected&&entry.status==='installed'&&((selectedBase.id==='qwen-image-21'&&selectedBase.backend==='diffusers')||(selectedBase.id.startsWith('qwen-image-21-uc')&&selectedBase.backend==='comfyui'));
  const experimentalQwen=readyQwen&&selectedBase.compatibility==='related';
  const genericImagePair=adapter&&entry.category==='image'&&selectedBase?.installed&&connected&&globalThis.__opencoreImageAdapterChoices?.({id:selectedBase.id,backend:selectedBase.backend,sourceUrl:'https://huggingface.co/'+selectedBase.sourceRepository},[entry]).length>0&&['diffusers','comfyui'].includes(selectedBase.backend);
  const canGenerate=readyMoss||readyQwen||genericImagePair;
  async function installBase(){if(!selectedBase?.installable)return;setBusy(true);setError('');try{await Ue('install_model',{id:selectedBase.id});await onChanged?.();}catch(e){setError(String(e));}finally{setBusy(false);}}
  async function prepareBase(){if(!selectedBase?.native||!['comfyui','diffusers'].includes(selectedBase.backend))return;setBusy(true);setError('');try{
    await window.__TAURI_INTERNALS__.invoke('runtime_setup_start',{targetId:selectedBase.id,options:{installWeights:!selectedBase.installed,verifyInference:true,acceptLicenses:false,allowAdministrator:false}});
    onNotice?.('The selected base runtime setup was queued. Its progress appears in Runtime setup.');
  }catch(e){setError(String(e));}finally{setBusy(false);}}
  async function generateWithBase(){if(!canGenerate||!adapterPrompt.trim())return;setBusy(true);setError('');try{
    if(selectedBase.native){const live=await window.__TAURI_INTERNALS__.invoke('list_model_library',{});if(!live.models?.some(model=>model.id===selectedBase.id&&model.installed===true))throw Error('This base model is no longer installed. Install its weights or choose another downloaded base.');}
    const snapshot=await window.__TAURI_INTERNALS__.invoke('get_snapshot',{});
    if(snapshot?.activeConversationIds?.length)throw Error('Another conversation is generating. Let it finish before starting an image.');
    if(['running','starting'].includes(snapshot?.runtime?.status))await window.__TAURI_INTERNALS__.invoke('stop_runtime',{});
    if(!readyMoss&&!readyQwen){globalThis.__opencoreImageDraft={modelId:selectedBase.id,adapterId:entry.id,prompt:adapterPrompt.trim(),strength:adapterStrength};globalThis.__opencoreRequestedImageModel=selectedBase.id;window.dispatchEvent(new CustomEvent('opencore-open-studio',{detail:'image'}));return;}
    const path=$hubChosenAdapterPath(entry);if(!path)throw Error('Install and verify the supported LoRA file before generating.');
    let status=await window.__TAURI_INTERNALS__.invoke('runtime_setup_status',{});
    let receipt=status.receipts?.find(value=>value.targetId===selectedBase.id&&value.dependenciesVerified&&value.inferenceVerified);
    if(!receipt){
      const setup=await window.__TAURI_INTERNALS__.invoke('runtime_setup_start',{targetId:selectedBase.id,options:{installWeights:false,verifyInference:true,acceptLicenses:false,allowAdministrator:false}});
      if(!setup?.id)throw Error('The image runtime could not start preparing. Update OpenCore and retry.');
      onNotice?.('Preparing the selected image base. Your image prompt will run when verification finishes.');
      const deadline=Date.now()+3600000;
      while(!receipt&&Date.now()<deadline){
        await new Promise(resolve=>setTimeout(resolve,2000));status=await window.__TAURI_INTERNALS__.invoke('runtime_setup_status',{});
        receipt=status.receipts?.find(value=>value.targetId===selectedBase.id&&value.dependenciesVerified&&value.inferenceVerified);
        const progress=status.jobs?.find(value=>value.id===setup.id);
        if(progress&&['failed','cancelled','interrupted'].includes(progress.status))throw Error(progress.error||'Image preparation stopped; retry to resume.');
      }
    }
    if(!receipt?.python||(selectedBase.backend==='comfyui'&&(!receipt.runner||!receipt.sourceDir)))
      throw Error('Prepare the selected image base runtime first. A verified interpreter and supported engine are required.');
    const runtime={modelId:selectedBase.id,python:receipt.python,...(receipt.runner?{runner:receipt.runner}:{}),...(receipt.sourceDir?{sourceDir:receipt.sourceDir}:{})};
    await window.__TAURI_INTERNALS__.invoke('configure_studio_runtime',{runtime});
    const qwen=selectedBase.id.startsWith('qwen-image-21');
    await window.__TAURI_INTERNALS__.invoke('submit_studio_job',{request:{modelId:selectedBase.id,prompt:readyMoss&&!/\bmoss_xvstyle\b/i.test(adapterPrompt)?'moss_xvstyle, '+adapterPrompt.trim():adapterPrompt.trim(),settings:{loraPath:path,loraStrength:adapterStrength,width:qwen?2048:1024,height:qwen?2048:1024,steps:qwen?40:50,guidanceScale:qwen?1:3,numImages:1,outputFormat:'png'}}});
    window.dispatchEvent(new CustomEvent('opencore-open-studio',{detail:'image'}));
    onNotice?.('Generation queued with the selected image base quantization and verified LoRA.');
  }catch(e){setError(String(e));}finally{setBusy(false);}}
  function findBase(repository){const preferred=repository||(entry.repository?.startsWith('Muapi/ltx-2-2.3-')?'Lightricks/LTX-2.3':entry.baseRepository);if(!preferred)return;window.dispatchEvent(new CustomEvent('opencore-hub-find-base',{detail:{repository:preferred}}));}

  async function start(){setError('');try{await Ue('install_model',{id:entry.id});}catch(e){setError(String(e));}}
  async function changeRuntime(preference){setBusy(true);setError('');try{await $hubRequest('/runtime/backend',{id:entry.id,runtimePreference:preference});await $hubRefresh(true);onNotice?.(entry.status==='installed'?'Runtime choice saved. Prepare the runtime to use this downloaded model.':'Runtime choice saved for this download.');}catch(e){setError(String(e));}finally{setBusy(false);}}
  async function prepare(){setError('');try{await globalThis.__opencoreModelModes?.ensure(rawEntry);await Ue(entry.nativeProfile?'install_model':'hub_prepare_model',{id:entry.id});}catch(e){setError(String(e));}}
  const canPrepareChatMode=!entry.nativeProfile&&entry.supportsTextGeneration&&entry.runtime?.adapter;
  async function use(){
    setBusy(true);setError('');
    try{
      if(await $phononSpeech.select(entry)){onNotice?.('Phonon 2.5 is ready for the chat microphone.');return;}
      let prepared=await globalThis.__opencoreModelModes?.ensure(rawEntry)||entry;
      if(canPrepareChatMode&&!prepared.runtimeReady){
        await $hubLoad(prepared);
        prepared=$hubState.catalog.find(value=>value.id===entry.id);
        if(!prepared?.runtimeReady)throw Error('The selected operating mode did not finish verification.');
      }
      const profile=entry.nativeProfile?await globalThis.__opencoreModelModes?.activate(entry.id,globalThis.__opencoreModelModes.mode(entry))||entry.id:
        canPrepareChatMode?await $hubSyncProvider(prepared):prepared.profileId||await $hubRegister(prepared);
      await onSelect(profile);await onChanged?.();
    }catch(e){setError(String(e));}finally{setBusy(false);}
  }
  async function askRemove(){
    setError('');
    const native=entry.installReceipt?.nativeProfileId;
    if(!native){onNativeRemove?.(model);return;}
    setBusy(true);
    try{await $hubRequest('/stop',{});onNativeRemove?.({...model,id:native});}
    catch(error){setError(String(error));}
    finally{setBusy(false);}
  }
  return h('article',{'aria-label':entry.familyLabel||entry.repository,className:'model-library-card hub-model-card'},h('header',null,h('h3',null,entry.familyLabel||entry.repository.split('/').at(-1)),h('span',{className:'model-install-state'},active?shared.progress?.phase==='preparing'?'Preparing runtime…':'Installing…':entry.runtimeReady||entry.specialistReady?'Ready to use':entry.status==='installed'?'Downloaded':'Not installed')),
    globalThis.__opencoreDownloadQueueUI?h(globalThis.__opencoreDownloadQueueUI.CardProgress,{modelId:entry.id,modelIds:group.variants.map(value=>value.id),legacyModelId:cardProgress?.modelId}):null,
    globalThis.__opencoreModelInstallProgress&&group.variants.some(value=>value.id===cardProgress?.modelId)?h(globalThis.__opencoreModelInstallProgress,{progress:cardProgress,label:state.catalog.find(value=>value.id===cardProgress.modelId)?.familyLabel||entry.familyLabel||entry.repository,busy:shared.active?.pausing||shared.active?.kind==='starting',onPause:()=>$installCoordinator.pause(),onCancel:()=>$installCoordinator.cancel(cardProgress),onError:setError}):null,
    h('p',null,entry.origin==='autoloop'?'Local AutoLoop variant':entry.repository),entry.builtInDescription?h('p',null,entry.builtInDescription):null,entry.hardwareFit?.reason?h('p',{style:{borderLeft:'3px solid #d9a33a',paddingLeft:8}},(entry.hardwareFit.device?'On this computer: ':'This computer cannot run it: ')+entry.hardwareFit.reason+'.'):null,entry.gated?h('p',null,'Publisher-gated: accept the repository access terms on Hugging Face and save an authorized token in Settings before installing.'):null,h('p',null,entry.nativeProfile?'OpenCore profile':entry.specialist==='computer'?'Computer-use · Action prediction':entry.specialist==='ocr'?'OCR · Image to text':entry.category==='image'?'Image model':entry.category==='tts'?'Text to speech':entry.category==='speech'?'Speech to text':entry.generationRuntime?'3D Gaussian generation':entry.runtime?.adapter?(entry.operatingMode==='native'?'Native':'ECHO')+' · Text model':entry.category+' model'),h('label',{className:'model-quantization-picker'},'Quantization',h('select',{'aria-label':'Quantization for '+entry.repository,value:entry.id,disabled:busy||!!disabled&&!shared.queue,onChange:e=>setChoice(e.target.value)},
      ...group.variants.map(v=>h('option',{key:v.id,value:v.id},v.precision,' · ',((v.totalBytes||v.hubEntry?.bytes||0)/1e9).toFixed(3),' GB · ',v.hubEntry?.nativeProfile?(v.installed?'Installed':'Native')+' · '+(v.memoryMode||'native').toUpperCase():v.hubEntry?.repository.split('/')[0])))),
    globalThis.__opencoreModelModes?h(globalThis.__opencoreModelModes.Control,{model:entry,disabled:locked,onChanged}):null,
    !entry.nativeProfile&&entry.runtimeChoices?.length?h('label',{className:'model-quantization-picker'},'Runtime',h('select',{'aria-label':'Runtime for '+entry.repository,value:entry.runtimePreference||'auto',disabled:locked||!!queued,onChange:e=>void changeRuntime(e.target.value)},
      ...entry.runtimeChoices.map(value=>h('option',{key:value,value},({auto:'Automatic · recommended',cuda:runtimeName+' · CUDA (NVIDIA)',vulkan:'llama.cpp · Vulkan GPU',cpu:runtimeName+' · CPU'}[value]||value)))),
      h('small',null,entry.runtimeReady&&entry.runtimePreparation?.runtimeBackend?
        ['Last verified: '+entry.runtimePreparation.runtimeBackend.toUpperCase(),entry.runtimePreparation.gpuOffloadedLayers&&entry.runtimePreparation.gpuOffloadedLayers+' layers on GPU',entry.runtimePreparation.gpuModules&&entry.runtimePreparation.gpuModules+' modules on GPU'].filter(Boolean).join(' · '):
        entry.runtimeChoices.includes('vulkan')?'Automatic installs only the best build for this PC: CUDA on NVIDIA, Vulkan on other GPUs, CPU without a GPU. Other builds are downloaded only if you pick them here. Layers that exceed available VRAM use system RAM and the CPU.':
        entry.format==='safetensors'?'Automatic uses CUDA and keeps weights that exceed available VRAM in system RAM.':
        entry.runtimeChoices.includes('cuda')?'Requires a compatible NVIDIA GPU and CUDA driver. Layers that exceed VRAM use system RAM and the CPU.':
        'This package has a CPU-only runtime. Select CPU to run it.')):null,
    h('dl',null,h('div',null,h('dt',null,'Download'),h('dd',null,(entry.bytes/1e9).toFixed(3)+' GB')),h('div',null,h('dt',null,'Runtime'),h('dd',null,entry.generationRuntime?(entry.runtimeReady?'3D generation verified':entry.dependenciesPrepared?'Dependencies prepared · generation unverified':'3D dependencies prepare on install or first generation'):entry.specialist==='computer'?(entry.specialistReady?'Local action prediction verified':'Computer-use runtime prepares after download'):entry.specialistReady?'Local OCR verified':entry.specialist==='ocr'?'OCR runtime prepares after download':entry.nativeProfile&&entry.runtimeReady?'Installed native runtime':entry.runtimeReady?entry.haruRuntime?'Live audio verified':entry.category==='tts'?'Speech synthesis verified':entry.category==='speech'?'Speech recognition verified':entry.imageRuntime==='tessera-small-v1'?'Sprite generation verified · CPU':'Generation verified · '+(entry.operatingMode==='native'?'Native context':'ECHO connected'):entry.runtime?.adapter?'Prepared automatically after download':'Compatible adapter required'))),
    adapter?h('section',{className:'hub-base-picker','aria-label':'Compatible base model'},
      h('strong',null,'Base model and quantization'),
      h('p',null,entry.baseRepository?'Publisher base: '+entry.baseRepository:'The publisher did not declare a base model. Automatic compatibility cannot be verified.'),
      bases.length?h('label',null,'Select base model or quantization already in your library',h('select',{'aria-label':'Base model for '+entry.repository,value:selectedBase?.id||'',disabled:locked,onChange:e=>setBaseChoice(e.target.value)},
        ...[true,false].map(installed=>h('optgroup',{key:installed?'installed':'available',label:installed?'Installed on this PC':'Available quantizations (not downloaded)'},
          ...bases.filter(base=>base.installed===installed).map(base=>h('option',{key:base.id,value:base.id},
            base.label,' · ',base.precision,' · ',(base.bytes/1e9).toFixed(2),' GB',
            base.compatibility==='related'?' · related version (unverified)':'',
            !base.runtimeSupported?' · runtime not verified':'')))))):null,
      selectedBase?h('p',null,selectedBase.installed?'Base weights already downloaded. You can connect this LoRA without downloading them again.':'Base weights not yet installed.'):null,
      selectedBase?.compatibility==='related'?h('small',{role:'status'},'This is a related checkpoint rather than the exact publisher training base. Tensor compatibility and generation have not been verified; the LoRA may have no effect.'):null,
      entry.repository?.startsWith('Muapi/ltx-2-2.3-')?h('small',{role:'status'},'LTX 2.3-compatible checkpoints are preferred. LTX 2.5 can sometimes reuse LTX 2.3 LoRAs, but this specific adapter is untested. The OpenCore LTX generation runtime is not installed or verified.'):null,
      pair?h('p',{role:'status'},'Connected to: '+pair.label+' · '+pair.precision):null,
      h('div',{className:'hub-base-actions'},
        selectedBase&&!selectedBase.installed?h('button',{type:'button',disabled:locked||!selectedBase.installable,onClick:()=>void installBase()},'Install selected base'):null,
        selectedBase?.installed&&!connected?h('button',{type:'button',disabled:locked,onClick:connectBase},'Connect to installed model'):null,
        connected?h('button',{type:'button',disabled:locked,onClick:disconnectBase},'Disconnect LoRA'):null,
        canGenerate?h('button',{type:'button',disabled:locked,onClick:()=>{const choose=globalThis.__opencoreSelectChatImageModel;if(choose&&choose({id:selectedBase.id,label:selectedBase.label,adapterId:entry.id,adapterLabel:entry.familyLabel||entry.name||entry.repository}))onNotice?.('LoRA selected in Conversations. Write your image prompt in the normal message box.');}},'Use in chat'):null,
        selectedBase?.native&&['comfyui','diffusers'].includes(selectedBase.backend)?h('button',{type:'button',disabled:locked||!selectedBase.installed,onClick:()=>void prepareBase()},'Prepare base runtime'):null,
        entry.baseRepository?h('button',{type:'button',disabled:locked,onClick:()=>findBase()},bases.length?'Browse other base variants':'Find base checkpoint'):null,
        entry.repository?.startsWith('Muapi/ltx-2-2.3-')?h('button',{type:'button',disabled:locked,onClick:()=>findBase('Lightricks/LTX-2.5')},'Inspect LTX 2.5 (experimental)'):null,
        null),
      canGenerate?h('div',{className:'hub-adapter-generate'},
        experimentalQwen?h('small',{role:'status'},'Experimental pairing with a Qwen uncensored fine-tune. LoRA tensor names may not match; a real generated image is needed to verify this combination.'):null,
        h('label',null,'Image prompt',h('textarea',{'aria-label':'Image prompt for selected LoRA',value:adapterPrompt,rows:3,placeholder:'Describe the image to generate',onChange:e=>setAdapterPrompt(e.target.value)})),
        h('label',null,'LoRA strength',h('input',{type:'number','aria-label':'Selected LoRA strength',min:0,max:2,step:0.1,value:adapterStrength,onChange:e=>{const n=Number(e.target.value);if(Number.isFinite(n)&&n>=0&&n<=2)setAdapterStrength(n);}})),
        h('button',{type:'button',disabled:locked||!adapterPrompt.trim(),onClick:()=>void generateWithBase()},busy?'Starting…':readyMoss||readyQwen?'Generate with this LoRA and base':'Open image generator with this LoRA')):null,
      !canGenerate?h('small',null,connected
        ? 'Connected to the selected checkpoint. Inference remains unavailable until OpenCore verifies a compatible LoRA loading runtime for this specific model and adapter.'
        : selectedBase?.installed?'Connect this LoRA to the downloaded checkpoint. Pairing and runnable inference are separate checks.'
        :selectedBase?'Install only the chosen quantization, or choose another model already on this PC.':'No verified base-model lineage is available for this adapter.'):null):null,
    entry.computerBaseBytes?h('p',null,'Required base components: '+(entry.computerBaseBytes/1e9).toFixed(2)+' GB. Prepared automatically; verified existing files are reused.'):null,
    h('small',null,entry.specialist==='ocr'?'Local image OCR needs a CUDA-capable NVIDIA GPU with BF16 and enough free GPU memory.':entry.runtime?.reason||'The publisher’s package is pinned and verified. Local execution depends on architecture support and available memory.'),
    entry.runtime?.adapter==='phonon25'?h($PhononSpeechControls,{entry,disabled:locked}):null,
    h('footer',null,entry.status!=='installed'?h('button',{disabled:downloadLocked||!entry.installable,onClick:start},active?'Installing…':queued?.phase==='paused'?'Paused':queued?'Queued':'Install'):
      entry.generationRuntime?h('button',{disabled:locked,onClick:()=>setOCROpen(value=>!value)},ocrOpen?'Close 3D generator':'Generate 3D'):
      entry.haruRuntime&&entry.runtimeReady?h('button',{disabled:locked,onClick:()=>setOCROpen(value=>!value)},ocrOpen?'Close voice call':'Open voice call'):
      entry.specialist==='computer'&&entry.specialistReady?h('button',{disabled:locked,onClick:()=>setOCROpen(v=>!v)},ocrOpen?'Close computer-use':'Use computer-use'):
      entry.specialistReady?h('button',{disabled:locked,onClick:()=>setOCROpen(v=>!v)},ocrOpen?'Close OCR':'Use OCR'):
      entry.category==='image'&&(entry.format==='diffusers'||['iris-sdcpp-v1','tessera-small-v1'].includes(entry.imageRuntime))?h('button',{disabled:locked,onClick:()=>{globalThis.__opencoreRequestedImageModel=entry.id;window.dispatchEvent(new CustomEvent('opencore-open-studio',{detail:'image'}));}},'Generate images'):
      entry.ttsRuntime&&entry.runtimeReady?h('button',{disabled:locked,onClick:()=>setOCROpen(v=>!v)},ocrOpen?'Close voice studio':'Open voice studio'):
      entry.runtimeReady||canPrepareChatMode?h('button',{disabled:locked,onClick:use},busy?'Connecting…':entry.category==='speech'?entry.speechSelected?'Dictation selected':'Use for dictation':
        !entry.runtimeReady?'Prepare and use '+(entry.operatingMode==='echo'?'ECHO':'Native'):selectedProfile===entry.profileId?'Selected':'Use model'):
      h('button',{disabled:locked||!(entry.runtime?.adapter||entry.specialist==='ocr'),onClick:prepare},active?'Preparing…':entry.specialist==='ocr'?'Prepare OCR':'Prepare runtime'),
      entry.runtimeReady&&selectedProfile&&selectedProfile===entry.profileId?
        h(globalThis.__opencoreModelRuntimeButton,{profile:selectedProfile,disabled:locked,onNotice}):null,
      entry.status==='installed'?h('button',{className:'model-delete-button',disabled:locked,onClick:askRemove},'Uninstall'):null),
    entry.generationRuntime&&entry.componentBytes?h('p',null,'Up to '+(entry.componentBytes/1e9).toFixed(3)+' GB of shared IDOL/DINOv3/FLUX.2 components, plus the isolated Python runtime. Verified installed components are reused.'):null,
    ocrOpen&&entry.generationRuntime?h($GenerationPanel,{entry}):null,
    ocrOpen&&entry.specialistReady?h(entry.specialist==='computer'?$HubComputer:$HubOCR,{entry}):null,
    ocrOpen&&entry.ttsRuntime&&entry.runtimeReady?h($ManagedTtsControls,{entry,disabled:locked}):null,
    ocrOpen&&entry.haruRuntime&&entry.runtimeReady&&globalThis.__opencoreVoiceCall?h(globalThis.__opencoreVoiceCall,{initialKind:'haru',onClose:()=>setOCROpen(false),brainLabel:'Haru-4B'}):null,
    active?h('p',{role:'status'},shared.progress?.currentFile||'Starting installation…'):null,error?h('p',{role:'alert'},error):null,
    entry.downloadProgress?.status==='failed'?h('p',{role:'alert'},entry.downloadProgress.error):null);
}
const $hubStyle=document.createElement('style');$hubStyle.textContent=`.hub-browser{padding:16px;border:1px solid var(--border,#34404c);border-radius:10px;margin:16px 0}.hub-browser h3{margin:0 0 8px}.hub-browser p{font-size:12px}.hub-repository-form{display:flex;gap:10px;flex-wrap:wrap}.hub-repository-form input{flex:1;min-width:260px}.hub-repository-form input,.hub-search-filters input,.hub-search-filters select{color:var(--theme-text,#dbe5f0);background:var(--theme-input-bg,#132435);border:1px solid var(--theme-border,#527397);border-radius:6px;padding:10px;font:inherit;min-height:42px;box-sizing:border-box}.hub-repository-form input:focus,.hub-search-filters input:focus,.hub-search-filters select:focus{outline:2px solid var(--theme-accent,#6dacf5);outline-offset:2px}.hub-repository-form input::placeholder,.hub-search-filters input::placeholder{color:var(--theme-muted,#aab7c6)}.hub-discovery-tabs{display:flex;gap:8px;overflow-x:auto;padding:14px 0 4px}.hub-discovery-tabs [role=tab]{white-space:nowrap;min-height:40px;padding:8px 14px;border:1px solid var(--theme-border,#527397);border-radius:7px;background:#142233;color:#dbe5f0}.hub-discovery-tabs [aria-selected=true]{background:#235aa3;border-color:#80baff;color:#fff}.hub-discovery-tabs [role=tab]:focus-visible{outline:2px solid #80baff;outline-offset:2px}.hub-search-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin:14px 0}.hub-search-filters label{display:grid;gap:6px;font-size:12px}.hub-search-filters input,.hub-search-filters select{width:100%;min-width:0}.hub-private-search{display:flex;align-items:center;gap:8px;margin:12px 0}.hub-browser summary{cursor:pointer;color:var(--theme-text,#dbe5f0);padding:8px 0}.hub-search-results{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-content:start;gap:8px;max-height:350px;overflow:auto;margin:12px 0}.hub-search-results>p{grid-column:1/-1}.hub-search-results button{display:grid;align-content:start;justify-content:start;justify-items:start;gap:6px;width:100%;min-width:0;text-align:left;padding:12px;min-height:60px;overflow-wrap:anywhere}@media(max-width:980px){.hub-search-results{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:640px){.hub-search-results{grid-template-columns:1fr}}.hub-search-results span{color:var(--theme-muted,#aab7c6);font-size:12px}.hub-plan{margin-top:14px}.hub-variant-list{display:grid;gap:9px;max-height:240px;overflow:auto;margin:12px 0}.hub-variant-list label{display:flex;gap:10px}.hub-model-card header{display:flex;gap:12px;justify-content:space-between}.hub-model-card label{display:grid;gap:8px}.hub-model-card footer{display:flex;gap:8px}`;document.head.appendChild($hubStyle);
$hubStyle.textContent+=`.hub-adapter-generate{display:grid;gap:8px}.hub-adapter-generate textarea,.hub-adapter-generate input{width:100%;min-width:0;box-sizing:border-box}.hub-base-picker{display:grid;gap:8px;padding:12px;margin:12px 0;border:1px solid var(--theme-border,#527397);border-radius:8px}.hub-base-actions{display:flex;gap:8px;flex-wrap:wrap}.hub-base-picker p,.hub-base-picker small{overflow-wrap:anywhere}.hub-base-picker select{width:100%;min-width:0}.hub-pagination{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:12px 0}.hub-pagination button{min-height:40px}@media(max-width:480px){.hub-pagination{display:grid;grid-template-columns:auto 1fr auto;gap:6px}.hub-pagination button{font-size:12px;padding:6px}.hub-pagination span{text-align:center;font-size:12px}}.hub-ocr{display:grid;gap:10px;margin-top:14px;min-width:0}.hub-ocr input,.hub-ocr textarea{max-width:100%;min-width:0;font:inherit}.hub-ocr textarea{box-sizing:border-box;width:100%;color:var(--theme-text,#dbe5f0);background:var(--theme-input-bg,#132435);border:1px solid var(--theme-border,#527397);border-radius:6px;padding:10px}.hub-ocr button{min-height:42px;justify-self:start}`;
$hubStyle.textContent+=`.hub-computer{display:grid;gap:10px;margin:14px 0;min-width:0}.hub-computer label{display:grid;gap:6px}.hub-computer textarea{width:100%;min-width:0;box-sizing:border-box;font:inherit;background:var(--theme-input-bg,#132435);color:var(--theme-text,#dbe5f0);border:1px solid var(--theme-border,#527397);border-radius:6px;padding:10px}.hub-computer input{max-width:100%;min-width:0}.hub-computer pre{white-space:pre-wrap;overflow-wrap:anywhere}.hub-computer button{min-height:42px;justify-self:start}.model-prediction-progress{display:grid;gap:8px}.model-prediction-progress progress{width:100%}.computer-prediction-result{padding:12px;border:1px solid var(--theme-border,#527397);border-radius:8px}`;
$hubStyle.textContent+=`.hub-runtimes .hub-runtime-list{list-style:none;margin:12px 0 0;padding:0;display:grid;gap:8px}.hub-runtime-list li{display:grid;gap:4px;padding:10px 12px;border:1px solid var(--theme-border,var(--border,#34404c));border-radius:8px;min-width:0}.hub-runtime-row{display:flex;justify-content:space-between;gap:12px;align-items:baseline;min-width:0}.hub-runtime-name{font-weight:600;overflow-wrap:anywhere;min-width:0}.hub-runtime-size{white-space:nowrap;font-variant-numeric:tabular-nums}.hub-runtime-detail{color:var(--theme-muted,#9aa5b1);font-size:.9em;overflow-wrap:anywhere}.hub-runtime-list li>button{justify-self:start}.hub-runtime-confirm{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.hub-runtime-confirm p{flex-basis:100%;margin:0}`;
