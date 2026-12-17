import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { configFromEnv,signedObjectUrl,validateMedia } from "./r2.mjs";

// Not exposed to HTTP until the finalize/cleanup flow and actual R2 tests are ready.
export async function reserveNarrativeMedia(userId:number,type:string,size:number){
 validateMedia(type,size);
 const config=configFromEnv();
 const now=new Date(),day=now.toISOString().slice(0,10),objectId=randomUUID();
 const url=signedObjectUrl(config,{method:"PUT",key:"roles/pending/"+objectId,type,size,now});
 const expiresAt=new Date(now.getTime()+120_000);
 await db.transaction(async tx=>{
  // The singleton row serializes all reservations, including per-user counts.
  const result=await tx.execute(db.raw.sql`
   UPDATE public."narrativeMediaBudget"
   SET "reservedBytes"="reservedBytes"+${size},
       "issuedCount"=CASE WHEN "issuedDay"=${day} THEN "issuedCount"+1 ELSE 1 END,
       "issuedDay"=${day}
   WHERE id=1 AND "reservedBytes"+${size}<=9000000000
     AND ("issuedDay"<> ${day} OR "issuedCount"<3000)
  `.affectedCount().build());
  if(result.affectedRows!==1)throw Error("Cuota global de imágenes agotada");
  const own=await tx.orm.public.NarrativeMedia.where({ownerId:userId,issuedDay:day}).all();
  if(own.length>=30)throw Error("Cuota diaria de imágenes agotada");
  await tx.orm.public.NarrativeMedia.create({ownerId:userId,objectId,mimeType:type,bytes:size,issuedDay:day,expiresAt});
 });
 return {objectId,url,expiresAt:expiresAt.toISOString(),type,size};
}
