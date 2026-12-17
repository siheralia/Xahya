import sharp from "sharp";
import { db } from "@/lib/db";
import { configFromEnv,signedObjectUrl,matchesImageSignature } from "./r2.mjs";
import { canRead } from "./core.mjs";
import { membership } from "./membership";

const media = db.orm.public.NarrativeMedia;
const validObjectId = (id:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
const MAX_PIXELS=16_000_000;
const MAX_FRAMES=120;
const FORMAT:Record<string,string>={"image/jpeg":"jpeg","image/png":"png","image/gif":"gif","image/webp":"webp"};

async function readExact(response:Response,size:number){
 if(!response.ok||!response.body||Number(response.headers.get("content-length"))!==size)throw Error("Tamaño de imagen inesperado");
 const reader=response.body.getReader();const result=Buffer.alloc(size);let offset=0;
 try{
  while(true){const {value,done}=await reader.read();if(done)break;if(offset+value.length>size)throw Error("Imagen excede el tamaño reservado");result.set(value,offset);offset+=value.length;}
 }finally{await reader.cancel().catch(()=>{});}
 if(offset!==size)throw Error("Imagen incompleta");
 return result;
}
export async function validateNarrativeImage(data:Buffer,type:string){
 if(!matchesImageSignature(data,type))throw Error("El contenido no coincide con el formato");
 const image=sharp(data,{animated:true,limitInputPixels:MAX_PIXELS,failOn:"warning"});
 const info=await image.metadata();
 const frames=info.pages??1, height=info.pageHeight??info.height??0,width=info.width??0;
 if(info.format!==FORMAT[type]||!width||!height||width>4096||height>4096||frames>MAX_FRAMES||width*height*frames>MAX_PIXELS)throw Error("La imagen supera los límites de resolución o animación");
 // Decode every frame before publishing; retain the original GIF/WebP bytes.
 await image.raw().toBuffer();
}
export async function finalizeNarrativeMedia(userId:number,objectId:string){
 if(!validObjectId(objectId))throw Error("Archivo inválido");
 const row=await media.where({ownerId:userId,objectId}).first();
 if(!row)throw Error("Archivo no encontrado");
 if(row.status==="READY")return {id:row.id};
 const now=new Date(),lease=new Date(now.getTime()+900_000);
 const claimed=await db.transaction(tx=>tx.execute(db.raw.sql`
  UPDATE public."narrativeMedia" SET status='FINALIZING',"expiresAt"=${lease.toISOString()}::timestamptz
  WHERE id=${row.id} AND "ownerId"=${userId} AND status='RESERVED' AND "expiresAt">${now.toISOString()}::timestamptz
 `.affectedCount().build()));
 if(claimed.affectedRows!==1)throw Error("Archivo expirado o en validación");
 const config=configFromEnv();
 const response=await fetch(signedObjectUrl(config,{method:"GET",key:"roles/pending/"+objectId}),{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20_000)});
 const bytes=await readExact(response,row.bytes);
 await validateNarrativeImage(bytes,row.mimeType);
 // Only the server can write this second key. A replay of the client PUT cannot alter it.
 const put=await fetch(signedObjectUrl(config,{method:"PUT",key:"roles/published/"+objectId,type:row.mimeType,size:row.bytes}),{method:"PUT",headers:{"Content-Type":row.mimeType,"Content-Length":String(row.bytes),"Cache-Control":"private, no-store"},body:new Uint8Array(bytes),redirect:"error",signal:AbortSignal.timeout(20_000)});
 if(!put.ok)throw Error("No se pudo guardar la imagen validada");
 const readyUntil=new Date(Date.now()+86_400_000);
 const saved=await db.transaction(tx=>tx.execute(db.raw.sql`
 UPDATE public."narrativeMedia" SET status='READY',"expiresAt"=${readyUntil.toISOString()}::timestamptz
 WHERE id=${row.id} AND status='FINALIZING'
 `.affectedCount().build()));
 if(saved.affectedRows!==1)throw Error("Reserva vencida durante la validación");
 return {id:row.id};
}
async function deleteKey(key:string){
 const response=await fetch(signedObjectUrl(configFromEnv(),{method:"DELETE",key}),{method:"DELETE",redirect:"error",signal:AbortSignal.timeout(15_000)});
 if(!response.ok&&response.status!==404)throw Error("No se pudo retirar la imagen");
}
// Remove pending copies only after upload expiry plus a conservative grace period.
// Release quota only after R2 confirms deletion; retries are idempotent.
export async function releasePending(id:number){
 const row=await media.where({id}).first();
 if(!row||row.pendingReleased||!["READY","ATTACHED"].includes(row.status)||Date.now()-new Date(row.uploadExpiresAt.toString()).getTime()<600_000)return false;
 await deleteKey("roles/pending/"+row.objectId);
 return db.transaction(async tx=>{
  const changed=await tx.execute(db.raw.sql`
   UPDATE public."narrativeMedia" SET "pendingReleased"=true
   WHERE id=${id} AND NOT "pendingReleased" AND status IN ('READY','ATTACHED')
  `.affectedCount().build());
  if(changed.affectedRows!==1)return false;
  const budget=await tx.execute(db.raw.sql`
   UPDATE public."narrativeMediaBudget" SET "reservedBytes"="reservedBytes"-${row.bytes} WHERE id=1
  `.affectedCount().build());
  if(budget.affectedRows!==1)throw Error("Cuota no disponible");
  return true;
 });
}
export async function discardNarrativeMedia(id:number,userId:number,expiredOnly=false){
 const row=await media.where({id,ownerId:userId}).first();
 if(!row||row.status==="DELETED")return false;
 const now=new Date();
 if(Date.now()-new Date(row.uploadExpiresAt.toString()).getTime()<600_000)return false;
 if(row.status!=="DELETING"){
  // A failed finalization is eligible only after its lease; attached media never discarded here.
  const claimed=await db.transaction(tx=>tx.execute(db.raw.sql`
   UPDATE public."narrativeMedia" SET status='DELETING'
   WHERE id=${id} AND "ownerId"=${userId} AND "postId" IS NULL AND
   ((status IN ('RESERVED','READY') AND (${!expiredOnly} OR "expiresAt"<${now.toISOString()}::timestamptz))
    OR (status='FINALIZING' AND "expiresAt"<${now.toISOString()}::timestamptz) OR status='ATTACHED')
  `.affectedCount().build()));
  if(claimed.affectedRows!==1)return false;
 }
 await deleteKey("roles/pending/"+row.objectId);
 await deleteKey("roles/published/"+row.objectId);
 return db.transaction(async tx=>{
  // Re-read after taking ownership of deletion; pending cleanup may already have freed one copy.
  const current=await tx.orm.public.NarrativeMedia.where({id}).first();
  if(!current||current.status!=="DELETING")return false;
  const changed=await tx.execute(db.raw.sql`
   UPDATE public."narrativeMedia" SET status='DELETED',"pendingReleased"=true
   WHERE id=${id} AND status='DELETING'
  `.affectedCount().build());
  if(changed.affectedRows!==1)return false;
  const release=current.bytes*(current.pendingReleased?1:2);
  const budget=await tx.execute(db.raw.sql`
   UPDATE public."narrativeMediaBudget" SET "reservedBytes"="reservedBytes"-${release} WHERE id=1
  `.affectedCount().build());
  if(budget.affectedRows!==1)throw Error("Cuota no disponible");
  return true;
 });
}
export async function narrativeMediaDownload(userId:number,id:number){
 const row=await media.where({id}).first();
 if(!row)return null;
 if(row.status==="READY"){
  if(row.ownerId!==userId||new Date(row.expiresAt.toString()).getTime()<=Date.now())return null;
 }else if(row.status==="ATTACHED"&&row.postId){
  const post=await db.orm.public.NarrativePost.where({id:row.postId}).first();
  const scene=post?await db.orm.public.NarrativeScene.where({id:post.sceneId}).first():null;
  if(!scene||!canRead(scene,userId,await membership(scene.id,userId)))return null;
 }else return null;
 return signedObjectUrl(configFromEnv(),{method:"GET",key:"roles/published/"+row.objectId,expires:120});
}

