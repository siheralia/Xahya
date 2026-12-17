import test from "node:test";
import assert from "node:assert/strict";
import {normalizeBlocks} from "../lib/narrative/core.mjs";
test("flat posts preserve pasted content, Unicode, indentation, trailing spaces and WhatsApp delimiters",()=>{
 const text="  ┌ ✧ ┐\n\n*Título*\n> Una acción\n— Diálogo  \n";
 const body=[{kind:"whatsapp",text,literal:false}];
 assert.deepEqual(normalizeBlocks(body),body);
 assert.deepEqual(normalizeBlocks([{kind:"whatsapp",text,literal:true}]),[{kind:"whatsapp",text,literal:true}]);
 assert.deepEqual(normalizeBlocks([{kind:"whatsapp",text}]),body);
});
test("flat mode allows only one initial raw text block and verified image references afterwards",()=>{
 const block={kind:"whatsapp",text:"hola",literal:false};
 const image={kind:"image",mediaId:7,text:""};
 assert.deepEqual(normalizeBlocks([block,image],true),[block,image]);
 assert.throws(()=>normalizeBlocks([block,image]));
 assert.throws(()=>normalizeBlocks([block,{kind:"action",text:"hola"}]));
 assert.throws(()=>normalizeBlocks([block,block]));
 assert.throws(()=>normalizeBlocks([image,block],true));
 assert.throws(()=>normalizeBlocks([{...block,literal:"true"}]));
 assert.throws(()=>normalizeBlocks([{...block,text:" ".repeat(30)}]));
 assert.throws(()=>normalizeBlocks([{...block,text:"x".repeat(30001)}]));
});
