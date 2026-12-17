import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { narrativeMediaEnabled } from "@/lib/narrative/media-permissions";
import { reserveNarrativeMedia } from "@/lib/narrative/media-reservation";
import { finalizeNarrativeMedia,narrativeMediaDownload,releasePending,discardNarrativeMedia } from "@/lib/narrative/media-lifecycle";
export const runtime="nodejs";
export const maxDuration=60;
const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"};
const result=(data:unknown,status=200)=>NextResponse.json(data,{status,headers});
async function user(){
 const {userId:clerkId}=await auth();
 return clerkId?await db.orm.public.User.where({clerkId}).first():null;
}
export async function GET(request:Request){
 const actor=await user();if(!actor)return result({error:"Inicia sesión"},401);
 const id=Number(new URL(request.url).searchParams.get("id"));
 if(!Number.isSafeInteger(id)||id<=0)return result({error:"Archivo inválido"},400);
 try{
  const url=await narrativeMediaDownload(actor.id,id);
  if(!url)return result({error:"Archivo no encontrado"},404);
  return NextResponse.redirect(url,{status:307,headers});
 }catch{return result({error:"Imagen no disponible"},503)}
}
export async function POST(request:Request){
 const actor=await user();if(!actor)return result({error:"Inicia sesión"},401);
 if(request.headers.get("origin")!==new URL(request.url).origin)return result({error:"Origen inválido"},403);
 if(!narrativeMediaEnabled(String(actor.role)))return result({error:"Imágenes aún en pruebas"},403);
 const raw=await request.text();if(raw.length>4096)return result({error:"Solicitud demasiado grande"},413);
 let body;try{body=JSON.parse(raw)}catch{return result({error:"Solicitud inválida"},400)}
 try{
  if(body?.action==="reserve"){
   if(typeof body.type!=="string"||typeof body.size!=="number")return result({error:"Archivo inválido"},400);
   return result(await reserveNarrativeMedia(actor.id,body.type,body.size));
  }
  if(body?.action==="finalize"&&typeof body.objectId==="string")return result(await finalizeNarrativeMedia(actor.id,body.objectId));
  if(body?.action==="cleanup"&&String(actor.role)==="ADMIN"){
   const all=await db.orm.public.NarrativeMedia.all();
   const now=Date.now();
   const candidates=all.filter(r=>r.status!=="DELETED"&&now-new Date(r.uploadExpiresAt.toString()).getTime()>=600000&&(
    (!r.pendingReleased&&["READY","ATTACHED"].includes(r.status))||
    (r.postId==null&&(r.status==="DELETING"||(["RESERVED","FINALIZING","READY"].includes(r.status)&&new Date(r.expiresAt.toString()).getTime()<now)))
   )).slice(0,3);
   let cleaned=0;
   for(const row of candidates){
    if(row.postId==null&&(row.status==="DELETING"||new Date(row.expiresAt.toString()).getTime()<now)){
     if(await discardNarrativeMedia(row.id,row.ownerId,true))cleaned++;
    }else if(await releasePending(row.id))cleaned++;
   }
   return result({cleaned,processed:candidates.length});
  }
  return result({error:"Acción inválida"},400);
 }catch(error){
  console.error("NARRATIVE_MEDIA",error instanceof Error?error.name:"Unknown");
  return result({error:"No se pudo procesar la imagen. Comprueba el formato, tamaño o cuota e inténtalo de nuevo."},400);
 }
}
