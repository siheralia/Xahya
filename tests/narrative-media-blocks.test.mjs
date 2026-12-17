import test from "node:test";
import assert from "node:assert/strict";
import {normalizeBlocks} from "../lib/narrative/core.mjs";
test("solo las referencias internas explícitamente habilitadas pueden formar bloques de imagen",()=>{
 const image={kind:"image",mediaId:10,text:"Escenario"};
 assert.throws(()=>normalizeBlocks([image]));
 assert.deepEqual(normalizeBlocks([image],true),[image]);
 assert.throws(()=>normalizeBlocks([{kind:"image",mediaId:"https://example.com",text:""}],true));
 assert.throws(()=>normalizeBlocks([image,image],true));
 assert.throws(()=>normalizeBlocks(Array.from({length:9},(_,i)=>({...image,mediaId:i+1})),true));
});
