// Identify the actual image bytes; browsers sometimes infer MIME from the filename.
export function detectRoleImageType(bytes){
 const at=(offset,values)=>values.every((v,i)=>bytes[offset+i]===v);
 if(at(0,[137,80,78,71,13,10,26,10]))return "image/png";
 if(at(0,[255,216,255]))return "image/jpeg";
 if(at(0,[71,73,70,56,55,97])||at(0,[71,73,70,56,57,97]))return "image/gif";
 if(at(0,[82,73,70,70])&&at(8,[87,69,66,80]))return "image/webp";
 return null;
}
