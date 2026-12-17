import type { db as database } from "../db";
export function reserveMediaLedger(db:typeof database,input:{userId:number;objectId:string;type:string;size:number;day:string;uploadExpiresAt:string;expiresAt:string}):Promise<void>;
