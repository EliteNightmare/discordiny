import {useEffect,useRef,useState,type ClipboardEvent,type FormEvent} from "react";
import TopBar from "../components/TopBar";
import "./BetaPatchnotes.css";

type PatchMessage={id:number;message:string;createdAt:string;images:string[]};
type Page={canPost:boolean;messages:PatchMessage[];nextBefore:number|null};
const endpoint="/api/beta/patchnotes/messages";
const imageTypes=new Set(["image/png","image/jpeg","image/webp","image/gif"]);
const MAX_IMAGES=4,MAX_BYTES=5*1024*1024;

function AttachmentPreview({file,onRemove,disabled}:{file:File;onRemove:()=>void;disabled:boolean}){
  const [url,setUrl]=useState("");
  useEffect(()=>{const objectUrl=URL.createObjectURL(file);setUrl(objectUrl);return()=>URL.revokeObjectURL(objectUrl);},[file]);
  return <div className="beta-patch-attachment">{url&&<img src={url} alt={file.name||"Pasted image"}/>}<button type="button" onClick={onRemove} disabled={disabled} aria-label="Remove attachment">×</button></div>;
}
export default function BetaPatchnotes(){
  const [messages,setMessages]=useState<PatchMessage[]>([]);
  const [owner,setOwner]=useState(false),[loading,setLoading]=useState(true),[loadingOlder,setLoadingOlder]=useState(false);
  const [nextBefore,setNextBefore]=useState<number|null>(null);
  const [text,setText]=useState(""),[files,setFiles]=useState<File[]>([]);
  const [posting,setPosting]=useState(false),[deleting,setDeleting]=useState<number|null>(null),[error,setError]=useState("");
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    const controller=new AbortController();
    fetch(endpoint,{cache:"no-store",credentials:"include",signal:controller.signal}).then(async res=>{
      if(!res.ok)throw Error("Unable to load Beta patch notes.");
      const page=await res.json() as Page;
      if(!controller.signal.aborted){setOwner(page.canPost);setMessages(page.messages);setNextBefore(page.nextBefore);}
    }).catch(()=>{if(!controller.signal.aborted)setError("Unable to load Beta patch notes.");}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[]);
  function attach(incoming:File[]){
    if(posting)return;
    const issues:string[]=[];
    const next=[...files];
    for(const file of incoming){
      if(!imageTypes.has(file.type)||file.size>MAX_BYTES){issues.push("Use PNG, JPEG, WebP or GIF images up to 5 MB each.");continue;}
      if(next.length>=MAX_IMAGES){issues.push("A message can contain up to four images.");break;}
      next.push(file);
    }
    setFiles(next);setError(issues[0]??"");
  }
  function paste(event:ClipboardEvent<HTMLElement>){
    const images=Array.from(event.clipboardData.items).filter(item=>item.kind==="file"&&item.type.startsWith("image/")).map(item=>item.getAsFile()).filter((file):file is File=>!!file);
    if(!images.length)return;
    if(!event.clipboardData.getData("text/plain"))event.preventDefault();
    attach(images);
  }
  async function publish(event:FormEvent){
    event.preventDefault();
    if(!owner||posting||(!text.trim()&&!files.length))return;
    setPosting(true);setError("");
    try{
      const payload=new FormData();payload.set("message",text);
      files.forEach(file=>payload.append("images",file,file.name||"pasted-image.png"));
      const res=await fetch(endpoint,{method:"POST",body:payload,credentials:"include"});
      const result=await res.json() as {message?:PatchMessage;error?:string};
      if(!res.ok||!result.message)throw Error(result.error??"Unable to post update.");
      setMessages(previous=>[result.message!,...previous]);setText("");setFiles([]);
    }catch(e){setError(e instanceof Error?e.message:"Unable to publish update.");}
    finally{setPosting(false);}
  }
  async function older(){
    if(nextBefore===null||loadingOlder)return;
    setLoadingOlder(true);setError("");
    try{
      const res=await fetch(endpoint+"?before="+nextBefore,{cache:"no-store",credentials:"include"});
      if(!res.ok)throw Error("Unable to load older messages.");
      const page=await res.json() as Page;
      setMessages(previous=>[...previous,...page.messages.filter(message=>!previous.some(p=>p.id===message.id))]);setNextBefore(page.nextBefore);setOwner(page.canPost);
    }catch(e){setError(e instanceof Error?e.message:"Unable to load older messages.");}
    finally{setLoadingOlder(false);}
  }
  async function remove(id:number){
    if(!owner||deleting!==null||!window.confirm("Delete this Beta patch note and its images?"))return;
    setDeleting(id);setError("");
    try{
      const res=await fetch(endpoint+"/"+id,{method:"DELETE",credentials:"include"});
      if(!res.ok)throw Error("Unable to delete message.");
      setMessages(previous=>previous.filter(message=>message.id!==id));
    }catch(e){setError(e instanceof Error?e.message:"Unable to delete message.");}
    finally{setDeleting(null);}
  }
  return <div className="beta-patch-page"><TopBar/><main className="beta-patch-shell">
    <header className="beta-patch-heading"><h1>Beta Patch Notes</h1><p>Latest changes and fixes to the Beta.</p></header>
    {owner&&<form className="beta-patch-composer" onSubmit={publish} onPaste={paste}>
      <label htmlFor="beta-patch-message">Post an update</label>
      <textarea id="beta-patch-message" rows={4} maxLength={8000} value={text} disabled={posting} placeholder="Share what changed… Paste a screenshot directly into this box." onChange={event=>setText(event.target.value)}/>
      {!!files.length&&<div className="beta-patch-attachments">{files.map((file,index)=><AttachmentPreview key={file.name+":"+file.lastModified+":"+index} file={file} disabled={posting} onRemove={()=>setFiles(previous=>previous.filter((_,i)=>i!==index))}/>)}</div>}
      <div className="beta-patch-actions"><input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onChange={event=>{attach(Array.from(event.target.files??[]));event.target.value="";}}/>
        <button type="button" disabled={posting||files.length>=MAX_IMAGES} onClick={()=>input.current?.click()}>Attach images</button><small>{files.length}/{MAX_IMAGES} images · 5 MB each</small>
        <button type="submit" className="beta-patch-send" disabled={posting||(!text.trim()&&!files.length)}>{posting?"Posting…":"Post update"}</button></div>
    </form>}
    {error&&<p role="alert" className="beta-patch-error">{error}</p>}
    <section className="beta-patch-feed" aria-label="Beta update messages">
      {loading?<p>Loading updates…</p>:messages.length===0&&!error?<p>No Beta updates yet.</p>:messages.map(message=><article key={message.id} className="beta-patch-message">
        <header><span className="beta-patch-author">Discordiny</span><time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"})}</time>{owner&&<button type="button" disabled={deleting!==null} onClick={()=>void remove(message.id)} aria-label="Delete update">{deleting===message.id?"Deleting…":"Delete"}</button>}</header>
        {message.message&&<p>{message.message}</p>}
        {!!message.images.length&&<div className={`beta-patch-images${message.images.length===1?" beta-patch-single":""}`}>{message.images.map((image,index)=><a href={image} key={image} target="_blank" rel="noopener noreferrer" aria-label={`Open attached image ${index+1}`}><img src={image} alt={`Patch note attachment ${index+1}`} loading="lazy"/></a>)}</div>}
      </article>)}
    </section>
    {nextBefore!==null&&<button type="button" className="beta-patch-older" disabled={loadingOlder} onClick={()=>void older()}>{loadingOlder?"Loading…":"Load older updates"}</button>}
  </main></div>;
}
