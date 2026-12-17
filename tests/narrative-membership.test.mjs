import test from "node:test";
import assert from "node:assert/strict";
import {canRead,canReply} from "../lib/narrative/core.mjs";
test("invitaciones privadas no filtran escritos ni medios a solicitantes",()=>{
 const scene={ownerId:1,visibility:"PRIVATE",participation:"INVITED",closed:false};
 assert.equal(canRead(scene,2),false);
 assert.equal(canRead(scene,2,"REQUESTED"),false);
 assert.equal(canRead(scene,2,"APPROVED"),true);
 assert.equal(canReply(scene,2,"APPROVED"),true);
 assert.equal(canReply({...scene,closed:true},2,"APPROVED"),false);
 assert.equal(canReply({...scene,participation:"SOLO"},2,"APPROVED"),false);
});
test("rol público con aprobación permite leer pero no responder hasta aceptar",()=>{
 const scene={ownerId:1,visibility:"PUBLIC",participation:"APPROVAL",closed:false};
 assert.equal(canRead(scene,2,"REQUESTED"),true);
 assert.equal(canReply(scene,2,"REQUESTED"),false);
 assert.equal(canReply(scene,2,"APPROVED"),true);
 assert.equal(canReply(scene,1),true);
});
