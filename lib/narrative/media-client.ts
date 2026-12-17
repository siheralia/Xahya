import { detectRoleImageType } from "./media-format.mjs";
// Browser compression for static JPEG/PNG only; preserve animated originals.
export async function prepareRoleImage(file:File):Promise<File>{
 if(file.size>20_000_000)throw Error("La imagen original supera 20 MB");
 const type=detectRoleImageType(new Uint8Array(await file.slice(0,12).arrayBuffer()));
 if(!type)throw Error("El archivo no contiene una imagen PNG, JPG, GIF o WebP válida.");
 if(file.type!==type)file=new File([file],file.name,{type});
 if(file.type==="image/gif"||file.type==="image/webp")return file;
 if(file.type==="image/png"){
  const data=new Uint8Array(await file.arrayBuffer());
  const view=new DataView(data.buffer);
  let pos=8;
  while(pos+12<=data.length){
   const size=view.getUint32(pos);
   const chunk=String.fromCharCode(...data.subarray(pos+4,pos+8));
   if(chunk==="acTL")return file;
   if(chunk==="IDAT")break;
   if(size>data.length-pos-12)throw Error("PNG inválido");
   pos+=size+12;
  }
 }
 const image=await createImageBitmap(file);
 try{
  const ratio=Math.min(1,1920/Math.max(image.width,image.height));
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(1,Math.round(image.width*ratio));canvas.height=Math.max(1,Math.round(image.height*ratio));
  const ctx=canvas.getContext("2d");if(!ctx)return file;
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/webp",0.82));
  if(!blob||blob.type!=="image/webp"||(ratio===1&&blob.size>=file.size))return file;
  return new File([blob],"rol.webp",{type:"image/webp"});
 }finally{image.close()}
}
export async function uploadRoleImage(file:File):Promise<number>{
 const prepared=await prepareRoleImage(file);
 if(prepared.size>3_000_000)throw Error("La imagen supera 3 MB; reduce su tamaño antes de subirla.");
 async function post(body:object){
  const response=await fetch("/api/roles/media",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const data=await response.json();if(!response.ok)throw Error(data.error||"No se pudo subir la imagen");return data;
 }
 const reservation=await post({action:"reserve",type:prepared.type,size:prepared.size});
 const upload=await fetch(reservation.url,{method:"PUT",headers:{"Content-Type":prepared.type},body:prepared,credentials:"omit",referrerPolicy:"no-referrer"});
 if(!upload.ok)throw Error("Cloudflare rechazó la subida");
 const saved=await post({action:"finalize",objectId:reservation.objectId});
 return saved.id;
}
