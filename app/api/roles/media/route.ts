import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { narrativeMediaEnabled } from "@/lib/narrative/media-permissions";
import { reserveNarrativeMedia } from "@/lib/narrative/media-reservation";
import { finalizeNarrativeMedia,narrativeMediaDownload,cleanupNarrativeMedia } from "@/lib/narrative/media-lifecycle";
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
   return result(await cleanupNarrativeMedia());
  }
  return result({error:"Acción inválida"},400);
 }catch(error){
  const action=body?.action;
  const code=error instanceof Error?error.message:"";
  // Never log signed URLs, credentials, raw SQL, or user-supplied image content.
  const known:Record<string,string>={
   NARRATIVE_R2_CONFIG:"Cloudflare R2 no está configurado correctamente en este despliegue.",
   NARRATIVE_GLOBAL_QUOTA:"Se alcanzó la cuota global de imágenes.",
   NARRATIVE_USER_QUOTA:"Se alcanzó tu cuota diaria de imágenes.",
   "Formato o tamaño inválido":"El formato o tamaño de la imagen no está permitido."
  };
  const stage=action==="reserve"?"RESERVE":action==="finalize"?"FINALIZE":action==="cleanup"?"CLEANUP":"OTHER";
  console.error("NARRATIVE_MEDIA",stage,Object.hasOwn(known,code)?code:"UNEXPECTED",error instanceof Error?error.name:"Unknown");
  return result({error:Object.hasOwn(known,code)?known[code]:stage==="RESERVE"?"No se pudo registrar la reserva de imagen (R2-RESERVE).":stage==="FINALIZE"?"No se pudo validar o guardar la imagen en Cloudflare (R2-FINALIZE).":"No se pudo procesar la imagen.",code:stage},Object.hasOwn(known,code)?400:503);
 }
}
