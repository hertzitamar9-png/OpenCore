// Music Studio: the start card always offers the next step instead of a disabled button.
// The YuE2 download moves from between the header and the card into the card itself.
// When the YuE2 Studio runtime is missing, the card installs it through the hf_bridge
// (/music-runtime/*): one button, live progress, cancel, and honest errors.
const RUNTIME_STATE='const[$mr,$setMr]=p.useState(null),[$mrBusy,$setMrBusy]=p.useState(!1);'
  +'p.useEffect(()=>{if(n&&n.running)return;let $live=!0;'
  +'const $poll=async()=>{try{const v=await $hubRequest("/music-runtime/status");if(!$live)return;$setMr(v);if(v.installed&&!v.busy&&!n?.installed)m()}catch{}};'
  +'$poll();const $timer=setInterval(()=>void $poll(),$mr&&$mr.busy?1e3:5e3);return()=>{$live=!1;clearInterval($timer)}},[n&&n.running,$mr&&$mr.busy]);'
  +'const $mrStart=async()=>{$setMrBusy(!0),l("");try{$setMr(await $hubRequest("/music-runtime/install",{}))}catch(g){l(g instanceof Error?g.message:String(g))}finally{$setMrBusy(!1)}};'
  +'const $mrWeights=model=>{a(!0),l(""),cd(model.id).then(()=>e("Downloading "+model.label+". Progress appears in Models.")).catch(g=>l(String(g))).finally(()=>a(!1))};'
  +'const $mrCancel=async()=>{try{$setMr(await $hubRequest("/music-runtime/cancel",{}))}catch(g){l(g instanceof Error?g.message:String(g))}};';
