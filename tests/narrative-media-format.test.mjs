import test from "node:test";
import assert from "node:assert/strict";
import { detectRoleImageType } from "../lib/narrative/media-format.mjs";
test("recognizes WebP regardless of file extension and rejects unsupported bytes",()=>{
 assert.equal(detectRoleImageType(Uint8Array.from([82,73,70,70,0,0,0,0,87,69,66,80])),"image/webp");
 assert.equal(detectRoleImageType(Uint8Array.from([137,80,78,71,13,10,26,10])),"image/png");
 assert.equal(detectRoleImageType(new Uint8Array(12)),null);
});
