export const MAX_MEDIA_BYTES:number;
export const MEDIA_TYPES:readonly string[];
export type R2Config={endpoint:string;bucket:string;accessKey:string;secretKey:string};
export function configFromEnv(env?:Record<string,string|undefined>):R2Config;
export function validateMedia(type:string,size:number):void;
export function signedObjectUrl(config:R2Config,options:{method:"PUT"|"GET"|"HEAD"|"DELETE";key:string;type?:string;size?:number;expires?:number;now?:Date}):string;
export function matchesImageSignature(bytes:Uint8Array,type:string):boolean;
