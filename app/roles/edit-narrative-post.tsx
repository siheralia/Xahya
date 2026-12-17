"use client";
import { useState } from "react";
import { uploadRoleImage } from "@/lib/narrative/media-client";
import { NarrativeWritten } from "./narrative-style";
import type { NarrativeBlock,NarrativeSnapshot } from "@/lib/narrative/core.mjs";
const input="w-full min-w-0 rounded-lg border border-zinc-600 bg-zinc-900 p-2 text-zinc-100";
const btn="rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 disabled:opacity-40";
type TextKind="title"|"text"|"action"|"dialogue"|"thought";
const kinds:TextKind[]=["title","text","action","dialogue","thought"];
const labels=["Título","Texto","Narración","Diálogo","Pensamiento"];
export function EditNarrativePost({body,style,revision,sceneTitle,mediaEnabled,busy,onSave,onCancel}:{revision:string;body:NarrativeBlock[];style:NarrativeSnapshot;sceneTitle?:string;mediaEnabled:boolean;busy:boolean;onSave:(blocks:NarrativeBlock[],revision:string,title?:string)=>void;onCancel:()=>void}){
 const [draft,setDraft]=useState<NarrativeBlock[]>(()=>body.map(b=>({...b})));
 const [title,setTitle]=useState(sceneTitle);
 const [original]=useState(()=>({revision,title:sceneTitle}));
 const [uploading,setUploading]=useState(false),[error,setError]=useState("");
 const flat=draft[0]?.kind==="whatsapp",locked=busy||uploading;
 const replace=(index:number,block:NarrativeBlock)=>setDraft(old=>old.map((b,i)=>i===index?block:b));
 const move=(index:number,delta:number)=>setDraft(old=>{const next=[...old],target=index+delta;if(target<0||target>=old.length)return old;[next[index],next[target]]=[next[target],next[index]];return next});
 async function attach(file:File){
  setUploading(true);setError("");try{const mediaId=await uploadRoleImage(file);setDraft(old=>[...old,{kind:"image",mediaId,text:""}])}catch(e){setError(e instanceof Error?e.message:"No se pudo subir la imagen")}finally{setUploading(false)}
 }
 const count=draft.reduce((n,b)=>n+(b.kind==="image"?0:b.text.length),0);
 const valid=draft.length>0&&count<=30000&&draft.every(b=>b.kind==="image"||b.text.trim())&&(title===undefined||!!title.trim());
 return <section className="space-y-3 rounded-lg border border-zinc-600 bg-zinc-950/90 p-3 text-zinc-100"><h4 className="font-semibold">Editar tu escrito</h4>
 <p className="text-xs text-zinc-400">Se conservarán autor, fecha, comentarios, reacciones y estilo original. Solo se guardan los cambios al pulsar Guardar.</p>
 {title!==undefined&&<label className="block">Título de la historia<input className={input} maxLength={160} value={title} disabled={locked} onChange={e=>setTitle(e.target.value)}/></label>}
 {error&&<p role="alert" className="text-rose-300">{error}</p>}
 {draft.map((b,i)=><div key={i} className="space-y-2 rounded border border-zinc-700 p-2">
 {b.kind==="image"?<><img className="max-h-64 max-w-full rounded" referrerPolicy="no-referrer" src={"/api/roles/media?id="+b.mediaId} alt={b.text||"Imagen adjunta"}/><input className={input} placeholder="Descripción" maxLength={300} disabled={locked} value={b.text} onChange={e=>replace(i,{...b,text:e.target.value})}/></>:b.kind==="whatsapp"?<><label className="block">Texto completo de WhatsApp<textarea className={input+" font-mono whitespace-pre-wrap"} rows={16} maxLength={30000} value={b.text} disabled={locked} onChange={e=>replace(i,{...b,text:e.target.value})}/></label><label><input type="checkbox" checked={b.literal} disabled={locked} onChange={e=>replace(i,{...b,literal:e.target.checked})}/> Mostrar símbolos de formato literalmente</label></>:<><select className={input} aria-label="Tipo de bloque" value={b.kind} disabled={locked} onChange={e=>replace(i,{kind:e.target.value as TextKind,text:b.text})}>{kinds.map((k,j)=><option key={k} value={k}>{labels[j]}</option>)}</select><textarea aria-label="Escrito" className={input} rows={5} value={b.text} disabled={locked} onChange={e=>replace(i,{...b,text:e.target.value})}/></>}
 {b.kind!=="whatsapp"&&<div className="flex flex-wrap gap-2"><button type="button" className={btn} disabled={locked||i<=(flat?1:0)} onClick={()=>move(i,-1)}>↑</button><button type="button" className={btn} disabled={locked||i===draft.length-1} onClick={()=>move(i,1)}>↓</button><button type="button" className={btn} disabled={locked||draft.length===1} onClick={()=>setDraft(old=>old.filter((_,j)=>j!==i))}>Quitar</button></div>}
 </div>)}
 {!flat&&<div className="flex flex-wrap gap-2">{kinds.map((k,i)=><button key={k} type="button" className={btn} disabled={locked||draft.length>=100} onClick={()=>setDraft(old=>[...old,{kind:k,text:""}])}>+ {labels[i]}</button>)}</div>}
 {mediaEnabled&&<div className="flex flex-wrap gap-2"><label className={btn+" inline-block"}>{uploading?"Subiendo…":"Adjuntar imagen"}<input type="file" className="block max-w-full text-xs" accept="image/*" disabled={locked||draft.length>=100||draft.filter(b=>b.kind==="image").length>=8} onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f)void attach(f)}}/></label><label className={btn+" inline-block"}>Explorar archivos<input type="file" className="block max-w-full text-xs" disabled={locked||draft.length>=100||draft.filter(b=>b.kind==="image").length>=8} onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f)void attach(f)}}/></label><p className="w-full text-xs opacity-70">JPG, PNG, GIF o WebP. Si no aparecen tus álbumes, prueba Explorar archivos.</p></div>}
 <p className={count>30000?"text-sm text-rose-300":"text-xs text-zinc-400"}>{count.toLocaleString("es")} / 30 000 caracteres</p>
 <details><summary className="cursor-pointer">Vista previa</summary><div className="mt-2 rounded p-3" style={{backgroundColor:style.palette.surface,color:style.palette.foreground}}><NarrativeWritten style={style} body={draft}/></div></details>
 <div className="flex flex-wrap gap-2"><button type="button" className={btn+" border-emerald-500"} disabled={locked||!valid} onClick={()=>onSave(draft,original.revision,title===original.title?undefined:title)}>Guardar cambios</button><button type="button" className={btn} disabled={locked} onClick={onCancel}>Cancelar</button></div>
 </section>;
}
