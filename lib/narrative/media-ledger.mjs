// Shared with the PostgreSQL integration tests; database-only, no R2 credentials.
export async function reserveMediaLedger(db,{userId,objectId,type,size,day,uploadExpiresAt,expiresAt}){
 const hold=size*2;
 return db.transaction(async tx=>{
  const result=await tx.execute(db.raw.sql`
   UPDATE public."narrativeMediaBudget"
   SET "reservedBytes"="reservedBytes"+${hold},
       "issuedCount"=CASE WHEN "issuedDay"=${day} THEN "issuedCount"+1 ELSE 1 END,
       "issuedDay"=${day}
   WHERE id=1 AND "reservedBytes"+${hold}<=9000000000
     AND ("issuedDay"<> ${day} OR "issuedCount"<3000)
  `.affectedCount().build());
  if(result.affectedRows!==1)throw Error("NARRATIVE_GLOBAL_QUOTA");
  const own=await tx.orm.public.NarrativeMedia.where({ownerId:userId,issuedDay:day}).all();
  if(own.length>=30)throw Error("NARRATIVE_USER_QUOTA");
  // Avoid passing JS Date objects to the ORM's Temporal timestamp codec.
  const inserted=await tx.execute(db.raw.sql`
   INSERT INTO public."narrativeMedia" ("ownerId","objectId","mimeType",bytes,"issuedDay","uploadExpiresAt","expiresAt")
   VALUES (${userId},${objectId},${type},${size},${day},${uploadExpiresAt}::timestamptz,${expiresAt}::timestamptz)
  `.affectedCount().build());
  if(inserted.affectedRows!==1)throw Error("NARRATIVE_RESERVATION_INSERT");
 });
}
