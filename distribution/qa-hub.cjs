const fs=require('fs'),path=require('path'),http=require('http'),acorn=require('acorn');
const {chromium}=require(process.env.OPENCORE_PLAYWRIGHT || 'playwright');
const directory=path.join(process.env.OPENCORE_UI_OUTPUT||__dirname,'candidate-dist'),entryName='index-CD0EH-dA.js',appName='App-kNA9sRUP.js';
let entry=fs.readFileSync(path.join(directory,'assets',entryName),'utf8');
const tree=acorn.parse(entry,{ecmaVersion:'latest',sourceType:'module'}),mount=tree.body.find(n=>n.type==='ExpressionStatement'&&entry.slice(n.start,n.end).includes('createRoot('));
entry=entry.slice(0,mount.start)+entry.slice(mount.end)+'\nexport{ev as TestDOM};';
const app=fs.readFileSync(path.join(directory,'assets',appName),'utf8')+'\nexport{yj as TestModels,$HubSettings as TestHubSettings,$hubAugment as TestAugment,$hubInvoke as TestInvoke,Rp as TestProfile,Up as TestProfiles};';
const fixture=`
window.fixture={catalog:[],progress:null,calls:[],token:false};
window.fixtureProfile=id=>'api:provider-fixture:'+Array.from(new TextEncoder().encode(id),byte=>byte.toString(16).padStart(2,'0')).join('');
fixture.variants=['Q4_K_M','Q8_0'].map((q,j)=>({id:'hf-'+String(j+1).repeat(24),repository:'fixture/tiny-model',revision:'a'.repeat(40),variantKey:'gguf:'+q,name:'tiny-model',category:'text',supportsTextGeneration:true,operatingMode:'native',quantization:q,format:'gguf',subdirectory:'',bytes:100+j,files:[{filename:'model-'+q+'.gguf',bytes:100+j,role:'model',sha256:'b'.repeat(64)}],installable:true,runtime:{adapter:'gguf'},runtimeChoices:['auto','cuda','vulkan','cpu'],runtimePreference:'auto',sourceUrl:'https://huggingface.co/fixture/tiny-model',status:'not-installed'}));
window.__TAURI_INTERNALS__={invoke:async(command,args={})=>{fixture.calls.push({command,args});switch(command){
case 'get_snapshot':return{runtime:{status:'stopped'},conversations:[],activeConversationIds:[]};
case 'runtime_setup_probe':return{hubBridge:{available:true,url:'http://127.0.0.1:59999',secret:'fixture-secret-secret-secret-secret',authHeader:'X-OpenCore-Hub-Secret'}};
case 'runtime_setup_status':return{jobs:[],receipts:fixture.runtimeReceipts||[],recipes:[],activeJobId:null};
case 'model_install_progress':return null;
case 'list_model_library':return{models:fixture.nativeModels||[],progress:null,diskFreeBytes:100e9,minimumFreeBytes:0};
case 'model_removal_plan':return{modelId:args.id,label:'Existing Q4 profile',scope:'verified-native-scope',confirmationToken:'verified-native-removal-plan',profiles:[],files:[{path:'fixture/models/native.gguf',bytes:100,external:!!fixture.nativeExternal}],retainedFiles:[{path:'fixture/shared/tokenizer.json',bytes:50,sharedWith:['another-profile']}],totalBytes:100};
case 'uninstall_model':fixture.nativeModels=[];return null;
case 'install_model':{const model=(fixture.nativeModels||[]).find(model=>model.id===args.id);if(model)model.installed=true;return null;}
case 'speech_status':return{enabled:false,installed:false,modelId:'whisper-large-v3-turbo',phase:'off'};
case 'model_weight_update_status':return{enabled:false,phase:'idle',models:[]};
case 'api_provider_save':return{id:'provider-fixture',name:args.input.name,models:[{id:args.input.model,profileId:fixtureProfile(args.input.model),enabled:true,available:true,contextTokens:8192}]};
case 'api_provider_model':return{id:args.id,name:'Local fixture',models:[{id:args.model,profileId:fixtureProfile(args.model),enabled:true,available:true,contextTokens:8192}]};
default:return null;}}};
window.fetch=async(url,options={})=>{const route=new URL(url).pathname.replace('/api',''),body=options.body?JSON.parse(options.body):{};fixture.calls.push({route,body,headers:options.headers});let value={};
if(route==='/status'){const snapshot=JSON.stringify(fixture.catalog);if(snapshot!==fixture.snapshot){fixture.snapshot=snapshot;fixture.revision=(fixture.revision||0)+1;fixture.catalogRevision=fixture.revision.toString(16).padStart(64,'0');}value={...(options.headers?.['X-OpenCore-Catalog-Revision']===fixture.catalogRevision?{}:{catalog:fixture.catalog}),catalogRevision:fixture.catalogRevision,progress:fixture.progress,tokenConfigured:fixture.token};}
else if(route==='/plan'){fixture.currentPlan=fixture.variants;value={planId:'plan-fixture',repository:'fixture/tiny-model',revision:'a'.repeat(40),variants:fixture.currentPlan};}
else if(route==='/catalog/add'){fixture.catalog=fixture.currentPlan.filter(v=>body.variantIds.includes(v.id));value={added:fixture.catalog.map(v=>v.id),catalog:fixture.catalog};}
else if(route==='/install'){fixture.progress={id:body.id,jobId:'download-fixture',kind:'download',status:'running',stage:'downloading',bytesDone:30,bytesTotal:100};value=fixture.progress;}
else if(route==='/pause'){fixture.progress={...fixture.progress,status:'paused',stage:'paused'};value={paused:true};}
else if(route==='/prepare'){fixture.progress={id:body.id,jobId:'prepare-fixture',kind:'prepare',status:'running',stage:'loading-model',bytesDone:0,bytesTotal:0};value=fixture.progress;}
else if(route==='/catalog/profile'){Object.assign(fixture.catalog.find(v=>v.id===body.id),body);value=fixture.catalog.find(v=>v.id===body.id);}
else if(route==='/runtime/mode'){const item=fixture.catalog.find(v=>v.id===body.id);if(!item)throw Error('Unknown model mode fixture');item.operatingMode=body.operatingMode;value=item;}
else if(route==='/runtime/backend'){Object.assign(fixture.catalog.find(v=>v.id===body.id),{runtimePreference:body.runtimePreference});value=fixture.catalog.find(v=>v.id===body.id);}
else if(route==='/token'){if(options.method==='PUT')fixture.token=true;if(options.method==='DELETE')fixture.token=false;value={configured:fixture.token};}
return{ok:true,json:async()=>structuredClone(value)};};
`;
const html=`<!doctype html><meta charset=utf-8><title>OpenCore Hub QA</title><link rel=stylesheet href=/assets/index-CsoxYKnK.css><link rel=stylesheet href=/assets/App-C9duitZV.css><div id=root></div><script>${fixture}</script><script type=module>
import{r as React,TestDOM}from'/assets/${entryName}';import{TestModels,TestHubSettings}from'/assets/${appName}';
TestDOM.createRoot(document.getElementById('root')).render(React.createElement(React.Fragment,null,React.createElement(TestModels,{selectedProfile:'none',onSelect:id=>window.selected=id,runtimeActive:false,onNotice:message=>window.notice=message}),React.createElement(TestHubSettings)));
</script>`;
const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://local').pathname;if(name==='/'){res.setHeader('Content-Type','text/html');return res.end(html);}res.setHeader('Content-Type',name.endsWith('.css')?'text/css':'text/javascript');if(name==='/assets/'+entryName)return res.end(entry);if(name==='/assets/'+appName)return res.end(app);const file=path.join(directory,name);if(!file.startsWith(directory)||!fs.existsSync(file)){res.statusCode=404;return res.end();}res.end(fs.readFileSync(file));});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({...(process.env.OPENCORE_QA_CHANNEL?{channel:process.env.OPENCORE_QA_CHANNEL}:{}),headless:true,args:['--mute-audio']});const page=await browser.newPage({viewport:{width:1450,height:1000}}),results=[],errors=[];page.on('pageerror',e=>errors.push(e.message));const record=(name,pass)=>results.push({name,pass:!!pass});try{
await page.goto('http://127.0.0.1:'+server.address().port);await page.getByLabel('Hugging Face repository',{exact:true}).fill('fixture/tiny-model');await page.getByRole('button',{name:'Check repository',exact:true}).click();await page.getByText('2 published model variants',{exact:false}).waitFor();
record('repo metadata exposes both real quantization choices',await page.locator('.hub-variant-list input:checked').count()===2);
record('metadata check does not download weights',await page.evaluate(()=>!fixture.calls.some(c=>c.route==='/install')));
await page.getByRole('button',{name:'Add 2 variants',exact:true}).click();await page.getByRole('heading',{name:'tiny-model',exact:true}).waitFor();
record('all variants share a regular library card',await page.getByRole('article').count()===1&&await page.getByLabel('Quantization for fixture/tiny-model').locator('option').count()===2);
record('imported models use the regular card and quantization field styling',await page.getByRole('article').evaluate(card=>card.classList.contains('model-library-card')&&parseFloat(getComputedStyle(card).borderTopWidth)>=1&&parseFloat(getComputedStyle(card.querySelector('select')).minHeight)>=36));
await page.getByLabel('Runtime for fixture/tiny-model',{exact:true}).selectOption('cuda');await page.waitForFunction(()=>fixture.calls.some(c=>c.route==='/runtime/backend'&&c.body.runtimePreference==='cuda'));record('runtime preference is saved before downloading the chosen model',await page.evaluate(()=>fixture.catalog[0].runtimePreference==='cuda'&&!fixture.calls.some(c=>c.route==='/install')));
await page.getByRole('button',{name:'Install',exact:true}).click();await page.getByRole('button',{name:'Installing…',exact:true}).waitFor();
record('install immediately locks its card',await page.getByRole('button',{name:'Installing…',exact:true}).isDisabled());
await page.waitForTimeout(1400);record('Hub progress uses the shared top panel',await page.locator('.model-install-progress').first().locator('progress').getAttribute('value')==='30');
await page.locator('.model-install-progress').first().getByRole('button',{name:'Pause installation',exact:true}).click();await page.getByRole('button',{name:'Install',exact:true}).waitFor();
// The card can render before the shared coordinator has confirmed the pause.
// Wait for authoritative admission to release the control, not just its label.
await (await page.getByRole('button',{name:'Install',exact:true}).elementHandle()).waitForElementState('enabled');
record('pause reaches service and releases the same install lock',await page.getByRole('button',{name:'Install',exact:true}).isEnabled()&&await page.evaluate(()=>fixture.calls.some(c=>c.route==='/pause')));
await page.evaluate(()=>{fixture.catalog[0].status='installed';fixture.progress=null;});
await page.getByRole('button',{name:'Prepare and use Native',exact:true}).click();record('runtime preparation uses indeterminate shared progress',await page.locator('.model-install-progress').first().locator('progress').getAttribute('value')===null);
await page.evaluate(()=>{fixture.catalog[0].runtimeReady=true;fixture.catalog[0].runtimePreparation={contextTokens:8192,runtimeReady:true,operatingMode:'native'};fixture.progress={...fixture.progress,status:'ready',stage:'ready'};});
await page.waitForFunction(()=>window.selected===fixtureProfile(fixture.catalog[0].id));
record('Use model registers and selects an actual native chat profile',await page.evaluate(()=>window.selected===fixtureProfile(fixture.catalog[0].id)&&fixture.calls.some(c=>c.command==='api_provider_model'&&c.args.model===fixture.catalog[0].id)));
await page.getByLabel('Hugging Face access token',{exact:true}).fill('hf_fake_fixture_token');await page.getByRole('button',{name:'Save token',exact:true}).click();await page.getByRole('region',{name:'Hugging Face access',exact:true}).getByText('Access token saved',{exact:true}).waitFor();
record('token save clears password field and returns status only',await page.getByLabel('Hugging Face access token',{exact:true}).inputValue()===''&&!await page.locator('body').innerText().then(t=>t.includes('hf_fake_fixture_token')));
await page.getByRole('button',{name:'Remove token',exact:true}).click();await page.getByRole('region',{name:'Hugging Face access',exact:true}).getByText('No token saved',{exact:true}).waitFor();record('token removal is independent from public catalog',await page.getByRole('article').count()===1);
await page.evaluate(()=>{fixture.catalog=[{...fixture.variants[0],id:'hf-'+'8'.repeat(24),familyId:'echo-vision-fixture',familyLabel:'Echo Vision fixture',category:'text',libraryCategory:'omni',memoryMode:'echo',operatingMode:'echo',status:'installed',runtimeReady:false,profileId:null,providerId:null}];fixture.progress=null;});
const echoCard=page.getByRole('article',{name:'Echo Vision fixture'});await echoCard.waitFor();
const pending=await page.evaluate(async()=>{const {TestAugment}=await import('/assets/App-kNA9sRUP.js');return TestAugment({models:[]}).models.find(m=>m.id==='hf-'+'8'.repeat(24));});
record('an imported text model waits for verification and a real chat profile',pending.memoryMode==='echo'&&!pending.selectable);
await echoCard.getByRole('button',{name:'Prepare and use ECHO',exact:true}).click();
await page.waitForFunction(()=>fixture.progress?.id==='hf-'+'8'.repeat(24));
await page.evaluate(()=>{fixture.catalog[0].runtimeReady=true;fixture.catalog[0].runtimePreparation={contextTokens:8192,runtimeReady:true,operatingMode:'echo'};fixture.progress={...fixture.progress,status:'ready',stage:'ready'};});
await page.waitForFunction(()=>window.selected&&globalThis.__opencoreHubEchoProfiles?.has(window.selected));
const echoSelection=await page.evaluate(async()=>{const {TestAugment,TestProfile,TestProfiles}=await import('/assets/App-kNA9sRUP.js');const model=TestAugment({models:[]}).models.find(m=>m.id==='hf-'+'8'.repeat(24)),profile=TestProfile(model);const options=TestProfiles([profile,{id:window.selected,label:'provider fixture'}],window.selected);return {memoryMode:model.memoryMode,category:model.category,selectable:model.selectable,pickerId:profile.id,selected:window.selected,pickerMatches:options.filter(item=>item.id===window.selected).length};});
record('a multimodal text model keeps its category and selects its registered ECHO chat profile',echoSelection.memoryMode==='echo'&&echoSelection.category==='omni'&&echoSelection.selectable&&echoSelection.pickerId===echoSelection.selected&&echoSelection.pickerMatches===1);
await page.evaluate(()=>{fixture.catalog=fixture.variants.map(v=>({...v,status:'not-installed',runtimeReady:false,profileId:null,providerId:null,familyId:'publisher-flint',familyLabel:'Flint 40B A2.5B',nativeModelIds:['flint'],repository:v.quantization==='Q8_0'?'publisher/flint-other-quants':v.repository}));fixture.catalog.push({...fixture.catalog[0],id:'hf-'+'3'.repeat(24),familyId:'publisher-raon-1-mini',familyLabel:'Raon 1 mini',repository:'KRAFTON/Raon-1-mini-preview-gguf',nativeModelIds:['raon-1-mini']});});
await page.getByRole('heading',{name:'Flint 40B A2.5B',exact:true}).waitFor();await page.getByRole('heading',{name:'Raon 1 mini',exact:true}).waitFor();
record('publisher quantizations from multiple repositories share two family cards',await page.getByRole('article').count()===2&&await page.getByLabel('Quantization for fixture/tiny-model').locator('option').count()===2);
record('managed families replace their duplicate native catalog entries',await page.evaluate(async()=>{const{TestAugment}=await import('/assets/App-kNA9sRUP.js');const result=TestAugment({models:[{id:'flint'},{id:'raon-1-mini'},{id:'unrelated'}]});return result.models.length===4&&!result.models.some(v=>v.id==='flint'||v.id==='raon-1-mini')&&result.models.some(v=>v.id==='unrelated');}));
await page.getByRole('article',{name:'Flint 40B A2.5B',exact:true}).getByRole('button',{name:'Install',exact:true}).click();await page.getByRole('button',{name:'Installing…',exact:true}).waitFor();
record('another publisher model cannot install during the active download',await page.getByRole('article',{name:'Raon 1 mini',exact:true}).getByRole('button',{name:'Install',exact:true}).isDisabled());
await page.evaluate(()=>{fixture.progress={...fixture.progress,stage:'verifying-echo'};});await page.waitForTimeout(1400);
record('ECHO verification remains visible in the shared preparation progress',await page.locator('.model-install-progress').first().locator('progress').getAttribute('value')===null);
await page.locator('.model-install-progress').first().getByRole('button',{name:'Pause installation',exact:true}).click();
const planCount=await page.evaluate(()=>fixture.calls.filter(c=>c.route==='/plan').length);
await page.evaluate(()=>{fixture.progress=null;fixture.catalog=['Q2_K','Q3_K_M','Q4_K_M','Q5_K_M','Q6_K'].map((q,j)=>({...fixture.variants[0],id:'hf-'+String(j+4).repeat(24),quantization:q,familyId:'builtin-fixture',familyLabel:'Preset checkpoint',nativeModelIds:['native-existing'],status:'not-installed',runtimeReady:false}));});
const preset=page.getByRole('article',{name:'Preset checkpoint',exact:true});await preset.waitFor();
record('five preset choices are ready on a built-in card without repository inspection',await preset.getByRole('combobox',{name:/^Quantization for /}).locator('option').count()===5&&await page.evaluate(()=>fixture.calls.filter(c=>c.route==='/plan').length)===planCount);
record('there are no community search controls on model cards or the importer',await page.getByRole('button',{name:/Find.*quantization/}).count()===0&&await page.getByRole('checkbox',{name:/community/i}).count()===0);
record('the separate importer inspects only the entered repository',await page.evaluate(()=>fixture.calls.filter(c=>c.route==='/plan').every(c=>c.body.repository==='fixture/tiny-model'&&!c.body.includeCommunity)));
await preset.getByRole('combobox',{name:/^Quantization for /}).selectOption('hf-'+'6'.repeat(24));await preset.getByRole('button',{name:'Install',exact:true}).click();
record('a preset quant installs directly without Add or Check repository',await page.evaluate(()=>fixture.calls.filter(c=>c.route==='/install').at(-1).body.id==='hf-'+'6'.repeat(24)&&fixture.calls.filter(c=>c.route==='/plan').length)===planCount);
await page.locator('.model-install-progress').first().getByRole('button',{name:'Pause installation',exact:true}).click();
await page.evaluate(async()=>{fixture.progress=null;fixture.nativeModels=[{id:'native-existing',label:'Existing Q4 profile',precision:'Q4_K_M',memoryMode:'native',category:'text',contextTokens:8192,installed:true,selectable:true,runtimeReady:true,totalBytes:100}];const {TestInvoke}=await import('/assets/App-kNA9sRUP.js');const library=await TestInvoke('list_model_library',{},()=>window.__TAURI_INTERNALS__.invoke('list_model_library'));window.dispatchEvent(new CustomEvent('opencore-model-library-changed',{detail:library}));});
try{await preset.locator('option[value="native-existing"]').waitFor({state:'attached',timeout:5000});}catch(error){console.log('Native preservation state',await page.evaluate(async()=>{const {TestAugment}=await import('/assets/App-kNA9sRUP.js');return {native:fixture.nativeModels,augmented:TestAugment({models:fixture.nativeModels}).models.map(model=>({id:model.id,variantOf:model.variantOf,installed:model.installed})),calls:fixture.calls.filter(call=>call.command==='list_model_library').length};}));throw error;}
record('an existing installed native profile remains in the same card without a duplicate Q4 choice',await preset.getByRole('combobox',{name:/^Quantization for /}).locator('option').count()===5&&await preset.locator('option[value="native-existing"]').innerText().then(t=>t.includes('Installed')));
await preset.getByRole('combobox',{name:/^Quantization for /}).selectOption('native-existing');const providersBefore=await page.evaluate(()=>fixture.calls.filter(c=>c.command==='api_provider_save').length);await preset.getByRole('button',{name:'Use model',exact:true}).click();
record('existing native selection preserves its profile and does not create a replacement API provider',await page.evaluate(()=>window.selected==='native-existing'&&fixture.calls.filter(c=>c.command==='api_provider_save').length)===providersBefore);
await page.evaluate(()=>fixture.nativeExternal=true);await preset.getByRole('button',{name:'Uninstall',exact:true}).click();
record('native removal uses the original shared-file and external-checkpoint review',await page.getByRole('dialog').getByRole('button',{name:'Uninstall model',exact:true}).isDisabled()&&await page.getByText('1 shared files will be kept',{exact:true}).isVisible()&&await page.getByText('I also want to remove these existing checkpoint files.',{exact:true}).isVisible());
await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
record('cancelling native removal does not uninstall the existing model',await page.evaluate(()=>!fixture.calls.some(c=>c.command==='uninstall_model')));
await page.evaluate(()=>fixture.nativeExternal=false);await preset.getByRole('button',{name:'Uninstall',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Uninstall model',exact:true}).click();
record('native removal retains the backend confirmation token and returned scope',await page.evaluate(()=>fixture.calls.some(c=>c.command==='uninstall_model'&&c.args.confirmationToken==='verified-native-removal-plan'&&c.args.scope==='verified-native-scope')&&fixture.calls.filter(c=>c.command==='model_removal_plan').every(c=>!c.args.scope)));
await page.evaluate(async()=>{fixture.catalog.forEach(entry=>entry.nativeModelIds.push('native-extra'));fixture.nativeModels=[{id:'native-extra',label:'Original Q8 option',precision:'Q8_0',memoryMode:'native',category:'text',contextTokens:8192,installed:false,selectable:true,runtimeReady:true,installable:true,totalBytes:200}];const {TestInvoke}=await import('/assets/App-kNA9sRUP.js');const library=await TestInvoke('list_model_library',{},()=>window.__TAURI_INTERNALS__.invoke('list_model_library'));window.dispatchEvent(new CustomEvent('opencore-model-library-changed',{detail:library}));});
await preset.locator('option[value="native-extra"]').waitFor({state:'attached'});await preset.getByRole('combobox',{name:/^Quantization for /}).selectOption('native-extra');
record('an original native quant outside the five presets remains available to install',await preset.getByRole('combobox',{name:/^Quantization for /}).locator('option').count()===6&&await preset.getByRole('button',{name:'Install',exact:true}).isEnabled());
const hubDownloadsBefore=await page.evaluate(()=>fixture.calls.filter(call=>call.route==='/install').length);await preset.getByRole('button',{name:'Install',exact:true}).click();
record('original native quant installation keeps its native backend',await page.evaluate(()=>fixture.calls.some(call=>call.command==='install_model'&&call.args.id==='native-extra')&&fixture.calls.filter(call=>call.route==='/install').length)===hubDownloadsBefore);
await page.evaluate(async()=>{
  fixture.progress=null;
  fixture.nativeModels=[
    {id:'moss-image-sft-int4-convrot',label:'MOSS INT4',precision:'INT4 ConvRot',backend:'comfyui',category:'image',installed:false,installable:true,runtimeReady:true,totalBytes:11000000000},
    {id:'moss-image-sft-int8-convrot',label:'MOSS INT8',precision:'INT8 ConvRot',backend:'comfyui',category:'image',installed:true,installable:true,runtimeReady:true,totalBytes:13000000000},
    {id:'qwen-image-21',label:'Qwen Original BF16',sourceUrl:'https://huggingface.co/Qwen/Qwen-Image-2.1',precision:'BF16',backend:'diffusers',category:'image',installed:true,installable:true,runtimeReady:true,totalBytes:44000000000},
    {id:'qwen-image-21-uc',label:'Qwen Uncensored Q4',precision:'Q4_K_M',backend:'comfyui',category:'image',installed:true,installable:true,runtimeReady:true,totalBytes:14000000000},
    {id:'qwen-image-21-uc-nvfp4',label:'Qwen Uncensored NVFP4',precision:'NVFP4',backend:'comfyui',category:'image',installed:false,installable:true,runtimeReady:true,totalBytes:12000000000,variantOf:'qwen-image-21-uc'},
    {id:'ltx-25-distilled-nvfp4',label:'LTX 2.5 Distilled NVFP4',precision:'NVFP4',backend:'external',category:'video',installed:true,installable:true,runtimeReady:false,totalBytes:17000000000}
  ];
  fixture.catalog=[
    {id:'hf-'+'a'.repeat(24),familyId:'moss-lora-fixture',familyLabel:'MOSS Image NSFW LoRA',repository:'axiomofmind/Moss-image-nsfw-uncensored-lora',baseRepository:'OpenMOSS-Team/MOSS-Image-SFT',category:'image',packageKind:'adapter',format:'lora',variantKey:'lora:MOSS-Image-NSFW-Uncensored-LoRA-ComfyUI.safetensors',quantization:'LoRA · ComfyUI',status:'installed',installable:true,bytes:74379592,files:[{role:'model',bytes:74379592,filename:'MOSS-Image-NSFW-Uncensored-LoRA-ComfyUI.safetensors'}],installReceipt:{files:[{role:'model',localPath:'C:/example/verified.safetensors'}]},runtime:{adapter:null}},
    {id:'hf-'+'b'.repeat(24),familyId:'ltx-lora-fixture',familyLabel:'LTX video LoRA',repository:'Muapi/ltx-2-2.3-i2v-nsfw-furry-multi-purpose-sex-lora',baseRepository:'Lightricks/LTX-Video',category:'video',packageKind:'adapter',format:'lora',quantization:'LoRA · Diffusers',status:'installed',installable:true,bytes:5000000,files:[{role:'model',bytes:5000000,filename:'video_lora.safetensors'}],runtime:{adapter:null}},
    {id:'hf-'+'c'.repeat(24),familyId:'qwen-lora-fixture',familyLabel:'Qwen Image 2.1 LoRA',repository:'f23gg/NSFW-LORA-Qwen-Image-2.1',baseRepository:'Qwen/Qwen-Image-2.1',category:'image',packageKind:'adapter',format:'lora',variantKey:'lora:NSFW Qwen Lora.safetensors',quantization:'LoRA',status:'installed',installable:true,bytes:159436456,files:[{role:'model',bytes:159436456,filename:'NSFW Qwen Lora.safetensors'}],installReceipt:{files:[{role:'model',localPath:'C:/example/qwen-lora.safetensors'}]},runtime:{adapter:null}}
  ];
  const {TestInvoke}=await import('/assets/App-kNA9sRUP.js');
  const library=await TestInvoke('list_model_library',{},()=>window.__TAURI_INTERNALS__.invoke('list_model_library'));
  window.dispatchEvent(new CustomEvent('opencore-model-library-changed',{detail:library}));
});
await page.getByRole('article',{name:'MOSS Image NSFW LoRA'}).waitFor({timeout:7000});
const mossCard=page.getByRole('article',{name:'MOSS Image NSFW LoRA'}),ltxCard=page.getByRole('article',{name:'LTX video LoRA'});
record('LoRA card shows a separate compatible base and quantization menu',await mossCard.getByLabel('Base model for axiomofmind/Moss-image-nsfw-uncensored-lora').locator('option').count()===2);
record('installed quantization is offered first',await mossCard.getByLabel('Base model for axiomofmind/Moss-image-nsfw-uncensored-lora').inputValue()==='moss-image-sft-int8-convrot');
record('installed base reuses its weights without another download',await mossCard.getByText(/Base weights already downloaded/).isVisible());
await mossCard.getByRole('button',{name:'Connect to installed model'}).click();
record('connecting preserves the installed quantization without downloading it',await mossCard.getByText(/Connected to: MOSS INT8/).isVisible()&&await page.evaluate(()=>JSON.parse(localStorage.getItem('opencore-lora-base-pairings-v1'))['hf-'+'a'.repeat(24)]==='moss-image-sft-int8-convrot'));
record('connected INT8 base enables a LoRA generation prompt',await mossCard.getByLabel('Image prompt for selected LoRA').isVisible());
record('LTX LoRA presents publisher base discovery without false ready button',await ltxCard.getByRole('button',{name:'Browse other base variants'}).isEnabled()&&await ltxCard.getByRole('button',{name:'Generate with this LoRA and base'}).count()===0);
await mossCard.getByLabel('Image prompt for selected LoRA').fill('A safe photo of a mountain valley');
await mossCard.getByRole('button',{name:'Generate with this LoRA and base'}).click();
await mossCard.getByRole('alert').getByText(/The image runtime could not start preparing/).waitFor();
record('LoRA generation fails closed when the base runtime lacks verified dependencies',await page.evaluate(()=>!fixture.calls.some(call=>call.command==='submit_studio_job')));
await page.evaluate(()=>{fixture.runtimeReceipts=[{targetId:'moss-image-sft-int8-convrot',dependenciesVerified:true,inferenceVerified:true,python:'C:/OpenCore/runtime/python.exe',runner:'C:/OpenCore/studio/asset_worker.py',sourceDir:'C:/OpenCore/runtime/sources/comfy'}];});
await mossCard.getByRole('button',{name:'Generate with this LoRA and base'}).click();
await page.waitForFunction(()=>fixture.calls.some(call=>call.command==='submit_studio_job'));
record('installed LoRA is submitted with the chosen base, native ComfyUI path and strength',await page.evaluate(()=>{
  const config=fixture.calls.find(call=>call.command==='configure_studio_runtime')?.args.runtime;
  const request=fixture.calls.find(call=>call.command==='submit_studio_job')?.args.request;
  return config?.modelId==='moss-image-sft-int8-convrot'&&config.runner.endsWith('asset_worker.py')&&config.sourceDir.endsWith('comfy')&&request?.modelId==='moss-image-sft-int8-convrot'&&request.settings.loraStrength===0.8&&request.settings.loraPath==='C:/example/verified.safetensors'&&request.prompt.startsWith('moss_xvstyle');
}));
const qwenCard=page.getByRole('article',{name:'Qwen Image 2.1 LoRA'});
await qwenCard.waitFor();
record('Qwen offers existing original and uncensored variants including NVFP4',await qwenCard.getByLabel('Base model for f23gg/NSFW-LORA-Qwen-Image-2.1').locator('option').count()===3);
record('Qwen installs nothing when connecting to existing original checkpoint',await qwenCard.getByLabel('Base model for f23gg/NSFW-LORA-Qwen-Image-2.1').inputValue()==='qwen-image-21');
const downloadsBefore=await page.evaluate(()=>fixture.calls.filter(x=>x.command==='install_model').length);
await qwenCard.getByRole('button',{name:'Connect to installed model'}).click();
record('Qwen Diffusers runtime can be selected for an exact publisher base',await qwenCard.getByLabel('Image prompt for selected LoRA').isVisible()&&await page.evaluate(n=>fixture.calls.filter(x=>x.command==='install_model').length===n,downloadsBefore));
await qwenCard.getByLabel('Image prompt for selected LoRA').fill('A landscape at sunrise');
await qwenCard.getByRole('button',{name:'Generate with this LoRA and base'}).click();
await qwenCard.getByRole('alert').getByText(/The image runtime could not start preparing/).waitFor();
await page.evaluate(()=>{fixture.runtimeReceipts.push({targetId:'qwen-image-21',dependenciesVerified:true,inferenceVerified:true,python:'C:/OpenCore/runtime/qwen-python.exe'});});
await qwenCard.getByRole('button',{name:'Generate with this LoRA and base'}).click();
await page.waitForFunction(()=>fixture.calls.filter(call=>call.command==='submit_studio_job').length===2);
record('Qwen LoRA submits exact Diffusers base and adapter path',await page.evaluate(()=>{
  const last=fixture.calls.filter(x=>x.command==='submit_studio_job').at(-1).args.request;
  const config=fixture.calls.filter(x=>x.command==='configure_studio_runtime').at(-1).args.runtime;
  return last.modelId==='qwen-image-21'&&last.settings.loraPath==='C:/example/qwen-lora.safetensors'&&last.prompt==='A landscape at sunrise'&&config.modelId==='qwen-image-21'&&!config.runner;
}));
record('LTX 2.5 remains experimental, cannot claim a working video runtime',await ltxCard.getByLabel('Base model for Muapi/ltx-2-2.3-i2v-nsfw-furry-multi-purpose-sex-lora').locator('option').count()>=1&&await ltxCard.getByRole('button',{name:'Generate with this LoRA and base'}).count()===0&&await ltxCard.getByRole('button',{name:'Inspect LTX 2.5 (experimental)'}).isVisible());
record('Settings runtime panels render from the catalog asset',await page.getByRole('region',{name:'Model runtimes',exact:true}).count()===1&&await page.getByRole('region',{name:'Install another variant',exact:true}).count()===1);
record('no runtime errors',errors.length===0);await page.screenshot({path:path.join(__dirname,'hub-qa.png'),fullPage:true});
}catch(error){console.log('QA failure',error.message,'errors',errors,'body',(await page.locator('body').innerText()).slice(0,6000));throw error;}finally{await browser.close();await new Promise(r=>server.close(r));fs.writeFileSync(path.join(__dirname,'hub-qa.json'),JSON.stringify({results,errors},null,2));}console.log(JSON.stringify(results,null,2));if(results.some(r=>!r.pass))process.exitCode=1;})().catch(e=>{console.error(e);process.exitCode=1;server.close();});
