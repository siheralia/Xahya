import test from "node:test";
import assert from "node:assert/strict";
import {configFromEnv,signedObjectUrl,validateMedia,matchesImageSignature} from "../lib/narrative/r2.mjs";
const config=configFromEnv({R2_ENDPOINT:"https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com",R2_BUCKET:"xahya-media",R2_ACCESS_KEY_ID:"test",R2_SECRET_ACCESS_KEY:"dummy"});
const key="roles/pending/12345678-1234-1234-1234-123456789abc";
test("R2 private URLs bind method, path, MIME and exact content length",()=>{
 const options={method:"PUT",key,type:"image/gif",size:100,now:new Date("2026-12-17T16:00:00Z")};
 const url=new URL(signedObjectUrl(config,options));
 assert.equal(url.pathname,"/xahya-media/"+key);
 assert.equal(url.searchParams.get("X-Amz-SignedHeaders"),"content-length;content-type;host");
 assert.equal(url.searchParams.get("X-Amz-Expires"),"120");
 assert.match(url.searchParams.get("X-Amz-Signature"),/^[0-9a-f]{64}$/);
 assert.notEqual(signedObjectUrl(config,options),signedObjectUrl(config,{...options,size:101}));
 assert.notEqual(signedObjectUrl(config,options),signedObjectUrl(config,{...options,method:"GET"}));
 assert.throws(()=>signedObjectUrl(config,{...options,key:"../private"}));
 assert.throws(()=>validateMedia("image/svg+xml",100));
 assert.throws(()=>validateMedia("image/webp",3000001));
 assert.throws(()=>configFromEnv({R2_ENDPOINT:"https://evil.example",R2_BUCKET:"xahya-media",R2_ACCESS_KEY_ID:"x",R2_SECRET_ACCESS_KEY:"y"}));
});
test("preliminary image signatures reject incorrect type",()=>{
 const gif=Uint8Array.from([71,73,70,56,57,97]);
 assert.equal(matchesImageSignature(gif,"image/gif"),true);
 assert.equal(matchesImageSignature(gif,"image/png"),false);
});
