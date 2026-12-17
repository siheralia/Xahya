import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { editNarrativePost,narrativeRevision } from "@/lib/narrative/edit-post.mjs";
import { membership } from "@/lib/narrative/membership";
import { narrativeMediaEnabled } from "@/lib/narrative/media-permissions";
import { canRead,canReply,normalizeStyle,normalizeBlocks,snapshotStyle,liveStyle,REACTIONS } from "@/lib/narrative/core.mjs";

const fail = (error:string,status=400) => NextResponse.json({error},{status});
const ok = (data:unknown) => NextResponse.json(data,{headers:{"Cache-Control":"private, no-store"}});
const validId = (id:unknown) => typeof id==="number" && Number.isSafeInteger(id) && id>0;
async function currentUser(){
 const {userId:clerkId}=await auth();
 return clerkId ? await db.orm.public.User.where({clerkId}).first() : null;
}
function locationPath(location:any,locations:Map<number,any>){
 const names:string[]=[];const visited=new Set<number>();
 for(let node=location;node && !visited.has(Number(node.id));node=locations.get(Number(node.parentId))){
  visited.add(Number(node.id)); names.unshift(node.name);
 }
 return names.join(" › ");
}
export async function GET(request:Request){
 const user=await currentUser();if(!user)return fail("Inicia sesión",401);
 const {NarrativeScene:Scene,NarrativePost:Post,NarrativeComment:Comment,NarrativeReaction:Reaction,NarrativeStyle:Style,NarrativeMember:Member,Character,WorldLocation}=db.orm.public;
 const params=new URL(request.url).searchParams;
 const sceneId=Number(params.get("scene"));
 try{
  if(validId(sceneId)){
   const scene=await Scene.where({id:sceneId}).first();
   const member=scene?await membership(scene.id,user.id):null;
   if(!scene || !canRead(scene,user.id,member))return fail("Rol no encontrado",404);
   const posts=(await Post.where({sceneId}).all()).sort((a,b)=>a.id-b.id);
   const charactersById=new Map(await Promise.all([...new Set(posts.flatMap(p=>p.characterId==null?[]:[p.characterId]))].map(async id=>[id,await Character.where({id}).first()] as const)));
   const stylesById=new Map(await Promise.all([...charactersById.keys()].map(async id=>[id,(await Style.where({characterId:id}).first())?.settings] as const)));
   const enriched=await Promise.all(posts.map(async post=>{
    const reactions=await Reaction.where({postId:post.id}).all();
    const comments=await Comment.where({postId:post.id}).all();
    return {...post,canEdit:post.authorId===user.id,revision:narrativeRevision(post),editedAt:typeof (post.style as any)?.editedAt==="string"?(post.style as any).editedAt:null,style:liveStyle(post.style as unknown as import("@/lib/narrative/core.mjs").NarrativeSnapshot,post.characterId==null?null:charactersById.get(post.characterId),post.characterId==null?undefined:stylesById.get(post.characterId)),comments:comments.sort((a,b)=>a.id-b.id).map(c=>({id:c.id,authorName:c.authorName,body:c.body,createdAt:c.createdAt})),reactions:REACTIONS.map(emoji=>({emoji,count:reactions.filter(r=>r.emoji===emoji).length,mine:reactions.some(r=>r.emoji===emoji&&r.userId===user.id)})).filter(r=>r.count)};
   }));
   const owner=scene.ownerId===user.id;
   const members=owner?(await Member.where({sceneId}).all()).map(m=>({id:m.id,characterName:m.characterName,status:m.status})):[];
   return ok({scene,posts:enriched,canReply:canReply(scene,user.id,member),owner,members,member,canRequest:!owner&&!scene.closed&&scene.visibility==="PUBLIC"&&scene.participation==="APPROVAL"&&!member});
  }
  const characters=await Character.where({userId:user.id}).all();
  const styles=await Promise.all(characters.map(async c=>({id:c.id,name:c.name,flair:c.flair,themePalette:c.themePalette,settings:normalizeStyle((await Style.where({characterId:c.id}).first())?.settings)})));
  const locations=await WorldLocation.where({publicationStatus:"PUBLISHED"}).all();
  const byId=new Map(locations.map(l=>[Number(l.id),l]));
  const publicScenes=await Scene.where({visibility:"PUBLIC"}).all();
  const privateScenes=await Scene.where({ownerId:user.id,visibility:"PRIVATE"}).all();
  const memberships=await Member.where({userId:user.id,status:"APPROVED"}).all();
  const invited=await Promise.all(memberships.map(m=>Scene.where({id:m.sceneId}).first()));
  const myPosts=await Post.where({authorId:user.id}).all();
  const scenes=[...new Map([...publicScenes,...privateScenes,...invited.filter(s=>s!==null&&s!==undefined)].map(s=>[s!.id,s!])).values()].sort((a,b)=>b.id-a.id).map(s=>({...s,myCharacterIds:[...new Set(myPosts.filter(p=>p.sceneId===s.id).flatMap(p=>p.characterId==null?[]:[p.characterId]))],locationName:byId.has(s.locationId)?locationPath(byId.get(s.locationId),byId):"Ubicación archivada"}));
  return ok({viewerId:user.id,mediaEnabled:narrativeMediaEnabled(String(user.role)),mediaAdmin:String(user.role)==="ADMIN",characters:styles,locations:locations.map(l=>({id:l.id,name:locationPath(l,byId)})).sort((a,b)=>a.name.localeCompare(b.name,"es")),scenes});
 }catch(error){console.error("NARRATIVE_READ",error);return fail("No se pudo cargar el módulo narrativo.",500);}
}
export async function POST(request:Request){
 const user=await currentUser();if(!user)return fail("Inicia sesión",401);
 if(request.headers.get("origin")!==new URL(request.url).origin)return fail("Origen inválido",403);
 const raw=await request.text();if(raw.length>150000)return fail("Solicitud demasiado grande",413);
 let body:any;try{body=JSON.parse(raw)}catch{return fail("Solicitud inválida")}
 const {NarrativeScene:Scene,NarrativePost:Post,NarrativeComment:Comment,NarrativeReaction:Reaction,NarrativeStyle:Style,NarrativeMember:Member,Character,WorldLocation}=db.orm.public;
 try{
  if(body?.action==="edit"){
   if(!validId(body.postId))return fail("Publicación inválida");
   const result=await editNarrativePost(db,{postId:body.postId,userId:user.id,revision:body.revision,blocks:body.blocks,allowNewMedia:narrativeMediaEnabled(String(user.role)),sceneTitle:body.sceneTitle});
   return result.status===200?ok({saved:true,sceneId:result.sceneId}):fail(result.error||"No se pudo editar",result.status);
  }
  if(body?.action==="style"||body?.action==="create"||body?.action==="reply"){
   if(!validId(body.characterId))return fail("Personaje inválido");
   const character=await Character.where({id:body.characterId,userId:user.id}).first();
   if(!character)return fail("Personaje no encontrado",404);
   if(body.action==="style"){
    const settings=normalizeStyle(body.settings);
    const previous=await Style.where({characterId:character.id}).first();
    if(previous)await Style.where({id:previous.id}).update({settings});
    else await Style.create({characterId:character.id,settings});
    return ok({settings});
   }
   let blocks;try{blocks=normalizeBlocks(body.blocks,narrativeMediaEnabled(String(user.role)))}catch{return fail("Escrito inválido")}
   const settings=(await Style.where({characterId:character.id}).first())?.settings;
   const mediaIds=blocks.flatMap(block=>block.kind==="image"?[block.mediaId]:[]);
   const attach=async(tx:Parameters<Parameters<typeof db.transaction>[0]>[0],postId:number)=>{
    for(const id of mediaIds){
     const changed=await tx.execute(db.raw.sql`
      UPDATE public."narrativeMedia" SET status='ATTACHED',"postId"=${postId}
      WHERE id=${id} AND "ownerId"=${user.id} AND status='READY' AND "postId" IS NULL AND "expiresAt">now()
     `.affectedCount().build());
     if(changed.affectedRows!==1)throw Error("Imagen no disponible");
    }
   };
   const post={authorId:user.id,characterId:character.id,characterName:character.name,style:snapshotStyle(character,settings),body:blocks};
   if(body.action==="create"){
    const title=typeof body.title==="string"?body.title.trim():"";
    if(!title||title.length>160||!validId(body.locationId))return fail("Título o lugar inválidos");
    if(!["PUBLIC","PRIVATE"].includes(body.visibility)||!["OPEN","SOLO","INVITED","APPROVAL"].includes(body.participation))return fail("Configuración inválida");
    const location=await WorldLocation.where({id:body.locationId,publicationStatus:"PUBLISHED"}).first();
    if(!location)return fail("Lugar no publicado");
    const narrativeDate=typeof body.narrativeDate==="string"?body.narrativeDate.trim().slice(0,120):null;
    const scene=await db.transaction(async tx=>{
     const scene=await tx.orm.public.NarrativeScene.create({ownerId:user.id,locationId:location.id,title,visibility:body.visibility,participation:body.visibility==="PRIVATE"&&body.participation!=="SOLO"?"INVITED":body.participation,narrativeDate,commentsEnabled:body.commentsEnabled!==false,reactionsEnabled:body.reactionsEnabled!==false});
     const created=await tx.orm.public.NarrativePost.create({...post,sceneId:scene.id});
     await attach(tx,created.id);
     return scene;
    });
    return ok({sceneId:scene.id});
   }
   if(!validId(body.sceneId))return fail("Rol inválido");
   const scene=await Scene.where({id:body.sceneId}).first();
   if(!scene||!canRead(scene,user.id,await membership(scene.id,user.id)))return fail("Rol no encontrado",404);
   if(!canReply(scene,user.id,await membership(scene.id,user.id)))return fail("Participación no permitida",403);
   await db.transaction(async tx=>{
    const locked=await tx.execute(db.raw.sql`UPDATE public."narrativeScene" SET closed=closed WHERE id=${scene.id} AND NOT closed`.affectedCount().build());
    if(locked.affectedRows!==1)throw Error("Rol cerrado");
    const active=await tx.orm.public.NarrativeScene.where({id:scene.id}).first();
    if(!active||!canReply(active,user.id,(await tx.orm.public.NarrativeMember.where({sceneId:scene.id,userId:user.id}).first())?.status))throw Error("Participación no permitida");
    const created=await tx.orm.public.NarrativePost.create({...post,sceneId:scene.id});await attach(tx,created.id);
   });return ok({sceneId:scene.id});
  }
  if(["invite","approve","removeMember","request"].includes(body?.action)){
   if(!validId(body.sceneId))return fail("Rol inválido");
   const scene=await Scene.where({id:body.sceneId}).first();
   if(!scene)return fail("Rol no encontrado",404);
   if(body.action==="request"){
    if(scene.visibility!=="PUBLIC"||scene.participation!=="APPROVAL"||scene.closed||!validId(body.characterId)||scene.ownerId===user.id)return fail("Solicitud no permitida",403);
    const character=await Character.where({id:body.characterId,userId:user.id}).first();
    if(!character)return fail("Personaje no encontrado",404);
    await db.transaction(tx=>tx.execute(db.raw.sql`
     INSERT INTO public."narrativeMember" ("sceneId","userId",status,"characterName") VALUES (${scene.id},${user.id},'REQUESTED',${character.name})
     ON CONFLICT ("sceneId","userId") DO NOTHING
    `.affectedCount().build()));
    return ok({saved:true});
   }
   if(scene.ownerId!==user.id)return fail("Rol no encontrado",404);
   if(body.action==="invite"){
    if(scene.closed||scene.participation==="SOLO")return fail("Rol individual o cerrado");
    const name=typeof body.name==="string"?body.name.trim():"";
    if(!name||name.length>160)return fail("Nombre de personaje inválido");
    const matches=await Character.where({name}).all();
    if(matches.length!==1)return fail("No hay un personaje único con ese nombre exacto");
    const target=matches[0];
    if(target.userId===user.id)return fail("Ya eres el autor");
    await db.transaction(tx=>tx.execute(db.raw.sql`
     INSERT INTO public."narrativeMember" ("sceneId","userId",status,"characterName") VALUES (${scene.id},${target.userId},'APPROVED',${target.name})
     ON CONFLICT ("sceneId","userId") DO UPDATE SET status='APPROVED',"characterName"=EXCLUDED."characterName"
    `.affectedCount().build()));
   }else{
    if(!validId(body.memberId))return fail("Participante inválido");
    const member=await Member.where({id:body.memberId,sceneId:scene.id}).first();
    if(!member)return fail("Participante no encontrado",404);
    if(body.action==="approve"){
     if(scene.closed||scene.participation==="SOLO")return fail("Rol individual o cerrado");
     await Member.where({id:member.id,sceneId:scene.id}).update({status:"APPROVED"});
    }else await Member.where({id:member.id,sceneId:scene.id}).delete();
   }
   return ok({saved:true});
  }
  if(body?.action==="close"){
   if(!validId(body.sceneId))return fail("Rol inválido");
   const scene=await Scene.where({id:body.sceneId,ownerId:user.id}).first();
   if(!scene)return fail("Rol no encontrado",404);
   await Scene.where({id:scene.id,ownerId:user.id}).update({closed:true});return ok({closed:true});
  }
  if(!validId(body?.postId))return fail("Publicación inválida");
  const post=await Post.where({id:body.postId}).first();
  const scene=post?await Scene.where({id:post.sceneId}).first():null;
  if(!post||!scene||!canRead(scene,user.id,await membership(scene.id,user.id)))return fail("Publicación no encontrada",404);
  if(body.action==="comment"){
   if(!scene.commentsEnabled)return fail("Comentarios desactivados",403);
   const comment=typeof body.comment==="string"?body.comment.trim():"";
   if(!comment||comment.length>2000)return fail("Comentario inválido");
   await Comment.create({postId:post.id,authorId:user.id,authorName:user.name||"Jugador",body:comment});return ok({saved:true});
  }
  if(body.action==="reaction"){
   if(!scene.reactionsEnabled)return fail("Reacciones desactivadas",403);
   if(!REACTIONS.includes(body.emoji)||typeof body.active!=="boolean")return fail("Reacción inválida");
      if(body.active)await db.transaction(tx=>tx.execute(db.raw.sql`
    INSERT INTO public."narrativeReaction" ("postId","userId",emoji) VALUES (${post.id},${user.id},${body.emoji}) ON CONFLICT ("postId","userId",emoji) DO NOTHING
   `.affectedCount().build()));
   else await db.transaction(tx=>tx.execute(db.raw.sql`
    DELETE FROM public."narrativeReaction" WHERE "postId"=${post.id} AND "userId"=${user.id} AND emoji=${body.emoji}
   `.affectedCount().build()));
   return ok({saved:true});
  }
  return fail("Acción inválida");
 }catch(error){console.error("NARRATIVE_WRITE",error);return fail("No se pudo guardar el cambio.",500);}
}