export async function cleanupNarrativeMedia(){
 const now=Date.now();
 const groups=await Promise.all(["READY","ATTACHED"].map(status=>media.where({status,pendingReleased:false}).all()));
 const expired=await Promise.all(["RESERVED","FINALIZING","READY","DELETING","ATTACHED"].map(status=>media.where({status,postId:null}).all()));
 const candidates=[...new Map([...expired.flat(),...groups.flat()].filter(r=>now-new Date(r.uploadExpiresAt.toString()).getTime()>=600000&&(
  (!r.pendingReleased&&["READY","ATTACHED"].includes(r.status))||
  (r.postId==null&&(r.status==="DELETING"||r.status==="ATTACHED"||new Date(r.expiresAt.toString()).getTime()<now))
 )).map(r=>[r.id,r])).values()].sort((a,b)=>a.id-b.id).slice(0,12);
 let cleaned=0,processed=0,failed=0;
 const started=Date.now();
 for(let i=0;i<candidates.length&&Date.now()-started<23000;i+=4){
  const batch=candidates.slice(i,i+4);
  const outcomes=await Promise.allSettled(batch.map(row=>row.postId==null&&(row.status==="DELETING"||row.status==="ATTACHED"||new Date(row.expiresAt.toString()).getTime()<now)?discardNarrativeMedia(row.id,row.ownerId,true):releasePending(row.id)));
  processed+=batch.length;
  cleaned+=outcomes.filter(r=>r.status==="fulfilled"&&r.value).length;
  failed+=outcomes.filter(r=>r.status==="rejected").length;
 }
 return {cleaned,processed,failed};
}
