import type { db as database } from "../db";
export function narrativeRevision(post:{body:unknown;style:unknown}):string;
export function editNarrativePost(db:typeof database,input:{postId:number;userId:number;revision:unknown;blocks:unknown;allowNewMedia:boolean;sceneTitle?:unknown}):Promise<{status:number;error?:string;sceneId?:number}>;
