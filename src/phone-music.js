export function PhoneMusic({R,i,request,model}){
const [style,setStyle]=R.useState(""),[lyrics,setLyrics]=R.useState(""),[title,setTitle]=R.useState("");
const [status,setStatus]=R.useState(null),[files,setFiles]=R.useState(null),[error,setError]=R.useState(""),[busy,setBusy]=R.useState(false),[audio,setAudio]=R.useState("");
R.useEffect(()=>{
  let active=true;
  const refresh=()=>request("/studio-music/status").then(value=>{if(active)setStatus(value)}).catch(reason=>{if(active)setError(reason.message)});
  refresh();const timer=setInterval(refresh,3000);
  return()=>{active=false;clearInterval(timer)};
},[request]);
R.useEffect(()=>()=>{if(audio)URL.revokeObjectURL(audio)},[audio]);
async function act(work){setBusy(true);setError("");try{await work()}catch(reason){setError(reason.message)}finally{setBusy(false)}}
return i.jsxs("section",{className:"audio-card","aria-label":"Music generation on PC",children:[
i.jsx("h2",{children:"Generate on your PC"}),model&&!["yue2","yue2-rs-ftw-4-6b"].includes(model)&&i.jsx("p",{children:"This model uses its own runtime. Open its model card for setup and generation."}),
i.jsx("button",{disabled:busy,onClick:()=>act(async()=>setFiles(files?null:await request("/studio-music/history"))),children:files?"Close songs folder":"Open songs folder"}),
files&&i.jsxs("section",{"aria-label":"Songs saved on PC",children:[
i.jsx("h3",{children:"Songs saved on PC"}),
!files.length&&i.jsx("p",{children:"No saved songs yet."}),
...files.map(song=>i.jsxs("div",{children:[
 i.jsx("strong",{children:song.settings?.title||song.run}),
 ...(song.takes||[]).filter(take=>take.seconds).map((take,index)=>i.jsx("button",{disabled:busy,onClick:()=>act(async()=>{
 const data=await request("/studio-music/audio",{run:song.run,take:take.dir});
 setAudio(URL.createObjectURL(new Blob([Uint8Array.from(atob(data.audio),char=>char.charCodeAt(0))],{type:"audio/flac"})));
 }),children:"Play take "+(index+1)},take.dir))
]},song.run))]}),
i.jsx("input",{value:title,placeholder:"Song title",onChange:e=>setTitle(e.target.value),"aria-label":"Song title"}),
i.jsx("textarea",{value:style,placeholder:"Describe the sound",onChange:e=>setStyle(e.target.value),"aria-label":"Song style"}),
i.jsx("textarea",{value:lyrics,placeholder:"Lyrics (optional)",onChange:e=>setLyrics(e.target.value),"aria-label":"Lyrics"}),
i.jsx("button",{disabled:busy||status?.worker_active||!["yue2","yue2-rs-ftw-4-6b"].includes(model)||!style.trim(),onClick:()=>act(async()=>{
 const job=await request("/studio-music/generate",{title,style,lyrics:lyrics.trim()||"[Instrumental]",instrumental:!lyrics.trim(),model_id:model});
 setAudio("");setStatus({run:job.run,worker_active:true,stage:"Starting"});
}),children:"Generate on PC"}),
status?.worker_active&&i.jsx("button",{disabled:busy,onClick:()=>act(()=>request("/studio-music/cancel",{expectedRun:status.run})),children:"Cancel"}),
status?.stage&&i.jsx("p",{role:"status",children:status.stage}),
(error||status?.error)&&i.jsx("p",{role:"alert",children:error||status.error}),
...(status?.results||[]).map((take,index)=>i.jsx("button",{disabled:busy,onClick:()=>act(async()=>{
 const data=await request("/studio-music/audio",{run:status.run,take:take.dir});
 setAudio(URL.createObjectURL(new Blob([Uint8Array.from(atob(data.audio),char=>char.charCodeAt(0))],{type:"audio/flac"})));
}),children:"Play take "+(index+1)},take.dir)),
audio&&i.jsx("audio",{src:audio,controls:true,preload:"metadata"})
]})};

export function AcePhone({R,i,request}){
const [prompt,setPrompt]=R.useState(""),[lyrics,setLyrics]=R.useState(""),[precision,setPrecision]=R.useState("int8");
const [status,setStatus]=R.useState(null),[song,setSong]=R.useState(null),[error,setError]=R.useState("");
const [busy,setBusy]=R.useState(false),[audio,setAudio]=R.useState(""),[library,setLibrary]=R.useState([]);
R.useEffect(()=>{let active=true;
 const poll=async()=>{try{
  const info=await request("/ace-music/info");if(active)setStatus(info);
  if(song?.id){const current=await request("/ace-music/song",{id:song.id});if(active)setSong(current)}
 }catch{if(active)setStatus(null)}};
 poll();const timer=setInterval(poll,3000);return()=>{active=false;clearInterval(timer)};
},[request,song?.id]);
R.useEffect(()=>()=>{if(audio)URL.revokeObjectURL(audio)},[audio]);
async function act(fn){setBusy(true);setError("");try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
function playback(id){return act(async()=>{
 const result=await request("/ace-music/play",{id});
 setAudio(URL.createObjectURL(new Blob([Uint8Array.from(atob(result.audio),c=>c.charCodeAt(0))],{type:"audio/mpeg"})));
})}
return i.jsxs("section",{className:"audio-card","aria-label":"ACE Music on PC",children:[
i.jsx("h2",{children:"ACE Music V1 Flash"}),
i.jsxs("label",{children:["Precision ",i.jsx("select",{value:precision,onChange:e=>setPrecision(e.target.value),children:["int4","int8","bf16","fp8","mxfp8"].map(v=>i.jsx("option",{value:v,children:v.toUpperCase()},v))})]}),
i.jsx("button",{disabled:busy,onClick:()=>act(()=>request("/ace-music/open",{precision})),children:"Start ACE Music on PC"}),
status&&i.jsx("p",{role:"status",children:"PC model: "+(status.flash_precision||precision)+" · "+(status.readiness||"starting")}),
i.jsx("textarea",{value:prompt,placeholder:"Describe your song",onChange:e=>setPrompt(e.target.value),"aria-label":"ACE song description"}),
i.jsx("textarea",{value:lyrics,placeholder:"Lyrics (optional)",onChange:e=>setLyrics(e.target.value),"aria-label":"ACE lyrics"}),
i.jsx("button",{disabled:busy||!prompt.trim()||status?.readiness!=="ready",onClick:()=>act(async()=>{
 setSong(await request("/ace-music/generate",{caption:prompt,lyrics}));setAudio("");
}),children:"Generate on PC"}),
song&&i.jsx("p",{role:"status",children:song.status}),
song&&i.jsx("button",{disabled:busy,onClick:()=>playback(song.id),children:"Play result"}),
song&&i.jsx("button",{disabled:busy,onClick:()=>act(()=>request("/ace-music/stop",{id:song.id})),children:"Stop song"}),
i.jsx("button",{disabled:busy||!status,onClick:()=>act(async()=>setLibrary((await request("/ace-music/library")).sessions||[])),children:"Show saved songs"}),
...library.map(item=>i.jsx("button",{disabled:busy,onClick:()=>playback(item.id),children:item.title||"Play saved song"},item.id)),
audio&&i.jsx("audio",{src:audio,controls:true,preload:"metadata"}),
error&&i.jsx("p",{role:"alert",children:error})
]})};

