/**
 * The original V1 client keeps rendering every HUD, modal, canvas and item.
 * The timeline transports declarations; it must not become a second UI or
 * second calculator of combat rules.
 */
import type {CombatCommand,CombatState,Side} from "./turn-engine.ts";

export type SharedClockDisplay={
 tick:number;round:number;waitingFor:Side[];
 pa:Record<Side,{used:number;limit:number}>;
 running:Array<{owner:Side;kind:string;startsAtTick:number;endsAtTick:number}>;
};
export type TimelineEncounterResponse={
 mode:"EXPERIMENTAL_V2";state:CombatState;
 viewerSide?:Side|"SPECTATOR";pvp?:boolean;
 timeline:SharedClockDisplay;
 skills?:Array<{id:number;name:string;canTargetSecondary?:boolean}>;
 karma?:Partial<Record<Side,number>>;
 boostStats?:Array<{key:string;label:string}>;
 batches?:number;replayed?:boolean;
};
export type V1TemporalView={
 state:CombatState;permissions:Record<Side,boolean>;
 canMove:Record<Side,boolean>;
 timeline:SharedClockDisplay;
 /** Approved timeline skill IDs returned by authenticated GET only.
  * Undefined on POST: preserve the last known catalog in the view. */
 supportedSkillIds?:number[];
 targetableSkillIds?:number[];
 karma?:Partial<Record<Side,number>>;
 boostStats?:Array<{key:string;label:string}>;
};
export function projectTimelineToV1(
 response:TimelineEncounterResponse,
):V1TemporalView {
 if(response?.mode!=="EXPERIMENTAL_V2"||!response.state||
   !response.timeline||!Array.isArray(response.timeline.waitingFor))
   throw new Error("El servidor no devolvió un estado temporal válido.");
 const viewer=response.viewerSide;
 const permissions={PLAYER:viewer==="PLAYER",NPC:viewer==="NPC"};
 const canMove={PLAYER:false,NPC:false};
 for(const side of ["PLAYER","NPC"] as const){
   const pa=response.timeline.pa?.[side];
   canMove[side]=permissions[side]&&
     response.state.status==="ACTIVE"&&response.state.actors[side].hp>0&&
     !!pa&&pa.used<pa.limit&&response.timeline.waitingFor.includes(side);
 }
 return {state:response.state,permissions,canMove,
   timeline:response.timeline,
   ...(response.karma?{karma:response.karma}:{}),
   ...(response.boostStats?{boostStats:response.boostStats}:{}),
   ...(Array.isArray(response.skills)
     ?{supportedSkillIds:response.skills.map(skill=>skill.id)
       .filter(id=>Number.isSafeInteger(id)&&id>0),
       targetableSkillIds:response.skills.filter(skill=>
         skill.canTargetSecondary===true&&Number.isSafeInteger(skill.id)&&skill.id>0)
         .map(skill=>skill.id)}:{})};
}
export type V1ClientIntent=CombatCommand|{kind:"ADVANCE";requestId?:string};
export type TimelineSubmittedIntent=Record<string,unknown>;
const own=(data:Record<string,unknown>)=>
 Object.fromEntries(Object.entries(data)
   .filter(([key,value])=>key!=="requestId"&&value!==undefined));
/** Translate V1 controls into clock declarations, never resolve a hit here. */
export function v1IntentToTimeline(
 command:V1ClientIntent,
):TimelineSubmittedIntent {
 if(command.kind==="ADVANCE")return {kind:"ADVANCE"};
 if(command.kind==="DEFEND"){
   const d=command;
   const movement=d.planarMove?{planarMove:{...d.planarMove}}:{};
   if(d.defense==="BLOCK"){
     if(!d.weaponSlot)return {kind:"PREPARE_REACTION",defense:"BLOCK",...movement};
     return {kind:"GUARD",weaponSlot:d.weaponSlot,...movement};
   }
   if(d.defense==="NONE")return {kind:"WAIT"};
   if(d.defense==="CONSTRUCTION"){
     if(!d.constructionId)
       throw new Error("Selecciona tu bloque defensivo antes de preparar la postura.");
     return {kind:"PREPARE_REACTION",defense:"CONSTRUCTION",
       constructionId:d.constructionId,...movement};
   }
   if(d.defense==="DODGE"){
     if(!d.predictedCenter)
       throw new Error("Marca una predicción de impacto antes de preparar la esquiva.");
     return {kind:"PREPARE_REACTION",defense:"DODGE",
       predictedCenter:d.predictedCenter,...movement,
       ...(d.dodgeDirection?{dodgeDirection:d.dodgeDirection}:{}) ,
       ...(d.dodgeDirection==="WEAPON"&&d.weaponSlot?{weaponSlot:d.weaponSlot}:{})};
   }
   if(d.defense==="DEFLECT")
     return {kind:"PREPARE_REACTION",defense:"DEFLECT",
       defenseAngle:d.defenseAngle??90,...movement,
       ...(d.predictedCenter?{predictedCenter:d.predictedCenter}:{})};
   if(d.defense==="COUNTER")
     return {kind:"PREPARE_REACTION",defense:"COUNTER",
       counterMagic:d.counterMagic??false,...movement};
   if(d.defense==="ENDURE"||d.defense==="REPEL"||d.defense==="MAGIC_FIELD")
     return {kind:"PREPARE_REACTION",defense:d.defense,...movement};
   throw new Error("La defensa no está admitida por la línea temporal.");
 }
 if(command.kind==="BOOST_KARMA")
   return {kind:"BOOST_KARMA",requestId:command.requestId,
     allocation:{...command.allocation}};
 const payload=own(command as unknown as Record<string,unknown>);
 if(command.kind==="MOVE"&&command.direction===undefined)payload.direction="TOWARD";
 if(command.kind==="CAST_SKILL"||command.kind==="USE_ITEM")
   payload.requestId=command.requestId;
 return payload;
}
