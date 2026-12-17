"use client";
import type { CSSProperties } from "react";
import { WhatsAppMarkup } from "@/components/WhatsAppMarkup";
import { frameLines,normalizeStyle,resolveNarrativeColor,TEXT_EFFECTS,PALETTE_KEYS,type NarrativeBlock,type NarrativeSnapshot,type NarrativeSettings,type TextEffect } from "@/lib/narrative/core.mjs";

const labels:Record<TextEffect,string>={plain:"Normal",bold:"Negrita (bold)",italic:"Cursiva",boldItalic:"Negrita y cursiva",quote:"Cita (quote)",mono:"Monoespaciado",underline:"Subrayado",strike:"Tachado"};
const colors:Record<string,string>={primary:"Principal",secondary:"Secundario",accent:"Acento",background:"Fondo",surface:"Superficie",border:"Borde",foreground:"Texto",muted:"Atenuado"};
const field="w-full min-w-0 rounded-lg border border-zinc-600 bg-zinc-900 p-2 text-zinc-100";

function ColorChoice({value,onChange,palette,inherit=false}:{value:string;onChange:(v:string)=>void;palette:Record<string,string>;inherit?:boolean}){
 const custom=/^#[0-9a-f]{6}$/i.test(value);
 return <div className="flex min-w-0 items-center gap-2"><select aria-label="Origen del color" className={field} value={custom?"custom":value} onChange={e=>onChange(e.target.value==="custom"?resolveNarrativeColor(palette,value)||"#ffffff":e.target.value)}>
 {inherit&&<option value="">Heredar color del marco</option>}
 {PALETTE_KEYS.map(k=><option key={k} value={k}>{colors[k]}</option>)}<option value="custom">Color personalizado</option></select>
 {custom?<input aria-label="Color personalizado" type="color" value={value} onChange={e=>onChange(e.target.value)} className="h-9 w-10 shrink-0"/>:<span aria-hidden className="h-5 w-5 shrink-0 rounded-full border border-zinc-500" style={{backgroundColor:resolveNarrativeColor(palette,value)}}/>}</div>;
}
export function NarrativeStyleControls({settings,onChange,palette}:{settings:NarrativeSettings;onChange:(v:NarrativeSettings)=>void;palette:Record<string,string>}){
 const patch=(change:Partial<NarrativeSettings>)=>onChange({...settings,...change});
 return <div className="space-y-4 sm:col-span-2">
 <div className="space-y-2 rounded-lg border border-zinc-700 p-3">
 <h4 className="font-semibold">Marquito de rol</h4>
 <div className="flex flex-wrap gap-2"><button type="button" className="rounded border border-zinc-600 px-3 py-2 text-sm" onClick={()=>patch({frame:"",frameLineColors:[]})}>Sin marco</button></div>
 <label className="block">Diseño del encabezado<textarea className={field+" whitespace-pre-wrap font-mono"} rows={5} maxLength={3840} value={settings.frame} onChange={e=>patch({frame:e.target.value})} placeholder="Escribe tu propio marquito"/></label>
 <p className="text-xs text-zinc-400">Hasta 12 líneas de 160 caracteres. Usa {"{name}"} y {"{flair}"} para insertar el nombre y el flair automáticamente. Los espacios y saltos de línea se conservan.</p>
 <label className="block">Alineación<select className={field} value={settings.frameAlign} onChange={e=>patch({frameAlign:e.target.value as NarrativeSettings["frameAlign"]})}><option value="left">Izquierda</option><option value="center">Centro</option><option value="right">Derecha</option></select></label>
 <div><span>Color general del marco</span><ColorChoice value={settings.frameColor} onChange={frameColor=>patch({frameColor})} palette={palette}/></div>
 {settings.frame.trim()&&<details><summary className="cursor-pointer text-sm">Colores por línea (opcional)</summary><div className="space-y-2 pt-2">{settings.frame.split("\n").slice(0,12).map((line,i)=><div key={i}><p className="whitespace-pre-wrap break-words text-xs">{i+1}. {line||"(vacía)"}</p><ColorChoice inherit value={settings.frameLineColors[i]||""} palette={palette} onChange={v=>{const next=Array.from({length:Math.max(i+1,settings.frameLineColors.length)},(_,j)=>j===i?v:settings.frameLineColors[j]||"");patch({frameLineColors:next})}}/></div>)}</div></details>}
 </div>
 <div className="space-y-3 rounded-lg border border-zinc-700 p-3"><h4 className="font-semibold">Efectos de escritura</h4>
 {(["title","action","dialogue","thought","text"] as const).map((kind,i)=>{const ekey=`${kind}Effect` as const,ckey=`${kind}Color` as const;return <div key={kind} className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2"><label>{["Título","Narración / acción","Diálogo","Pensamiento","Texto libre"][i]}<select className={field} value={settings[ekey]} onChange={e=>patch({[ekey]:e.target.value as TextEffect})}>{TEXT_EFFECTS.map(e=><option key={e} value={e}>{labels[e]}</option>)}</select></label><div><span>Color</span><ColorChoice value={settings[ckey]} onChange={v=>patch({[ckey]:v})} palette={palette}/></div></div>})}
 </div></div>;
}
export function NarrativeHeader({style,name,neutral=false,flat=false}:{style:NarrativeSnapshot;name:string;neutral?:boolean;flat?:boolean}){
 const lines=neutral||flat?[]:frameLines(style,name);
 return <header className="space-y-1"><h3 className="font-semibold break-words" style={{color:neutral?undefined:style.palette.primary}}>{style.flair} {name}</h3>{lines.length>0&&<div className="min-w-0 whitespace-pre-wrap break-words leading-relaxed" style={{textAlign:style.frameAlign||"left",overflowWrap:"anywhere"}}>{lines.map((line,i)=><div key={i} style={{color:resolveNarrativeColor(style.palette,line.color)}}>{line.text||"\u00a0"}</div>)}</div>}</header>;
}
export function NarrativeWritten({style,body,neutral=false}:{style:NarrativeSnapshot;body:NarrativeBlock[];neutral?:boolean}){
 const settings=normalizeStyle(style),palette=neutral?{}:style.palette;
 return <div className="space-y-3 whitespace-pre-wrap break-words">{body.map((b,i)=>{
 if(b.kind==="image")return <figure key={i}><img loading="lazy" decoding="async" referrerPolicy="no-referrer" className="max-w-full rounded-lg" src={"/api/roles/media?id="+b.mediaId} alt={b.text||"Imagen narrativa"}/>{b.text&&<figcaption className="text-sm">{b.text}</figcaption>}</figure>;
 if(b.kind==="whatsapp")return b.literal?<div key={i} className="whitespace-pre-wrap break-words" style={{overflowWrap:"anywhere"}}>{b.text}</div>:<WhatsAppMarkup key={i} text={b.text} inheritColors quoteColor={neutral?undefined:palette.accent}/>;
 const kind=b.kind, e=neutral?(kind==="title"?"bold":"plain"):settings[`${kind}Effect`],color=neutral?undefined:resolveNarrativeColor(palette,settings[`${kind}Color`]);
 const decoration:CSSProperties={color,fontWeight:e==="bold"||e==="boldItalic"?700:undefined,fontStyle:e==="italic"||e==="boldItalic"?"italic":undefined,fontFamily:e==="mono"?"ui-monospace, SFMono-Regular, monospace":undefined,textDecoration:e==="underline"?"underline":e==="strike"?"line-through":undefined};
 const text=<>{kind==="dialogue"&&style.dialogueStart?style.dialogueStart+" ":kind==="thought"?style.thoughtStart:""}{b.text}{kind==="dialogue"?style.dialogueEnd:kind==="thought"?style.thoughtEnd:""}</>;
 if(e==="quote")return <blockquote key={i} className="border-l-2 pl-3 py-1" style={{...decoration,borderColor:palette.accent||palette.border}}>{text}</blockquote>;
 if(kind==="title")return <h4 key={i} className="text-base" style={decoration}>{e==="mono"?<code className="rounded bg-black/20 px-1.5 py-0.5">{text}</code>:text}</h4>;
 return <p key={i} style={decoration}>{text}</p>;
 })}</div>;
}