// The card's text and controls live in the model-catalog asset (it has spare room in its
// fixed native slot; the App asset does not). App imports that asset statically, so this
// global exists before Music Studio renders.
const CATALOG=`
globalThis.__opencoreMusicRuntime={
picker({i,R,request,models,selected,choose,download,r,t,Jl,aceReady,setAceReady}){
const installed=models.filter(item=>item.installed);
if(aceReady)installed.push({id:"ace-music",label:"ACE Music V1 Flash"});
const available=models.filter(item=>!item.installed&&item.installable!==false);
const model=installed.find(item=>item.id===selected)||installed[0];
return i.jsxs("div",{className:"audio-toolbar",style:{padding:"10px 16px",flexShrink:0},children:[
i.jsxs("label",{children:["Song model ",i.jsx("select",{value:model?.id||"",disabled:!model,onChange:event=>choose(event.target.value),"aria-label":"Song model",children:
model?installed.map(item=>i.jsx("option",{value:item.id,children:item.label},item.id)):i.jsx("option",{value:"",children:"No installed song models"})})]}),
i.jsxs("details",{children:[i.jsx("summary",{children:"Install models"}),
i.jsxs("ul",{children:[...available.map(item=>i.jsxs("li",{children:[
i.jsx("span",{children:item.label+(item.downloadBytes>0?" · "+Jl(item.downloadBytes):"")}),
i.jsx("button",{disabled:r||t,onClick:()=>download(item),children:item.externalManaged?"Use existing weights":"Install "+item.label})]},item.id)),
i.jsx(globalThis.__opencoreMusicRuntime.ace,{i,R,request,setAceReady})]})]})]})},
ace({i,R,request,setAceReady}){
const [state,setState]=R.useState(null),[error,setError]=R.useState(""),[starting,setStarting]=R.useState(false),[precision,setPrecision]=R.useState("int8");
R.useEffect(()=>{
 let live=true;
 const refresh=()=>request("/ace-music/status").then(v=>{if(live){setState(v);setAceReady(v.installed===true)}}).catch(e=>{if(live)setError(e.message)});
 refresh();const timer=setInterval(refresh,3000);
 return()=>{live=false;clearInterval(timer)};
},[request]);
async function install(){setStarting(true);setError("");try{setState(await request("/ace-music/install",{precision}))}
catch(e){setError(e.message)}finally{setStarting(false)}}
async function open(){setStarting(true);setError("");try{
 const {url}=await request("/ace-music/open",{precision});
 if(url==="http://127.0.0.1:23765")window.open(url,"_blank","noopener,noreferrer");
}catch(e){setError(e.message)}finally{setStarting(false)}}
return i.jsxs("li",{children:[i.jsx("strong",{children:"ACE Music V1 Flash"})," ",
i.jsx("select",{"aria-label":"ACE Music precision",value:precision,onChange:e=>setPrecision(e.target.value),children:["int4","int8","bf16","fp8","mxfp8"].map(v=>i.jsx("option",{value:v,children:v.toUpperCase()},v))}),
(state?.variants?.find(v=>v.id===precision)?.installed??(precision==="int8"&&state?.installed))?(globalThis.__OPENCORE_MOBILE__?i.jsx("span",{children:"Installed on PC"}):i.jsx("button",{disabled:starting,onClick:open,children:starting?"Starting ACE Music…":"Open ACE Music"})):
i.jsx("button",{type:"button",disabled:starting||state?.busy||!state,onClick:install,children:state?.busy?state.stage:state?.error?"Retry ACE Music installation":"Install ACE Music V1 Flash"}),
(error||state?.error)&&i.jsx("small",{role:"alert",children:error||state.error})]})},

text(mr,n){return mr&&mr.busy?"Installing the YuE2 Studio runtime into "+mr.folder+". You can keep using OpenCore while it works."
:mr&&mr.foreign?mr.folder+" already has a YuE Studio server that OpenCore did not install. OpenCore won’t replace it; remove that folder or point OPENCORE_MUSIC_HOME at an empty folder, then check again."
:mr&&mr.supported===!1?"The music runtime installer currently supports Windows only."
:"Songs are generated by the YuE2 Studio runtime. Install it once into "+(n.folder||"your YuE folder")+"; OpenCore picks the PyTorch build this computer can use."},
weights(o){const{i,Fn,Jl,c,r}=o;return i.jsxs("button",{className:"music-weights-download",disabled:r||o.t,onClick:()=>o.download(c),children:[i.jsx(Fn,{size:17}),o.showStarting&&r?"Starting download…":c.externalManaged?"Use existing YuE2 weights":"Download "+c.label+(c.id==="yue2"?" model":"")+(c.downloadBytes>0?" · "+Jl(c.downloadBytes):"")]})},
downloads(o){return o.models.filter(model=>!model.installed).map(model=>o.i.jsx(o.i.Fragment,{children:this.weights({...o,c:model,showStarting:!0})},model.id))},
controls(o){const{i,Kt,Fn,Jl,mr,c}=o;
if(mr&&mr.busy)return i.jsxs("div",{className:"music-runtime-progress",role:"status","aria-live":"polite",children:[
i.jsx("strong",{children:mr.stage||"Installing the music runtime…"}),
i.jsx("progress",{max:100,value:Math.max(0,Math.min(100,mr.percent||0)),"aria-label":"Music runtime install progress"}),
i.jsx("span",{children:Math.round(mr.percent||0)+"%"+(mr.totalBytes>0?" · "+Jl(mr.downloadedBytes||0)+" of "+Jl(mr.totalBytes):"")+(mr.variantLabel?" · "+mr.variantLabel:"")}),
i.jsx("button",{onClick:o.cancel,children:"Cancel"}),]});
if(mr&&(mr.foreign||mr.supported===!1))return i.jsxs("button",{onClick:o.check,children:[i.jsx(Kt,{size:17}),"Check again"]});
return i.jsxs(i.Fragment,{children:[mr&&mr.status==="failed"&&mr.error&&i.jsx("p",{role:"alert",className:"music-runtime-error",children:mr.error}),
mr&&mr.note&&i.jsx("p",{className:"music-runtime-note",children:mr.note}),
i.jsxs("button",{className:"primary",disabled:o.starting||!mr,onClick:o.start,children:[i.jsx(Fn,{size:17}),o.starting?"Starting install…":mr&&mr.status==="failed"?"Try installing again":"Install music runtime"+(mr&&mr.downloadBytes>0?" · "+Jl(mr.downloadBytes):"")]}),
 ]})}};
`;
const ARGS='{i,Kt,Fn,Jl,c,r,t,models:$songModels,mr:$mr,starting:$mrBusy,start:()=>void $mrStart(),cancel:()=>void $mrCancel(),check:()=>void m(),download:$mrWeights}';
const RUNTIME_TEXT='globalThis.__opencoreMusicRuntime.text($mr,n)';
const RUNTIME_CONTROLS='globalThis.__opencoreMusicRuntime.controls('+ARGS+')';
module.exports=function applyMusicStudio(app,{editFunction,replaceOnce}){
  app=replaceOnce(app,'`API · ${t.slice(4)}`','"Choose a model"');
  return editFunction(app,'Mj',text=>{
    text=replaceOnce(text,'b=p.useRef(!1);','b=p.useRef(!1);const [$songModels,$setSongModels]=p.useState([]),[$song,$setSong]=p.useState("yue2"),[$aceReady,$setAceReady]=p.useState(!1);'+RUNTIME_STATE);
    text=replaceOnce(text,'d((await hi()).models.find(v=>v.id==="yue2"))',
      'const models=(await hi()).models.filter(v=>v.category==="music"||v.id==="yue2"||v.id==="yue2-rs-ftw-4-6b");d(models.find(v=>v.id==="yue2"));$setSongModels(models);$setSong(value=>(value==="ace-music"||models.some(item=>item.installed&&item.id===value))?value:models.find(item=>item.installed)?.id||"")');
    text=replaceOnce(text,'!h&&c&&!c.installed&&i.jsx("button",{disabled:r||t,onClick:()=>{a(!0),cd("yue2").catch(g=>l(String(g))).finally(()=>a(!1))},children:c.externalManaged?"Use existing YuE2 weights":"Download YuE2 model"}),','');
    text=replaceOnce(text,
      'i.jsx("p",{children:n?n.installed?"Open the full YuE2 interface, including generation history and advanced controls.":"Install the YuE2 runtime locally to use this workspace.":"Checking the YuE2 installation…"}),i.jsxs("button",{disabled:r||!(n!=null&&n.installed),onClick:()=>void f(),children:[i.jsx(gi,{size:17}),r?"Starting Music Studio…":"Open Music Studio"]})',
      'i.jsx("p",{children:n?n.installed?"Open the full YuE2 interface, including generation history and advanced controls."'
      +':'+RUNTIME_TEXT+':"Checking the YuE2 installation…"}),'
      +'n&&(!n.installed||$mr?.busy)?'+RUNTIME_CONTROLS
      +':i.jsxs(i.Fragment,{children:[i.jsxs("button",{disabled:r||!n,onClick:()=>void f(),children:[i.jsx(gi,{size:17}),r?"Starting Music Studio…":"Retry Music Studio"]}),'
      +'$mr?.updateAvailable&&i.jsx("button",{disabled:$mrBusy,onClick:()=>void $mrStart(),children:"Update music runtime"}),'
      +']})');
    text=replaceOnce(text,'"aria-label":"Music Studio",children:[','"aria-label":"Music Studio",children:[globalThis.__opencoreMusicRuntime.picker({i,R:p,request:$hubRequest,models:$songModels,selected:$song,choose:$setSong,download:$mrWeights,r,t,Jl,aceReady:$aceReady,setAceReady:$setAceReady}),');
    text=replaceOnce(text,'title:"YuE2 Music Studio",src:n.url','title:"YuE2 Music Studio",src:n.url+($song==="yue2-rs-ftw-4-6b"?"?model=yue2-rs-ftw-4-6b":"")');
    text=replaceOnce(text,'h?i.jsx("iframe",{title:"YuE2 Music Studio"','$song==="ace-music"?i.jsx(globalThis.__opencoreAcePhone,{R:p,i,request:$hubRequest}):h&&globalThis.__OPENCORE_MOBILE__?i.jsx(globalThis.__opencorePhoneMusic,{R:p,i,request:$hubRequest,model:$song}):h?i.jsx("iframe",{title:"YuE2 Music Studio"');
    text=replaceOnce(text,'return i.jsxs("section",{className:`music-studio', 'p.useEffect(()=>{if(n?.installed&&!n.running&&!r&&!t&&$song!=="ace-music"&&!$autoMusic.current){$autoMusic.current=true;void f()}},[n?.installed,n?.running,r,t,$song]);return i.jsxs("section",{className:`music-studio');
    text=replaceOnce(text,'b=p.useRef(!1);','b=p.useRef(!1),$autoMusic=p.useRef(!1);');
    text=replaceOnce(text,'YuE2 · songs, editable scores, and generation controls.','Songs, editable scores, and generation controls.');
    text=replaceOnce(text,'(n==null?void 0:n.installed)&&i.jsxs("button",{onClick:()=>void ls','(n==null?void 0:n.installed)&&!globalThis.__OPENCORE_MOBILE__&&i.jsxs("button",{onClick:()=>void ls');
    return text;
  });
};
module.exports.catalogSource=()=>{
  const fs=require('node:fs'), path=require('node:path');
  const panels=fs.readFileSync(path.join(__dirname,'../src/phone-music.js'),'utf8').replaceAll('export function ','function ');
  return CATALOG+panels+'\nglobalThis.__opencorePhoneMusic=PhoneMusic;globalThis.__opencoreAcePhone=AcePhone;\n';
};
