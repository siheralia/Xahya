import test from "node:test";
import assert from "node:assert/strict";
import {normalizeStyle,snapshotStyle,normalizeBlocks,canRead,canReply} from "../lib/narrative/core.mjs";
test("personalización narrativa reutiliza flair y paleta y conserva instantánea",()=>{
 const character={flair:"🐇",themePalette:{accent:"#abcdef",primary:"url(bad)"}};
 const result=snapshotStyle(character,{useFlair:true,dialogueEnd:"」",dialogueColor:"accent"});
 character.themePalette.accent="#123456";
 assert.equal(result.dialogueStart,"🐇");
 assert.equal(result.dialogueEnd,"」");
 assert.deepEqual(result.palette,{accent:"#abcdef"});
 assert.equal(normalizeStyle({dialogueStart:"a\nb"}).dialogueStart,"—");
});
test("escritos estructurados, sin HTML ejecutable ni imágenes sin autorización",()=>{
 assert.deepEqual(normalizeBlocks([{kind:"dialogue",text:"hola"}]),[{kind:"dialogue",text:"hola"}]);
 assert.throws(()=>normalizeBlocks([{kind:"image",text:"arbitrary"}]));
 assert.throws(()=>normalizeBlocks([{kind:"text",text:"a".repeat(30001)}]));
});
test("privacidad y cierre de escena",()=>{
 const scene={ownerId:1,visibility:"PRIVATE",participation:"SOLO",closed:false};
 assert.equal(canRead(scene,2),false);
 assert.equal(canReply(scene,1),true);
 assert.equal(canReply({...scene,closed:true},1),false);
 assert.equal(canReply({...scene,visibility:"PUBLIC"},2),false);
 assert.equal(canReply({...scene,visibility:"PUBLIC",participation:"OPEN"},2),true);
});
