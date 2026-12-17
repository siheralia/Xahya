import { createHash } from "node:crypto";
import { canRead,normalizeBlocks } from "./core.mjs";
export function narrativeRevision(post){
 return createHash("sha256").update(JSON.stringify([post.body,post.style])).digest("hex");
}
const fail=(status,error)=>({status,error});
export async function editNarrativePost(db,{postId,userId,revision,blocks,allowNewMedia,sceneTitle}){
 if(typeof revision!=="string"||! /^[a-f0-9]{64}$/.test(revision))return fail(400,"Versión de escrito inválida");
 let normalized;try{normalized=normalizeBlocks(blocks,true)}catch(e){return fail(400,e.message)}
 if(sceneTitle!==undefined&&(typeof sceneTitle!=="string"||!sceneTitle.trim()||sceneTitle.trim().length>160))return fail(400,"Título de historia inválido");
 try{
 return await db.transaction(async tx=>{
  const previous=await tx.orm.public.NarrativePost.where({id:postId,authorId:userId}).first();
  if(!previous)return fail(404,"Publicación no encontrada");
  // Lock in the same order as the reply flow; re-read after locking.
  const sceneLock=await tx.execute(db.raw.sql`UPDATE public."narrativeScene" SET closed=closed WHERE id=${previous.sceneId}`.affectedCount().build());
  if(sceneLock.affectedRows!==1)return fail(404,"Publicación no encontrada");
  const scene=await tx.orm.public.NarrativeScene.where({id:previous.sceneId}).first();
  const member=await tx.orm.public.NarrativeMember.where({sceneId:previous.sceneId,userId}).first();
  if(!scene||!canRead(scene,userId,member?.status))return fail(404,"Publicación no encontrada");
  const locked=await tx.execute(db.raw.sql`UPDATE public."narrativePost" SET id=id WHERE id=${postId} AND "authorId"=${userId}`.affectedCount().build());
  if(locked.affectedRows!==1)return fail(404,"Publicación no encontrada");
  const current=await tx.orm.public.NarrativePost.where({id:postId,authorId:userId}).first();
  if(!current)return fail(404,"Publicación no encontrada");
  if(narrativeRevision(current)!==revision)return fail(409,"El escrito cambió en otro dispositivo. Conserva tu texto y vuelve a abrir la edición.");
  if(sceneTitle!==undefined){
   const first=(await tx.orm.public.NarrativePost.where({sceneId:scene.id}).all()).sort((a,b)=>a.id-b.id)[0];
   if(scene.ownerId!==userId||first?.id!==postId)return fail(403,"No puedes modificar el título de esta historia");
  }
  const oldIds=new Set(Array.isArray(current.body)?current.body.filter(b=>b?.kind==="image").map(b=>b.mediaId):[]);
  const nextIds=new Set(normalized.filter(b=>b.kind==="image").map(b=>b.mediaId));
  for(const id of nextIds){
   if(oldIds.has(id)){
    const existing=await tx.orm.public.NarrativeMedia.where({id,postId,status:"ATTACHED"}).first();
    if(!existing)throw Error("EDIT_MEDIA_UNAVAILABLE");
   }else{
    if(!allowNewMedia)throw Error("EDIT_MEDIA_DISABLED");
    const attached=await tx.execute(db.raw.sql`
     UPDATE public."narrativeMedia" SET status='ATTACHED',"postId"=${postId}
     WHERE id=${id} AND "ownerId"=${userId} AND status='READY' AND "postId" IS NULL AND "expiresAt">now()
    `.affectedCount().build());
    if(attached.affectedRows!==1)throw Error("EDIT_MEDIA_UNAVAILABLE");
   }
  }
  for(const id of oldIds)if(!nextIds.has(id)){
   // Leave the byte reservation intact until the existing cleanup confirms R2 deletion.
   await tx.execute(db.raw.sql`UPDATE public."narrativeMedia" SET "postId"=NULL WHERE id=${id} AND "postId"=${postId} AND status='ATTACHED'`.affectedCount().build());
  }
  await tx.orm.public.NarrativePost.where({id:postId,authorId:userId}).update({body:normalized,style:{...current.style,editedAt:new Date().toISOString()}});
  if(sceneTitle!==undefined)await tx.orm.public.NarrativeScene.where({id:scene.id,ownerId:userId}).update({title:sceneTitle.trim()});
  return {status:200,sceneId:scene.id};
 });
 }catch(e){
  if(e?.message==="EDIT_MEDIA_UNAVAILABLE")return fail(409,"Una imagen ya no está disponible. Retírala o vuelve a adjuntarla.");
  if(e?.message==="EDIT_MEDIA_DISABLED")return fail(403,"La subida de imágenes aún está en pruebas.");
  throw e;
 }
}
