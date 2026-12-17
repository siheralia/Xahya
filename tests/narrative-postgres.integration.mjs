import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import postgres from "@prisma/orm-postgres/runtime";
import { editNarrativePost,narrativeRevision } from "../lib/narrative/edit-post.mjs";
import { reserveMediaLedger } from "../lib/narrative/media-ledger.mjs";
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

test("actual reservation ledger persists ISO timestamps and rolls back on duplicate",async()=>{
 sql('UPDATE public."narrativeMediaBudget" SET "reservedBytes"=0,"issuedCount"=0,"issuedDay"=\'\' WHERE id=1');
 const now=new Date(),day=now.toISOString().slice(0,10);
 const data={userId:1,objectId:"00000000-0000-4000-8000-000000000001",type:"image/webp",size:166514,day,uploadExpiresAt:new Date(now.getTime()+120000).toISOString(),expiresAt:new Date(now.getTime()+600000).toISOString()};
 await reserveMediaLedger(db,data);
 const row=await db.orm.public.NarrativeMedia.where({objectId:data.objectId}).first();
 assert.equal(row.bytes,166514);
 assert.equal(new Date(row.uploadExpiresAt.toString()).toISOString(),data.uploadExpiresAt);
 assert.equal(sql('SELECT "reservedBytes" FROM public."narrativeMediaBudget" WHERE id=1'),"333028");
 await assert.rejects(reserveMediaLedger(db,data));
 assert.equal(sql('SELECT "reservedBytes" FROM public."narrativeMediaBudget" WHERE id=1'),"333028");
});

test("edit own post is atomic, preserves identity and social interactions, validates revision and images",async()=>{
 const scene=await db.orm.public.NarrativeScene.create({ownerId:1,locationId:1,title:"Original",visibility:"PRIVATE",participation:"INVITED",closed:true});
 const post=await db.orm.public.NarrativePost.create({sceneId:scene.id,characterId:2,authorId:1,characterName:"A",style:{dialogueStart:"✧"},body:[{kind:"text",text:"original"}]});
 await db.orm.public.NarrativeMember.create({sceneId:scene.id,userId:2,status:"APPROVED",characterName:"B"});
 const comment=await db.orm.public.NarrativeComment.create({postId:post.id,authorId:2,authorName:"B",body:"hola"});
 const reaction=await db.orm.public.NarrativeReaction.create({postId:post.id,userId:2,emoji:"❤️"});
 const request={postId:post.id,userId:1,revision:narrativeRevision(post),blocks:[{kind:"whatsapp",text:"  *Nuevo*\n— hola",literal:false}],allowNewMedia:false,sceneTitle:"Renombrado"};
 assert.equal((await editNarrativePost(db,{...request,userId:2})).status,404);
 assert.equal((await editNarrativePost(db,request)).status,200);
 const saved=await db.orm.public.NarrativePost.where({id:post.id}).first();
 assert.deepEqual(saved.body,request.blocks);
 assert.equal(saved.characterId,2);assert.equal(saved.authorId,1);
 assert.equal(saved.style.dialogueStart,"✧");assert.ok(saved.style.editedAt);
 assert.equal((await db.orm.public.NarrativeScene.where({id:scene.id}).first()).title,"Renombrado");
 assert.ok(await db.orm.public.NarrativeComment.where({id:comment.id}).first());
 assert.ok(await db.orm.public.NarrativeReaction.where({id:reaction.id}).first());
 assert.equal((await editNarrativePost(db,request)).status,409);
 const media=await db.orm.public.NarrativeMedia.where({objectId:"00000000-0000-4000-8000-000000000001"}).first();
 sql(`UPDATE public."narrativeMedia" SET status='READY',"expiresAt"=now()+interval '1 day' WHERE id=${media.id}`);
 const withImage={...request,sceneTitle:undefined,revision:narrativeRevision(saved),blocks:[...request.blocks,{kind:"image",mediaId:media.id,text:"foto"}]};
 assert.equal((await editNarrativePost(db,withImage)).status,403);
 assert.equal((await editNarrativePost(db,{...withImage,allowNewMedia:true,blocks:[...withImage.blocks,{kind:"image",mediaId:999999,text:"invalid"}]})).status,409);
 assert.equal((await db.orm.public.NarrativeMedia.where({id:media.id}).first()).status,"READY");
 assert.equal((await editNarrativePost(db,{...withImage,allowNewMedia:true})).status,200);
 const attached=await db.orm.public.NarrativePost.where({id:post.id}).first();
 assert.equal((await editNarrativePost(db,{...withImage,revision:narrativeRevision(attached)})).status,200);
 const retained=await db.orm.public.NarrativePost.where({id:post.id}).first();
 assert.equal((await editNarrativePost(db,{...request,sceneTitle:undefined,revision:narrativeRevision(retained)})).status,200);
 assert.equal((await db.orm.public.NarrativeMedia.where({id:media.id}).first()).postId,null);
 assert.equal(sql('SELECT "reservedBytes" FROM public."narrativeMediaBudget" WHERE id=1'),"333028");
});
