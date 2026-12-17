export function narrativeMediaEnabled(role:string){
 return role==="ADMIN" || process.env.NARRATIVE_R2_ENABLED==="true";
}
