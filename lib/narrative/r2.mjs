// Server-only SigV4 signing for a private R2 bucket. No SDK or client-side credentials.
import {createHash,createHmac} from "node:crypto";
export const MAX_MEDIA_BYTES=3_000_000;
export const MEDIA_TYPES=Object.freeze(["image/webp","image/gif","image/jpeg","image/png"]);
const enc=s=>encodeURIComponent(s).replace(/[!'()*]/g,c=>"%"+c.charCodeAt(0).toString(16).toUpperCase());
const hmac=(key,value)=>createHmac("sha256",key).update(value).digest();
const hash=value=>createHash("sha256").update(value).digest("hex");
export function configFromEnv(env=process.env){
 const endpoint=new URL(env.R2_ENDPOINT?.trim()||"https://invalid.invalid");
 const bucket=env.R2_BUCKET_NAME?.trim()||env.R2_BUCKET?.trim();
 if(endpoint.protocol!=="https:"||! /^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(endpoint.hostname)||endpoint.port||endpoint.username||endpoint.password||endpoint.pathname!=="/"||endpoint.search||endpoint.hash||!bucket||! /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)||!env.R2_ACCESS_KEY_ID||!env.R2_SECRET_ACCESS_KEY)throw Error("Configuración R2 incompleta o inválida");
 if(env.R2_BUCKET_NAME&&env.R2_BUCKET&&env.R2_BUCKET_NAME.trim()!==env.R2_BUCKET.trim())throw Error("Nombres de bucket incompatibles");
 return {endpoint:endpoint.origin,bucket,accessKey:env.R2_ACCESS_KEY_ID.trim(),secretKey:env.R2_SECRET_ACCESS_KEY.trim()};
}
export function validateMedia(type,size){
 if(!MEDIA_TYPES.includes(type)||!Number.isSafeInteger(size)||size<1||size>MAX_MEDIA_BYTES)throw Error("Formato o tamaño inválido");
}
export function signedObjectUrl(config,{method,key,type,size,expires=120,now=new Date()}){
 if(!["PUT","GET","HEAD","DELETE"].includes(method)||!/^roles\/(?:pending|published)\/[0-9a-f-]{36}$/.test(key)||!Number.isInteger(expires)||expires<1||expires>600)throw Error("Solicitud R2 inválida");
 if(method==="PUT")validateMedia(type,size);
 const url=new URL(config.endpoint);
 const path="/"+[config.bucket,...key.split("/")].map(enc).join("/");
 const date=now.toISOString().replace(/[:-]|\.\d{3}/g,"");
 const day=date.slice(0,8),scope=day+"/auto/s3/aws4_request";
 const headers={host:url.host};
 if(method==="PUT"){headers["content-length"]=String(size);headers["content-type"]=type;if(key.startsWith("roles/published/"))headers["cache-control"]="private, no-store";}
 const names=Object.keys(headers).sort(),signedHeaders=names.join(";");
 const canonicalHeaders=names.map(k=>k+":"+headers[k]+"\n").join("");
 const params={"X-Amz-Algorithm":"AWS4-HMAC-SHA256","X-Amz-Credential":config.accessKey+"/"+scope,"X-Amz-Date":date,"X-Amz-Expires":String(expires),"X-Amz-SignedHeaders":signedHeaders};
 const query=Object.keys(params).sort().map(k=>enc(k)+"="+enc(params[k])).join("&");
 const request=[method,path,query,canonicalHeaders,signedHeaders,"UNSIGNED-PAYLOAD"].join("\n");
 const signingKey=hmac(hmac(hmac(hmac("AWS4"+config.secretKey,day),"auto"),"s3"),"aws4_request");
 const signature=createHmac("sha256",signingKey).update(["AWS4-HMAC-SHA256",date,scope,hash(request)].join("\n")).digest("hex");
 return config.endpoint+path+"?"+query+"&X-Amz-Signature="+signature;
}
// Preliminary signature check only; production finalization must also validate the decoded image and dimensions.
export function matchesImageSignature(bytes,type){
 if(!(bytes instanceof Uint8Array))return false;
 const at=(offset,values)=>values.every((v,i)=>bytes[offset+i]===v);
 if(type==="image/png")return at(0,[137,80,78,71,13,10,26,10]);
 if(type==="image/jpeg")return at(0,[255,216,255]);
 if(type==="image/gif")return at(0,[71,73,70,56,55,97])||at(0,[71,73,70,56,57,97]);
 if(type==="image/webp")return at(0,[82,73,70,70])&&at(8,[87,69,66,80]);
 return false;
}
