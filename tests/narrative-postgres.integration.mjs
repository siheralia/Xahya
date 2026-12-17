import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import postgres from "@prisma/orm-postgres/runtime";
import contractJson from "../prisma/contract.json" with { type: "json" };

import { Temporal } from "@js-temporal/polyfill";
globalThis.Temporal = Temporal;

const url=process.env.DATABASE_URL;
const db=postgres({contractJson,url});
const sql=statement=>execFileSync("psql",[url,"-X","-v","ON_ERROR_STOP=1","-At","-c",statement],{encoding:"utf8"}).trim();

test("narrative migration: private tables reject direct reads and enforce unique reactions and membership",async()=>{
 assert.equal(sql(`SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'narrative%' AND rowsecurity`),"8");
 assert.equal(sql(`SELECT has_table_privilege('anon','public."narrativePost"','SELECT') OR has_table_privilege('authenticated','public."narrativeMedia"','SELECT')`),"f");
 const scene=await db.orm.public.NarrativeScene.create({ownerId:1,locationId:1,title:"Escena privada",visibility:"PRIVATE",participation:"INVITED"});
 const post=await db.orm.public.NarrativePost.create({sceneId:scene.id,characterId:1,authorId:1,characterName:"A",style:{},body:[{kind:"text",text:"hola"}]});
 await db.orm.public.NarrativeMember.create({sceneId:scene.id,userId:2,status:"APPROVED",characterName:"B"});
 await assert.rejects(db.orm.public.NarrativeMember.create({sceneId:scene.id,userId:2,status:"REQUESTED",characterName:"B"}));
 await db.orm.public.NarrativeReaction.create({postId:post.id,userId:2,emoji:"❤️"});
 await assert.rejects(db.orm.public.NarrativeReaction.create({postId:post.id,userId:2,emoji:"❤️"}));
 sql('DELETE FROM public."character" WHERE id=1');
 assert.equal((await db.orm.public.NarrativePost.where({id:post.id}).first()).characterId,null);
});

test("narrative reservation: concurrent transactions cannot exceed byte quota",async()=>{
 sql('UPDATE public."narrativeMediaBudget" SET "reservedBytes"=8999999990 WHERE id=1');
 async function attempt(){
  return db.transaction(async tx=>{
   const result=await tx.execute(db.raw.sql`
    UPDATE public."narrativeMediaBudget" SET "reservedBytes"="reservedBytes"+8
    WHERE id=1 AND "reservedBytes"+8<=9000000000
   `.affectedCount().build());
   return result.affectedRows===1;
  });
 }
 const results=await Promise.all([attempt(),attempt()]);
 assert.deepEqual(results.sort(),[false,true]);
 assert.equal(sql('SELECT "reservedBytes" FROM public."narrativeMediaBudget" WHERE id=1'),"8999999998");
});
