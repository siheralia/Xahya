import { NextResponse } from "next/server";
import { cleanupNarrativeMedia } from "@/lib/narrative/media-lifecycle";
export const runtime="nodejs";
export const maxDuration=60;
export const dynamic="force-dynamic";
export async function GET(request:Request){
 const secret=process.env.CRON_SECRET;
 if(!secret||request.headers.get("authorization")!=="Bearer "+secret)return NextResponse.json({error:"Unauthorized"},{status:401});
 try{return NextResponse.json(await cleanupNarrativeMedia())}
 catch(error){console.error("NARRATIVE_CLEANUP",error instanceof Error?error.name:"Unknown");return NextResponse.json({error:"Cleanup failed"},{status:500})}
}
