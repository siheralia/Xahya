import { db } from "@/lib/db";
export async function membership(sceneId:number,userId:number){
 return (await db.orm.public.NarrativeMember.where({sceneId,userId}).first())?.status??null;
}
