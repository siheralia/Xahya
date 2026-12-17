import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { configFromEnv,signedObjectUrl,validateMedia } from "./r2.mjs";
import { reserveMediaLedger } from "./media-ledger.mjs";

export async function reserveNarrativeMedia(userId:number,type:string,size:number){
 validateMedia(type,size);
 let config;
 try{config=configFromEnv()}catch{throw Error("NARRATIVE_R2_CONFIG")}
 const now=new Date(),day=now.toISOString().slice(0,10),objectId=randomUUID();
 const url=signedObjectUrl(config,{method:"PUT",key:"roles/pending/"+objectId,type,size,now});
 const uploadExpiresAt=new Date(now.getTime()+120_000).toISOString();
 const expiresAt=new Date(now.getTime()+600_000).toISOString();
 await reserveMediaLedger(db,{userId,objectId,type,size,day,uploadExpiresAt,expiresAt});
 return {objectId,url,expiresAt:uploadExpiresAt,type,size};
}
