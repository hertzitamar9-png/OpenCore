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
i.jsx("h2",{children:"Generate on your PC"}),model&&!["yue2","yue2-rs-ftw-4-6b","ace-music"].includes(model)&&i.jsx("p",{children:"This model uses its own runtime. Open its model card for setup and generation."}),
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
i.jsx("button",{disabled:busy||status?.worker_active||!["yue2","yue2-rs-ftw-4-6b","ace-music"].includes(model)||!style.trim(),onClick:()=>act(async()=>{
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
