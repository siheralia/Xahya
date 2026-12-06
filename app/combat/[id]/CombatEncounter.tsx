"use client";
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import Link from "next/link";
import CombatSkillLoadout from "./CombatSkillLoadout";
import CombatCharacterHud, {type CombatPanel} from "./CombatCharacterHud";
import CombatDialog from "./CombatDialog";
import CombatEquipmentStatus from "./CombatEquipmentStatus";
import {combatEquipmentCounts,recentEquipmentEvents} from "@/lib/combat/equipment-feedback";
import {activeCombatStatusViews} from "@/lib/combat/active-status-summary";
import CombatMusicPlayer from "@/components/music/CombatMusicPlayer";
import { hasCriticalCombatHealth } from "@/lib/combat/music-tempo.mjs";
import CombatTopDownPlane,{type FieldMode} from "./CombatTopDownPlane";
import CombatVerticalActionPlane from "./CombatVerticalActionPlane";
import {fieldPosition,fieldDistance} from "@/lib/combat/field-plane";
import {combatWeaponOperational} from "@/lib/combat/weapon-readiness";
import {offhandArmorShield} from "@/lib/items/combat-wearables";
import {combatChargeBalance} from "@/lib/combat/charge-pools";
import {combatResourceRequestKey} from "@/lib/combat/resource-request-key";
import {projectTimelineToV1,v1IntentToTimeline,type SharedClockDisplay} from "@/lib/combat/v1-temporal-client";
import {summarizeIncomingDamage} from "@/lib/combat/incoming-damage";
import {activeChaosField,chaosRotationDegrees} from "@/lib/combat/chaos-fusion";
import {friendlyMicroKey} from "@/lib/effects/micro-labels";
import {Footprints, Shield, ShieldCheck, Hand, Swords, WandSparkles, Box, Ban, Sparkles, Activity, Target, RefreshCw, Gauge, Plus, MoveUpRight, Send, Undo2, Eye, ChevronDown, X, Info} from "lucide-react";
import { narrateCombat } from "@/lib/combat/narration";
import type {CombatSkillPreview} from "@/lib/combat/skill-preview";
import { BASIC_MAGIC_AREA_RADIUS, BASIC_MAGIC_MANA_COST, BASIC_MAGIC_RANGE_METERS, magicHintCells } from "@/lib/combat/magic-area";
import {angularAreaSvgPath,isOrientedCombatArea} from "@/lib/combat/skill-area";
import {
  actionPoints, basicCounterAttack, canAct, canStartComposite, defaultAttackSource, deflectionAlignment, effectiveCombatSpeed, effectiveWeaponReachMeters, physicalAttackStart, remainingAp, turnTicks, weaponForSource,
  type CombatCommand, type CombatState, type DefenseChoice, type PhysicalAttackSource, type Point, type Side,
} from "@/lib/combat/turn-engine";

type View = {state:CombatState;timeline?:SharedClockDisplay;supportedSkillIds?:number[];targetableSkillIds?:number[];karma?:Partial<Record<Side,number>>;
 boostStats?:Array<{key:string;label:string}>;permissions:{PLAYER:boolean;NPC:boolean};
 canMove:{PLAYER:boolean;NPC:boolean}};
const options: Array<{value:DefenseChoice,label:string,description:string}> = [
 {value:"DODGE",label:"Esquivar",description:"Precisión vs Esquive"},
 {value:"BLOCK",label:"Bloquear",description:"STR vs CON; desgaste del arma o escudo"},
 {value:"ENDURE",label:"Resistir",description:"STR vs CON"},
 {value:"REPEL",label:"Repeler",description:"STR vs STR; empuje"},
 {value:"DEFLECT",label:"Desviar",description:"STR vs AGI y orientación de guardia"},
 {value:"MAGIC_FIELD",label:"Campo defensivo mágico",description:"DEF mágica vs ataque mágico y ventajas por tipo de campo"},
 {value:"CONSTRUCTION",label:"Bloque de construcción",description:"Interceptar usando una barrera colocada en el terreno"},
 {value:"NONE",label:"No reaccionar",description:"Recibir el impacto sin respuesta activa"},
 {value:"COUNTER",label:"Intercambiar golpes",description:"Recibir el ataque completo mientras lanzas un ataque básico propio. Cuesta 1 PA y los ticks de ese ataque."},
];
const defenseIcons:Record<DefenseChoice,typeof Footprints>={
 DODGE:Footprints,BLOCK:Shield,ENDURE:ShieldCheck,REPEL:MoveUpRight,
 DEFLECT:Swords,MAGIC_FIELD:WandSparkles,CONSTRUCTION:Box,COUNTER:Swords,NONE:Ban,
};
const defaultPath:Point[]=[{x:0.1,y:0.5},{x:0.9,y:0.5}];
const attackNames={CUT:"Corte",BLUNT:"Contundente",PIERCE:"Penetración"} as const;
const fieldNames={CONCENTRATED:"Concentrada",DISPERSED:"Dispersa",SOLID:"Sólida"} as const;
function attackDirection(points:Point[]):string {
 const first=points[points.length-2],last=points[points.length-1];
 if(!first||!last)return "indeterminada";
 const x=Math.abs(last.x-first.x),y=Math.abs(last.y-first.y);
 return x>y*1.8?"lateral":y>x*1.8?"vertical":"diagonal";
}
function guardHint(alignment:number):string {
 if(alignment>=0.75)return "Favorable";
 if(alignment>=0.45)return "Intermedia";
 return "Desfavorable";
}
function Fighter({name,side,state,timeline}:{name:string;side:Side;state:CombatState;timeline?:SharedClockDisplay}) {
 const f=state.actors[side];
 return <div className="rounded-xl border border-zinc-700 bg-zinc-900/80 p-4">
  <p className="font-bold">{name}</p>
  {side==="NPC"&&state.trainingNpc&&<div className="mt-2 space-y-1 text-xs text-zinc-300">
    <p><span className="text-amber-300">Raza:</span> {state.trainingNpc.race.name}</p>
    <p><span className="text-amber-300">Perks raciales:</span> {state.trainingNpc.racialPerks?.length?state.trainingNpc.racialPerks.map(p=>p.name+(p.mechanical?"":" (narrativo)")).join(", "):state.trainingNpc.extraPerks?"Sin perks raciales activos":"Formato anterior"}</p>
    <p><span className="text-cyan-300">Tres perks adicionales:</span> {(state.trainingNpc.extraPerks??state.trainingNpc.perks??[]).map(p=>p.name+("mechanical" in p&&p.mechanical===false?" (sin efecto en combate)":"")).join(", ")}</p>
    <p><span className="text-violet-300">Habilidades públicas:</span> {state.trainingNpc.skills.length?state.trainingNpc.skills.map(p=>p.name).join(", "):"Sin habilidades compatibles"}</p>
  </div>}
  <div className="mt-3 flex items-center justify-between text-sm"><span>❤️ HP</span>
   <span>{f.hp}/{f.maxHp}</span></div>
  <div className="mt-1 h-2 overflow-hidden rounded bg-zinc-700">
   <div className="h-full bg-rose-400 transition-all" style={{width:(100*f.hp/f.maxHp)+"%"}}/>
  </div>
  <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-zinc-300">
   <span>{timeline?"Reloj: t"+timeline.tick:"Ticks: "+f.spentTicks+"/100"}</span>
   <span>PA: {timeline?Math.max(0,timeline.pa[side].limit-timeline.pa[side].used):remainingAp(f)}/{timeline?.pa[side].limit??actionPoints(f.constitution)}</span>
   <span>AGI: {f.agility}</span>
   <span>{turnTicks(f)} ticks/acción</span>
   <span>STR: {f.strength}</span>
   <span>CON: {f.constitution}</span>
   {(["MAIN_HAND","OFF_HAND"] as const).map(slot=>{
    const weapon=slot==="MAIN_HAND"?f.equippedWeapon:f.offhandWeapon;
    const shield=slot==="OFF_HAND"&&!weapon?offhandArmorShield(f.equippedWearables):undefined;
    const tool=weapon??shield;
    const resistance=tool?.materialPhysicalResistance&&tool.materialPhysicalResistance>0
     ?tool.materialPhysicalResistance:100;
    return <span key={slot} className="col-span-2">
     {slot==="MAIN_HAND"?"Mano principal":"Mano secundaria"}: {tool
      ?tool.name+(shield?" (escudo)":"")+" · "+(tool.durability??f.weaponIntegrity)+"/100 durabilidad"+
        ((shield?shield.durability>0:combatWeaponOperational(weapon))?"":" · ROTA (no utilizable)")+
        " · resistencia "+resistance+
        (tool.materialName?" ("+tool.materialName+")":" (neutra)")
      :"Libre"}
    </span>;
   })}
   <span>Masa: {f.massKg} kg</span>
   {state.mana?.[side]&&<span className="font-semibold text-violet-300">Maná combate: {state.mana[side].current}/{state.mana[side].max}</span>}
  </div>
 </div>;
}
export default function CombatEncounter({id,mode="LEGACY"}:{id:string;mode?:"LEGACY"|"TIMELINE"}) {
 const temporal=mode==="TIMELINE";
 const [view,setView]=useState<View|null>(null);
 const [hudOpen,setHudOpen]=useState(false);
 const [opponentInView,setOpponentInView]=useState(true);
 const [opponentMiniOpen,setOpponentMiniOpen]=useState(false);
 const opponentCardRef=useRef<HTMLDivElement|null>(null);
 const [attackOptionsOpen,setAttackOptionsOpen]=useState(false);
 const [constructionOptionsOpen,setConstructionOptionsOpen]=useState(false);
 const [panel,setPanel]=useState<CombatPanel>("none");
 const [skillCategory,setSkillCategory]=useState<string|null>(null);
 const [characterData,setCharacterData]=useState<any>(null);
 const [characterDataError,setCharacterDataError]=useState("");
 const [advancingNpc,setAdvancingNpc]=useState(false);
 const lastNpcAdvance=useRef("");
 const [dataSaver,setDataSaver]=useState(false);
 const snapshotEtag=useRef<string|null>(null);
 // Late polls may not overwrite an accepted action response.
 const snapshotSequence=useRef(0);
 useEffect(()=>{
  try{setDataSaver(window.localStorage.getItem("xahya:combat:data-saver")==="1");}
  catch{/* Private browsing may disable storage; the toggle still works. */}
 },[]);
 function toggleDataSaver(){
  const next=!dataSaver;
  setDataSaver(next);
  try{window.localStorage.setItem("xahya:combat:data-saver",next?"1":"0");}
  catch{/* No persistence when storage is blocked. */}
 }
 const openPanel=useCallback((next:CombatPanel,category:string|null=null)=>{
  setPanel(next);if(next==="skills")setSkillCategory(category);
  setHudOpen(false);
 },[]);
 const closePanel=useCallback(()=>setPanel("none"),[]);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [shareStatus,setShareStatus]=useState("");
 const [actionFeedback,setActionFeedback]=useState("");
 const [dismissedIncomingNotice,setDismissedIncomingNotice]=useState("");
 const [narrativeCopyStatus,setNarrativeCopyStatus]=useState("");
 const [side,setSide]=useState<Side>("PLAYER");
 useEffect(()=>{setPreparedAreaSkill(null);setFieldMove(null);setConstructionFieldPoint(null);},[side]);
 const [attackSource,setAttackSource]=useState<PhysicalAttackSource>("MAIN_HAND");
 const [recoverSlot,setRecoverSlot]=useState<"MAIN_HAND"|"OFF_HAND">("MAIN_HAND");
 const [blockWeaponSlot,setBlockWeaponSlot]=useState<"MAIN_HAND"|"OFF_HAND">("MAIN_HAND");
 const [attackMode,setAttackMode]=useState<"PHYSICAL"|"MAGIC_AREA"|"RANGED"|"THROW">("PHYSICAL");
 const [preparedAreaSkill,setPreparedAreaSkill]=useState<CombatSkillPreview|null>(null);


 const [areaCenter,setAreaCenter]=useState<Point|null>(null);
 const [areaAngleDegrees,setAreaAngleDegrees]=useState(0);
 // Measured ballistic heights are explicit player choices, independent of
 // the defender-facing canvas marker. No old ranged attack is backfilled.
 const [projectileLaunchHeight,setProjectileLaunchHeight]=useState(1.5);
 const [projectileImpactHeight,setProjectileImpactHeight]=useState(1.5);
 const [projectileArcRise,setProjectileArcRise]=useState(0);
 const [constructionCenter,setConstructionCenter]=useState<Point|null>(null);
 const [constructionFieldPoint,setConstructionFieldPoint]=useState<Point|null>(null);
 const [constructionHeightMeters,setConstructionHeightMeters]=useState(5);
 // No assumed physical dimensions: a BLOCK only becomes a world obstacle
 // when the player explicitly chooses both horizontal radius and height.
 const [constructionFootprintRadiusMeters,setConstructionFootprintRadiusMeters]=useState("");
 const [constructionSolidHeightMeters,setConstructionSolidHeightMeters]=useState("");
 const [fieldMode,setFieldMode]=useState<FieldMode>("MOVE");
 const [fieldMove,setFieldMove]=useState<Point|null>(null);
 const [movementPlan,setMovementPlan]=useState<"MOVE_ONLY"|"MOVE_BEFORE"|"MOVE_AFTER">("MOVE_ONLY");
 const [constructionMaterials,setConstructionMaterials]=useState<Partial<Record<Side,string[]>>>({});
 const [constructionSkills,setConstructionSkills]=useState<Partial<Record<Side,CombatSkillPreview[]>>>({});
 const [constructionForm,setConstructionForm]=useState<"FIELD"|"BLOCK">("FIELD");
 const [constructionLabel,setConstructionLabel]=useState("");
 const [attackTargetId,setAttackTargetId]=useState("");
 const [summonChosenStats,setSummonChosenStats]=useState<Record<string,string>>({});
 const [summonChosenStatuses,setSummonChosenStatuses]=useState<Record<string,string>>({});
 const [karmaAllocation,setKarmaAllocation]=useState<Record<string,number>>({});
 const [defenseConstruction,setDefenseConstruction]=useState("");
 const karmaRequestRef=useRef<{key:string;id:string}|null>(null);
 const [predictedCenter,setPredictedCenter]=useState<Point|null>(null);
 const [meters,setMeters]=useState(1);
 const [moveDirection,setMoveDirection]=useState<"TOWARD"|"AWAY"|"WEAPON">("TOWARD");
 const [points,setPoints]=useState<Point[]>(defaultPath);
 const [drawing,setDrawing]=useState(false);
 const [defense,setDefense]=useState<DefenseChoice>("DODGE");
 const [temporalDefenseOpen,setTemporalDefenseOpen]=useState(false);
 const [temporalDodgeMoves,setTemporalDodgeMoves]=useState(true);
 const [temporalDrawnDefense,setTemporalDrawnDefense]=useState(false);
 const [counterMagic,setCounterMagic]=useState(false);
 const [dodgeDirection,setDodgeDirection]=useState<"AWAY"|"TOWARD"|"WEAPON">("AWAY");
 const [angle,setAngle]=useState(90);
 const [guardDrawing,setGuardDrawing]=useState(false);
 const [flash,setFlash]=useState(false);
 const lastResolution=useRef("");
 const canvas=useRef<SVGSVGElement|null>(null);
 const reactionSectionRef=useRef<HTMLDivElement|null>(null);
 const castRequestRef=useRef<{key:string;id:string}|null>(null);
 const itemRequestRef=useRef<{key:string;id:string}|null>(null);
 // Retain the same request ID after a network failure or repeated tap while
 // the rendered combat snapshot has not changed. A genuine next action gets
 // a new ID after the server response updates the snapshot.
 const actionRequestRef=useRef<{key:string;id:string}|null>(null);
 const load=useCallback(async()=>{
  const sequence=++snapshotSequence.current;
  try {
   const headers:Record<string,string>={};
   if(snapshotEtag.current)headers["If-None-Match"]=snapshotEtag.current;
   const endpoint="/api/combat/"+id+(temporal?"/timeline":"/actions");
   const r=await fetch(endpoint,{cache:"no-store",headers});
   if(sequence!==snapshotSequence.current)return;
   // An unchanged encounter is a header-only response, not an error or JSON.
   if(r.status===304)return;
   const payload=await r.json();
   if(!r.ok)throw new Error(payload.error??"Error al consultar el combate.");
   const data:View=temporal?projectTimelineToV1(payload):payload;
   if(sequence!==snapshotSequence.current)return;
   snapshotEtag.current=r.headers.get("etag");
   setView(previous=>previous?.state.status==="FINISHED"&&data.state.status!=="FINISHED"?previous:data);
   if(!data.permissions.PLAYER&&data.permissions.NPC)setSide("NPC");
   const events=(data.state as CombatState).log;
   const last=events.filter(e=>e.kind==="RESOLVE").at(-1);
   const key=last?last.tick+":"+last.summary+":"+last.defense:"";
   if(key&&lastResolution.current&&key!==lastResolution.current) {
    setFlash(true);
    window.setTimeout(()=>setFlash(false),330);
   }
   if(key)lastResolution.current=key;
   // A successful background poll must never erase a rejected player action.
  }catch(e){
   // An obsolete poll must not replace newer action feedback with a late
   // network error. The active request still reports real failures.
   if(sequence===snapshotSequence.current)
    setError(e instanceof Error?e.message:"No se pudo cargar el combate.");
  }
 },[id,temporal]);
 const onConstructionMaterialsChange=useCallback((owner:Side,materials:string[])=>{
  setConstructionMaterials(previous=>({...previous,[owner]:materials}));
 },[]);
 const onConstructionSkillsChange=useCallback((owner:Side,skills:CombatSkillPreview[])=>{
  setConstructionSkills(previous=>({...previous,[owner]:skills}));
 },[]);
 useEffect(()=>{
  const node=opponentCardRef.current;
  if(!node||typeof IntersectionObserver==="undefined")return;
  const observer=new IntersectionObserver(entries=>{
   setOpponentInView(Boolean(entries[0]?.isIntersecting));
  },{threshold:0.1});
  observer.observe(node);
  return ()=>observer.disconnect();
 },[Boolean(view?.state)]);
 const encounterFinished=view?.state.status==="FINISHED";
 useEffect(()=>{
  if(encounterFinished)return; // Once FINISHED, no more background requests.
  // Background tabs do not need polling; refresh immediately when returning.
  const refreshWhenVisible=()=>{if(document.visibilityState==="visible")void load();};
  refreshWhenVisible();
  const handle=window.setInterval(refreshWhenVisible,dataSaver?30000:3500);
  document.addEventListener("visibilitychange",refreshWhenVisible);
  return ()=>{
   window.clearInterval(handle);
   document.removeEventListener("visibilitychange",refreshWhenVisible);
  };
 },[load,encounterFinished,dataSaver]);
 async function submit(command:CombatCommand | {kind:"ADVANCE";requestId?:string}) {
  if(busy)return;
  // The request ID travels in the payload, never in an untrusted server-side
  // inference. Retries of the same action and initiative state reuse it.
  let outgoing:CombatCommand | {kind:"ADVANCE";requestId?:string}=command;
  const snapshot=view?.state;
  if(command.kind==="ADVANCE"){
   const key=[id,snapshot?.round??0,snapshot?.tick??0,
    snapshot?.actors.NPC.spentTicks??0,snapshot?.actors.PLAYER.spentTicks??0,
    snapshot?.actors.NPC.spentAp??0].join(":");
   outgoing={...command,requestId:"npc-advance-"+key};
  }else if(["MOVE","WAIT","ATTACK","DEFEND","COMMAND_SUMMON"].includes(command.kind)){
   const key=JSON.stringify([id,side,snapshot?.round,snapshot?.tick,
    snapshot?.actors[side].spentTicks,snapshot?.actors[side].spentAp,
    snapshot?.pending?.launchedAtTick,snapshot?.log.at(-1)?.summary,command]);
   const storageKey="xahya-pending-combat:"+id+":"+side;
   let previous=actionRequestRef.current;
   // sessionStorage survives a tab reload after a lost response; never rely on
   // it for authorization or correctness (the server checks the real ledger).
   if(!previous){
    try{
     const saved=window.sessionStorage.getItem(storageKey);
     if(saved){
      const candidate=JSON.parse(saved) as {key?:unknown;id?:unknown};
      if(typeof candidate.key==="string"&&typeof candidate.id==="string")
       previous={key:candidate.key,id:candidate.id};
     }
    }catch{ /* Restricted storage is optional. */ }
   }
   const requestId=previous?.key===key?previous.id:crypto.randomUUID();
   actionRequestRef.current={key,id:requestId};
   try{window.sessionStorage.setItem(storageKey,JSON.stringify({key,id:requestId}));}
   catch{ /* A request ID is still retained in memory. */ }
   outgoing={...command,requestId};
  }
  setBusy(true);setError("");setActionFeedback("");
  try {
   const commandPayload=temporal?v1IntentToTimeline(outgoing):outgoing;
   const requestId=outgoing.requestId??crypto.randomUUID();
   // The timeline route authenticates its owner; the browser's side is never
   // used as authority. An old V1 encounter keeps its original protocol.
   const endpoint="/api/combat/"+id+(temporal?"/timeline":"/actions");
   ++snapshotSequence.current;
   const r=await fetch(endpoint,{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify(temporal
      ?{command:commandPayload,requestId}
      :{side,command:commandPayload}),
   });
   const data=await r.json();
   if(!r.ok)throw new Error(data.error??"Acción rechazada");
   snapshotEtag.current=null;
   const nextView:View|null=temporal?projectTimelineToV1(data):null;
   setView(v=>nextView?{...nextView,
     supportedSkillIds:nextView.supportedSkillIds??v?.supportedSkillIds,
     targetableSkillIds:nextView.targetableSkillIds??v?.targetableSkillIds,
     karma:nextView.karma??v?.karma,
     boostStats:nextView.boostStats??v?.boostStats}:
     (v?{...v,state:data.state}:v));
   // Basic actions also need immediate outcome feedback. Previously only
   // skills, consumables and karma showed a response near the controls.
   if(["MOVE","WAIT","ATTACK","DEFEND","COMMAND_SUMMON"].includes(command.kind)){
    const before=snapshot?.log.at(-1);
    const latest=(data.state as CombatState).log.at(-1);
    if(temporal&&data.batches===0)
     setActionFeedback("Acción reservada en el reloj. Se resolverá cuando corresponda.");
    else if(latest&&(!before||before.tick!==latest.tick||before.summary!==latest.summary))
     setActionFeedback("Resultado reciente: "+latest.summary);
   }
   if(["MOVE","WAIT","ATTACK","DEFEND","COMMAND_SUMMON"].includes(command.kind)){
    actionRequestRef.current=null;
    try{window.sessionStorage.removeItem("xahya-pending-combat:"+id+":"+side);}
    catch{ /* Storage may be unavailable. */ }
   }
   if(command.kind==="BOOST_KARMA"){
    setKarmaAllocation({});karmaRequestRef.current=null;void load();
   }
   if(command.kind==="DEFEND")setPredictedCenter(null);
   if(command.kind==="ATTACK"||command.kind==="CAST_SKILL"||command.kind==="MOVE"||command.kind==="WAIT")
    setAttackOptionsOpen(false);
   if(command.kind==="DEFEND"||command.kind==="ATTACK"||command.kind==="MOVE"||command.kind==="CAST_SKILL")
    setFieldMove(null);
   if(command.kind==="ATTACK"||command.kind==="CAST_SKILL")setMovementPlan("MOVE_ONLY");
   if(command.kind==="USE_ITEM"){
    itemRequestRef.current=null;
    const recent=(data.state as CombatState).log.filter(event=>event.kind==="ITEM").at(-1);
    setActionFeedback(temporal&&data.batches===0?"Consumible reservado; se aplicará cuando termine la acción.":recent?.summary??"Poción utilizada.");
   }
   if(command.kind==="CAST_SKILL"){
    castRequestRef.current=null;
    const event=(data.state as CombatState).log.filter(e=>e.skillId===command.skillId).at(-1);
    setActionFeedback(temporal&&data.batches===0?"Habilidad programada; espera su resolución.":event?.summary??"Habilidad ejecutada. Revisa el registro de combate.");
    setPanel("none");setFieldMode("MOVE");setConstructionCenter(null);setConstructionFieldPoint(null);setPreparedAreaSkill(null);
   }else if(command.kind==="BOOST_KARMA"){
    setActionFeedback(temporal&&data.batches===0
     ?"Potenciación reservada: el karma se descontará al completar su intervalo."
     :"Mini boost aplicado: el karma se descontó y los bonos duran este combate.");
    setPanel("none");
   }
   const evt=(data.state as CombatState).log.filter(e=>e.kind==="RESOLVE").at(-1);
   if(evt && evt.tick+":"+evt.summary+":"+evt.defense!==lastResolution.current) {
    setFlash(true);window.setTimeout(()=>setFlash(false),330);
    lastResolution.current=evt.tick+":"+evt.summary+":"+evt.defense;
   }
  }catch(e){setError(e instanceof Error?e.message:"No se pudo realizar la acción.");}
  finally{setBusy(false);}
 }
 function toPoint(e:PointerEvent<SVGSVGElement>):Point {
  const rect=e.currentTarget.getBoundingClientRect();
  if(!rect.width||!rect.height)return {x:0.5,y:0.5};
  return {x:Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width)),
    y:Math.max(0,Math.min(1,(e.clientY-rect.top)/rect.height))};
 }
 function startDraw(e:PointerEvent<SVGSVGElement>) {
  // Read the SVG's currentTarget synchronously, while React's pointer event
  // is still active. Deferred state updater callbacks must never access it.
  const point=toPoint(e);
  if(attackMode!=="PHYSICAL" || displayedAttackType==="PIERCE"){setAreaCenter(point);if(attackMode==="PHYSICAL")setPoints(physicalAnchor?[physicalAnchor,point]:[point,point]);return;}
  try { e.currentTarget.setPointerCapture(e.pointerId); }
  catch { /* Some mobile browsers do not support SVG pointer capture. */ }
  setDrawing(true);
  setPoints(physicalAnchor?[physicalAnchor,point]:[point]);
 }
 function continueDraw(e:PointerEvent<SVGSVGElement>) {
  if(attackMode!=="PHYSICAL"||displayedAttackType==="PIERCE"||!drawing)return;
  const point=toPoint(e);
  setPoints(previous=>previous.length>=79?previous:[...previous,point]);
 }
 function endDraw(e:PointerEvent<SVGSVGElement>) {
  if(attackMode!=="PHYSICAL"||displayedAttackType==="PIERCE"||!drawing)return;
  const point=toPoint(e);
  setDrawing(false);
  setPoints(previous=>previous.length<2?[...previous,point]:previous);
 }
 const state=view?.state;
 const clock=view?.timeline;
 const ownClockPa=clock?.pa[side];
 const remainingClockPa=ownClockPa?Math.max(0,ownClockPa.limit-ownClockPa.used):0;
 const activeTemporalBlock=clock?.running.find(event=>event.owner===side&&event.kind==="BLOCK");
 const opposingSide:Side=side==="PLAYER"?"NPC":"PLAYER";
 const isPvp=state?.actors.NPC.characterId!==null && state?.actors.NPC.characterId!==undefined;
 async function shareEncounter(){
  try {
   await navigator.clipboard.writeText(window.location.href);
   setShareStatus("Enlace copiado. Compártelo con el otro jugador.");
  }catch{
   setShareStatus("Copia la dirección de esta página y envíasela al otro jugador.");
  }
 }
 const tiedSpeed=!!state&&effectiveCombatSpeed(state.actors.PLAYER)===effectiveCombatSpeed(state.actors.NPC);
 const actor=state?.actors[side];
 const pending=state?.pending;
 const activeAttackSource:PhysicalAttackSource=actor&&(
   (attackSource==="MAIN_HAND"&&!combatWeaponOperational(actor.equippedWeapon))||
   (attackSource==="OFF_HAND"&&!combatWeaponOperational(actor.offhandWeapon))
 )?defaultAttackSource(actor):attackSource;
 const selectedWeapon=actor?weaponForSource(actor,activeAttackSource):undefined;
 const offhandShield=offhandArmorShield(actor?.equippedWearables);
 const usableOffhandBlock=actor?.offhandWeapon
   ?combatWeaponOperational(actor.offhandWeapon)
   :(offhandShield?.durability??0)>0;
 const activeBlockSlot=(blockWeaponSlot==="MAIN_HAND"&&combatWeaponOperational(actor?.equippedWeapon))
   ||(blockWeaponSlot==="OFF_HAND"&&usableOffhandBlock)
     ?blockWeaponSlot:combatWeaponOperational(actor?.equippedWeapon)?"MAIN_HAND":
      usableOffhandBlock?"OFF_HAND":undefined;
 const activeBlockingWeapon=actor&&activeBlockSlot
   ?activeBlockSlot==="MAIN_HAND"?actor.equippedWeapon:actor.offhandWeapon??offhandShield
   :undefined;
 const displayedAttackType=attackMode==="MAGIC_AREA"?(preparedAreaSkill?.attackType??actor?.attackType??"CUT"):(selectedWeapon?.attackType??"BLUNT");
 const physicalAnchor=state?physicalAttackStart(state,side,activeAttackSource):null;
 const droppedForActor=state?.droppedWeapons?.filter(w=>w.owner===side)??[];
 const activeRecoverSlot=droppedForActor.some(w=>(w.slot??"MAIN_HAND")===recoverSlot)
   ?recoverSlot:(droppedForActor[0]?.slot??"MAIN_HAND");
 // Refresh the stroke origin after a paid physical attack or displacement,
 // including when the encounter is reloaded after signing back in.
 useEffect(()=>{
  setDrawing(false);
  setPoints(physicalAnchor?[physicalAnchor,physicalAnchor]:defaultPath);
 },[side,activeAttackSource,physicalAnchor?.x,physicalAnchor?.y]);
 const hasAvailableBlock=state?.constructions?.some(c=>c.owner===side&&c.form==="BLOCK"&&(c.durability??0)>0&&Math.hypot(c.center.x-0.5,c.center.y-0.5)<=0.35);
 // A fully spent 100-tick turn (or exhausted PA) cannot pay a defense.
 // Reflect the authoritative server fallback before the user draws an aim point.
 const hasReactionBudget=!!actor&&(temporal?remainingClockPa>0:
   remainingAp(actor)>0&&actor.spentTicks<100);
 const counterPlan=state?basicCounterAttack(state,side,counterMagic):null;
 const counterAllowed=!(pending?.summonId||pending?.mirrorAuto||pending?.mirrorId);
 const requestedDefense:DefenseChoice=!counterAllowed&&defense==="COUNTER"?"DODGE":defense;
 const selectedDefense:DefenseChoice=!hasReactionBudget?"NONE":(requestedDefense==="CONSTRUCTION"&&!hasAvailableBlock)?"DODGE":pending?.usesMagic
  ? (["BLOCK","REPEL","DEFLECT"].includes(requestedDefense)?"DODGE":requestedDefense)
  : ((requestedDefense==="MAGIC_FIELD"&&!pending?.hybridMagicalContact)||
      (pending?.attackArea&&requestedDefense==="DEFLECT")?"DODGE":requestedDefense);
 const hasAccess=view?.permissions[side]??false;
 useEffect(()=>{
  const characterId=actor?.characterId;
  if(!hasAccess||!characterId){setCharacterData(null);setCharacterDataError("");return;}
  let active=true;
  setCharacterData(null);setCharacterDataError("");
  fetch("/api/characters/"+characterId,{cache:"no-store"})
   .then(async response=>{
    const data=await response.json();
    if(!response.ok)throw new Error(data?.error??"No se pudieron cargar datos de ficha.");
    if(active)setCharacterData(data);
   }).catch(e=>{if(active)setCharacterDataError(e instanceof Error?e.message:"Datos de ficha no disponibles.");});
  return ()=>{active=false;};
 },[actor?.characterId,hasAccess]);

 const creationMaterials=constructionMaterials[side]??[];
 const canCreateObjects=hasAccess&&creationMaterials.length>0;
 const canCreateMaterialBlocks=creationMaterials.some(material=>material!=="LIGHT"&&material!=="MIRROR");
 const enemyMirrors=state?.constructions?.filter(c=>c.owner!==side&&c.form==="MIRROR"&&(c.durability??0)>0)??[];
 const enemySummons=state?.summons?.filter(c=>c.owner!==side)??[];
 const alliedSummons=state?.summons?.filter(c=>c.owner===side)??[];
 const secondaryTargetSupported=!temporal||
   (!preparedAreaSkill||view?.targetableSkillIds?.includes(preparedAreaSkill.id)===true);
 const selectedAttackTargetId=secondaryTargetSupported&&
   (enemyMirrors.some(c=>c.id===attackTargetId)||
    enemySummons.some(c=>"SUMMON:"+c.id===attackTargetId))?attackTargetId:"";
 const selectedSummonId=selectedAttackTargetId.startsWith("SUMMON:")?
   selectedAttackTargetId.slice(7):undefined;
 const selectedMirrorId=selectedSummonId?undefined:selectedAttackTargetId||undefined;
 const defending=!!pending&&pending.against===side;
 const hasIncomingReaction=defending&&hasAccess;
 // Do not leave actual defense choices hidden under unrelated skill modals.
 useEffect(()=>{
  if(!hasIncomingReaction)return;
  setPanel("none");
  setAttackOptionsOpen(false);
  setConstructionOptionsOpen(false);
  reactionSectionRef.current?.scrollIntoView({behavior:"smooth",block:"start"});
 },[hasIncomingReaction,pending?.launchedAtTick]);
 const ready=!!state&&hasAccess&&(temporal?view?.canMove[side]===true:
   canAct(state,side))&&!busy;
 const npcNeedsInitiative=Boolean(!temporal&&state&&state.status==="ACTIVE"&&
   state.actors.NPC.characterId===null&&hasAccess&&side==="PLAYER"&&!state.pending&&
   !canAct(state,"PLAYER")&&canAct(state,"NPC"));
 useEffect(()=>{
  if(!npcNeedsInitiative||!state||advancingNpc||busy)return;
  const key=[id,state.round,state.tick,state.actors.NPC.spentTicks,
   state.actors.PLAYER.spentTicks,state.actors.NPC.spentAp].join(":");
  if(lastNpcAdvance.current===key)return;
  lastNpcAdvance.current=key;
  let active=true;
  setAdvancingNpc(true);
  fetch("/api/combat/"+id+"/actions",{
   method:"POST",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({side:"PLAYER",command:{kind:"ADVANCE",requestId:"npc-advance-"+key}}),
  }).then(async response=>{
   const data=await response.json();
   if(!response.ok)throw new Error(data?.error??"No se pudo avanzar la iniciativa rival.");
   if(active)setView(previous=>previous?{...previous,state:data.state}:previous);
  }).catch(e=>{if(active)setError(e instanceof Error?e.message:"No se pudo avanzar la iniciativa.");})
   .finally(()=>{if(active)setAdvancingNpc(false);});
  return ()=>{active=false;};
 },[id,npcNeedsInitiative,state?.round,state?.tick,
    state?.actors.NPC.spentTicks,state?.actors.NPC.spentAp,
    state?.actors.PLAYER.spentTicks,busy]);

 const karmaAvailable=view?.karma?.[side]??0;
 const karmaPoints=Object.values(karmaAllocation).reduce((sum,n)=>sum+(Number.isSafeInteger(n)&&n>0?n:0),0);
 const karmaCost=karmaPoints*2;
 const defenderBlocks=state?.constructions?.filter(c=>c.owner===side&&c.form==="BLOCK"&&
   (!temporal||c.tangible===true)&&(c.durability??0)>0&&
   Math.hypot(c.center.x-0.5,c.center.y-0.5)<=0.35)??[];
 const chosenDefenseConstruction=defenderBlocks.some(c=>c.id===defenseConstruction)?defenseConstruction:defenderBlocks[0]?.id;
 const targetWorld=state?
   enemySummons.find(c=>c.id===selectedSummonId)?.fieldPosition??
   enemyMirrors.find(c=>c.id===selectedMirrorId)?.fieldPosition??
     fieldPosition(state.actors[opposingSide]):undefined;
 const targetDistance=actor&&targetWorld?Math.hypot(
   fieldPosition(actor).x-targetWorld.x,fieldPosition(actor).y-targetWorld.y):0;
 // Selecting a composite mode starts with a visible, editable 1 m step toward
 // the rival. Drawing a new vector in the horizontal plane overrides it.
 const suggestedMove=actor&&targetWorld?(()=>{
  const from=fieldPosition(actor),to=targetWorld;
  const dx=to.x-from.x,dy=to.y-from.y,distance=Math.hypot(dx,dy);
  return distance>=0.01
   ?{x:dx/distance*Math.min(1,distance),y:dy/distance*Math.min(1,distance)}
   :undefined;
 })():undefined;
 const drawnMovement=fieldMode==="MOVE"&&panel!=="construction"&&fieldMove&&
  Math.hypot(fieldMove.x,fieldMove.y)>=0.01?fieldMove:undefined;
 const proposedMovement=fieldMode==="MOVE"&&panel!=="construction"?drawnMovement??suggestedMove:undefined;
 const preparedMovement=movementPlan!=="MOVE_ONLY"&&fieldMode==="MOVE"?proposedMovement:undefined;
 const reactionMovement=defending?drawnMovement:undefined;
 // A drawn trace is only payable for an active defense. Accepting the hit
 // (NONE) and exchanging blows (COUNTER) must remain available without
 // borrowing the 2-PA movement budget or silently moving the character.
 const paidReactionMovement=selectedDefense==="NONE"||selectedDefense==="COUNTER"
  ?undefined:reactionMovement;
 const movementOrder=preparedMovement
  ?movementPlan==="MOVE_AFTER"?"AFTER" as const:"BEFORE" as const:undefined;
 const movedPosition=actor&&proposedMovement?{x:fieldPosition(actor).x+proposedMovement.x,
  y:fieldPosition(actor).y+proposedMovement.y}:actor?fieldPosition(actor):null;
 const afterMovementDistance=movedPosition&&targetWorld?Math.hypot(
  movedPosition.x-targetWorld.x,movedPosition.y-targetWorld.y):targetDistance;
 const attackDistance=movementOrder==="BEFORE"?afterMovementDistance:targetDistance;
 const missingMoveTrace=movementPlan!=="MOVE_ONLY"&&fieldMode==="MOVE"&&!proposedMovement;
 const canCombine=!!actor&&(temporal?remainingClockPa>=2:canStartComposite(actor));
 // A combination costs 2 PA, but uses the SAME final tick window as
 // a single attack: even at 81/100 ticks it may finish the round.
 const canCombineAttack=!!actor&&(temporal?remainingClockPa>=2:canStartComposite(actor));
 const basicReach=attackMode==="MAGIC_AREA"?BASIC_MAGIC_RANGE_METERS:
   actor?effectiveWeaponReachMeters(actor,attackMode==="THROW",activeAttackSource):0;
 const basicOutOfRange=attackDistance>basicReach;
 const configuredReach=attackMode==="MAGIC_AREA"&&preparedAreaSkill?.attackArea
   ?preparedAreaSkill.rangeMeters??basicReach:basicReach;
 const attackAimReady=attackMode==="PHYSICAL"?points.length>=2:
   preparedAreaSkill?.attackArea?.shape==="SELF_FIELD"||!!areaCenter;
 const attackConfigurationReady=attackAimReady&&
   !(attackMode==="RANGED"&&selectedWeapon?.mode!=="RANGED")&&
   !(attackMode==="THROW"&&!selectedWeapon?.throwable)&&
   !(attackMode==="PHYSICAL"&&selectedWeapon?.mode==="RANGED")&&
   (attackMode!=="MAGIC_AREA"||((state?.mana?.[side]?.current??0)>=
     (preparedAreaSkill?.attackArea?preparedAreaSkill.manaCost:BASIC_MAGIC_MANA_COST)));
 const inRangeFor=(order?:"BEFORE"|"AFTER")=>
   (order==="BEFORE"?afterMovementDistance:targetDistance)<=configuredReach;
 // A conservative UI limit keeps the entire arc below the 10 m ceiling.
 // The server also checks the exact parabolic maximum independently.
 const maxProjectileArcRise=Math.max(0,Math.min(5,
   10-Math.max(projectileLaunchHeight,projectileImpactHeight)));
 const canExecuteAttack=(order?:"BEFORE"|"AFTER")=>
   ready&&attackConfigurationReady&&inRangeFor(order)&&
   (!order||!!proposedMovement&&canCombineAttack);
 function launchAttack(order?:"BEFORE"|"AFTER"){
  const move=order?proposedMovement:undefined;
  if(order&&!move)return;
  if(attackMode==="MAGIC_AREA"&&preparedAreaSkill?.attackArea){
   castSkill(preparedAreaSkill,move??null,order);return;
  }
  void submit(attackMode==="MAGIC_AREA"
   ?{kind:"ATTACK",planarMove:move,movementOrder:order,usesMagic:true,
      attackType:actor?.attackType??"CUT",areaCenter:areaCenter??undefined,
      targetConstructionId:selectedMirrorId,targetSummonId:selectedSummonId}
   :attackMode==="THROW"
    ?{kind:"ATTACK",planarMove:move,movementOrder:order,throwWeapon:true,
      attackSource:activeAttackSource,attackType:displayedAttackType,
      projectileHeights:{launchMeters:projectileLaunchHeight,impactMeters:projectileImpactHeight,
        arcRiseMeters:projectileArcRise},
      areaCenter:areaCenter??undefined,targetConstructionId:selectedMirrorId,targetSummonId:selectedSummonId}
    :attackMode==="RANGED"
     ?{kind:"ATTACK",planarMove:move,movementOrder:order,rangedPhysical:true,
       attackSource:activeAttackSource,attackType:displayedAttackType,
       projectileHeights:{launchMeters:projectileLaunchHeight,impactMeters:projectileImpactHeight,
        arcRiseMeters:projectileArcRise},
       areaCenter:areaCenter??undefined,targetConstructionId:selectedMirrorId,targetSummonId:selectedSummonId}
     :{kind:"ATTACK",planarMove:move,movementOrder:order,attackSource:activeAttackSource,
       attackType:displayedAttackType,trajectory:normalizedPath,
       targetConstructionId:selectedMirrorId,targetSummonId:selectedSummonId});
 }
 const maxMove=actor?Math.max(1,Math.round(actor.race/10)):1;
 const chooseAttackMode=(mode:"MAGIC_AREA"|"MAIN_HAND"|"OFF_HAND")=>{
  setAreaCenter(null);setPreparedAreaSkill(null);
  if(mode==="MAGIC_AREA"){setAttackMode("MAGIC_AREA");return;}
  const source:PhysicalAttackSource=mode==="MAIN_HAND"
   ?(combatWeaponOperational(actor?.equippedWeapon)?"MAIN_HAND":"FIST_RIGHT")
   :(combatWeaponOperational(actor?.offhandWeapon)?"OFF_HAND":"FIST_LEFT");
  setAttackSource(source);
  const weapon=actor?weaponForSource(actor,source):undefined;
  setAttackMode(weapon?.mode==="RANGED"?"RANGED":"PHYSICAL");
 };
 const normalizedPath=physicalAnchor
   ? [physicalAnchor,...(points.length>1?points.slice(1):[physicalAnchor])]
   : points.length>1?points:defaultPath;
 function boostKarma(){
  const allocation=Object.fromEntries(Object.entries(karmaAllocation).filter(([,n])=>Number.isSafeInteger(n)&&n>0));
  const key=combatResourceRequestKey(id,side,state,{kind:"BOOST_KARMA",allocation});
  const previous=karmaRequestRef.current;
  const requestId=previous?.key===key?previous.id:crypto.randomUUID();
  karmaRequestRef.current={key,id:requestId};
  void submit({kind:"BOOST_KARMA",requestId,allocation});
 }
 function prepareAreaSkill(skill:CombatSkillPreview){
  if(!skill.attackArea||skill.attackArea.shape==="SELF_FIELD"||skill.skillKind!=="OFFENSE")return;
  setPreparedAreaSkill(skill);
  setAreaCenter(null);setAreaAngleDegrees(0);
  setAttackTargetId("");
  setAttackMode("MAGIC_AREA");
  closePanel();
 }
 function castSkill(skill:CombatSkillPreview,movementOverride?:Point|null,orderOverride?:"BEFORE"|"AFTER",chargesToSpend?:number){
  const skillMovement=movementOverride===null?undefined:movementOverride??preparedMovement;
  const skillMovementOrder=movementOverride===null?undefined:orderOverride??movementOrder;
  const construction=skill.skillKind==="CONSTRUCTION";
  const measuredBlock=construction&&skill.constructionMaterial!=="LIGHT"&&
    skill.constructionMaterial!=="MIRROR"&&constructionForm==="BLOCK";
  const castPayload:Omit<Extract<CombatCommand,{kind:"CAST_SKILL"}>,"requestId">={kind:"CAST_SKILL",skillId:skill.id,
   trajectory:skill.skillKind==="OFFENSE"&&!skill.usesMagic&&!skill.attackArea?normalizedPath:undefined,
   attackSource:skill.skillKind==="OFFENSE"&&!skill.usesMagic&&!skill.attackArea?activeAttackSource:undefined,
   planarMove:!construction&&skill.skillKind==="OFFENSE"?skillMovement:undefined,
   movementOrder:!construction&&skill.skillKind==="OFFENSE"?skillMovementOrder:undefined,
   constructionFieldPoint:construction?constructionFieldPoint??undefined:undefined,
   constructionHeightMeters:construction?constructionHeightMeters:undefined,
   constructionFootprintRadiusMeters:measuredBlock&&constructionFootprintRadiusMeters!==""?
    Number(constructionFootprintRadiusMeters):undefined,
   constructionSolidHeightMeters:measuredBlock&&constructionSolidHeightMeters!==""?
    Number(constructionSolidHeightMeters):undefined,
   areaCenter:skill.attackArea?.shape==="SELF_FIELD"?undefined:construction?constructionCenter??undefined:skill.usesMagic||skill.attackArea?areaCenter??undefined:undefined,
   areaAngleDegrees:isOrientedCombatArea(skill.attackArea)?areaAngleDegrees:undefined,
   constructionForm:construction?(skill.constructionMaterial==="LIGHT"?"DECOR":skill.constructionMaterial==="MIRROR"?"FIELD":constructionForm):undefined,
   constructionLabel:construction?constructionLabel.trim():undefined,
   targetConstructionId:skill.skillKind==="OFFENSE"&&skill.attackArea?.shape!=="SELF_FIELD"?selectedMirrorId:undefined,
   targetSummonId:skill.skillKind==="OFFENSE"&&skill.attackArea?.shape!=="SELF_FIELD"?selectedSummonId:undefined,
   chargesToSpend:skill.skillKind==="CHARGE_BUFF"?chargesToSpend:undefined};
  const key=combatResourceRequestKey(id,side,state,castPayload);
  const previous=castRequestRef.current;
  const requestId=previous?.key===key?previous.id:crypto.randomUUID();
  castRequestRef.current={key,id:requestId};
  void submit({...castPayload,requestId});
 }
 const chronicle=state?.status==="FINISHED"
  ?((state.narrativeVersion??0)>=2&&state.narrativeText
    ?state.narrativeText:narrateCombat(state.log,state.actors)):"";
 async function copyChronicle(){
  try{
   await navigator.clipboard.writeText(chronicle);
   setNarrativeCopyStatus("Narración copiada.");
  }catch{
   setNarrativeCopyStatus("No se pudo copiar automáticamente. Selecciona el texto y cópialo manualmente.");
  }
 }
 // Reconstruct missed damage notices from the durable combat log, even on reload.
 const incomingDamage=state?summarizeIncomingDamage(state.log,side):null;
 const incomingNoticeKey=incomingDamage?
  [id,side,incomingDamage.hitCount,incomingDamage.latest.tick,incomingDamage.latest.summary].join(":"):"";
 const counterRisk=!!state&&!pending&&!!basicCounterAttack(state,opposingSide);
 const equipmentCounts=state?combatEquipmentCounts(state,side):null;
 // A one-time event should not leave a permanent "recent change" banner
 // after later rounds. A still-broken piece remains independently visible.
 const candidateEquipmentEvent=state?recentEquipmentEvents(state,side,1)[0]:null;
 const lastEquipmentEvent=candidateEquipmentEvent&&state&&
  candidateEquipmentEvent.tick>=(state.round-1)*100?candidateEquipmentEvent:null;
 const activeStatusViews=state?activeCombatStatusViews(state,side):[];
 const combatStatRows:Array<[string,string|number|undefined]>=[
  ["HP",actor?actor.hp+"/"+actor.maxHp:"—"],
  ["Maná",state?.mana?.[side]?state.mana[side].current+"/"+state.mana[side].max:"—"],
  ["PA",actor?(temporal&&ownClockPa?remainingClockPa+"/"+ownClockPa.limit:
   remainingAp(actor)+"/"+actionPoints(actor.constitution)):"—"],
  ["Fuerza",actor?.strength],["Agilidad",actor?.agility],["Constitución",actor?.constitution],
  ["Ataque físico",actor?.physicalAttack],["Ataque mágico",actor?.magicAttack],
  ["Defensa física",actor?.physicalDefense],["Defensa mágica",actor?.magicDefense],
  ["Precisión",actor?.precision],["Esquive",actor?.dodge],["Crítico",actor?.critical],["Suerte",actor?.luck],
 ];
 const hint=pending?.areaHint??"centro";
 const warningCells=magicHintCells(hint);
 const polyline=normalizedPath.map(p=>(p.x*100).toFixed(1)+","+(p.y*100).toFixed(1)).join(" ");
 return <main className="mx-auto max-w-7xl px-3 py-5 pb-28 text-zinc-100 sm:px-4 sm:py-7 sm:pb-28">
  {state?.droppedWeapons?.length ? <p className="mb-3 text-sm text-amber-200">Armas arrojadas pendientes de recuperar: {state.droppedWeapons.map(w=>w.weapon.name+" ("+state.actors[w.owner].name+")").join(", ")}. Puedes desplazarte hacia ellas y recogerlas durante el encuentro.</p> : null}
  {flash&&<div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[3000] bg-rose-200/50"/>}
  <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
   <h1 className="text-2xl font-bold">⚔️ Encuentro #{id}</h1>
   <div className="flex flex-wrap items-center gap-3">
    <button type="button" aria-pressed={dataSaver} onClick={toggleDataSaver}
      className={"inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm "+(dataSaver
        ?"border-emerald-600 bg-emerald-950/30 text-emerald-200"
        :"border-zinc-600 text-zinc-300")}
      title="Reduce la frecuencia de consultas; conserva las reacciones y acciones manuales">
      <Gauge size={16} aria-hidden="true"/> Ahorro de datos: {dataSaver?"Sí":"No"}
    </button>
    <button type="button" onClick={()=>void load()}
      className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-3 py-2 text-sm text-cyan-200">
      <RefreshCw size={15} aria-hidden="true"/> Actualizar
    </button>
    {isPvp&&<button type="button" onClick={()=>void shareEncounter()}
      className="rounded-lg border border-cyan-500/70 px-3 py-2 text-sm text-cyan-200">
      Compartir encuentro PvP
    </button>}
    <Link className="text-cyan-300" href="/combat">Nuevo encuentro</Link>
   </div>
  </div>
  <p className="mb-3 text-xs text-zinc-400">Actualización: {dataSaver?"cada 30 s":"cada 3,5 s"} mientras la pestaña esté visible. Si no hay cambios, el servidor no envía de nuevo los datos del combate.</p>
  <CombatMusicPlayer
    active={state?.status === "ACTIVE"}
    criticalHealth={state?.status === "ACTIVE" && hasCriticalCombatHealth(
      [state.actors.PLAYER, state.actors.NPC])}
  />
  {error&&<p role="alert" className="mb-4 rounded-lg border border-rose-600/50 p-3 text-rose-300">{error}</p>}
  {shareStatus&&<p role="status" className="mb-3 text-sm text-cyan-300">{shareStatus}</p>}
  {actionFeedback&&<p role="status" className="mb-3 rounded-lg border border-emerald-700/50 bg-emerald-950/20 p-3 text-sm text-emerald-200">{actionFeedback}</p>}
  {!state?<p>Cargando combate…</p>:<>
   {hasIncomingReaction&&<div role="alert"
    className="sticky top-1 z-[65] mb-3 rounded-lg border border-amber-300 bg-amber-950/95 p-3 text-sm font-semibold text-amber-100 shadow-xl">
     ¡Ataque entrante contra {state.actors[side].name}! Debes elegir una defensa en el panel de reacción.
    </div>}
   {hasAccess&&equipmentCounts&&
    (equipmentCounts.broken>0||lastEquipmentEvent)&&
    <aside role="status" aria-label="Estado reciente del equipamiento"
     className={"mb-3 rounded-lg border px-3 py-2 text-xs "+
       (equipmentCounts.broken>0?"border-rose-500/50 bg-rose-950/25 text-rose-100":
        "border-amber-700/40 bg-amber-950/20 text-amber-100")}>
     <p className="font-semibold">
      {equipmentCounts.broken>0
       ?equipmentCounts.broken+" "+(equipmentCounts.broken===1?"pieza rota":"piezas rotas")+" en tu equipo"
       :"Cambio reciente en tu equipo"}
     </p>
     {lastEquipmentEvent&&<p className="mt-1">{lastEquipmentEvent.text}</p>}
     <button type="button" onClick={()=>openPanel("inventory")}
      className="mt-2 inline-flex min-h-9 items-center rounded-md border border-zinc-500/50 px-3 py-1 font-semibold">
      Ver durabilidad, efectos y reparación
     </button>
    </aside>}
   {incomingDamage&&incomingNoticeKey!==dismissedIncomingNotice&&
    <aside role="alert" aria-label="Daño recibido del oponente"
     className="sticky top-1 z-[60] mb-4 rounded-xl border border-rose-400 bg-rose-950/95 px-3 py-3 text-sm text-rose-100 shadow-xl backdrop-blur">
     <div className="flex items-start justify-between gap-3">
      <div>
       <p className="font-bold">¡Te golpeó el oponente! −{incomingDamage.latest.damage} HP · tick {incomingDamage.latest.tick}</p>
       <p className="mt-1">{incomingDamage.latest.summary}</p>
       <p className="mt-1 text-rose-200">
        En este encuentro recibiste {incomingDamage.hitCount} {incomingDamage.hitCount===1?"golpe":"golpes"}
        {" "}({incomingDamage.totalDamage} HP de daño en total). HP actual: {state.actors[side].hp}/{state.actors[side].maxHp}.
       </p>
       {incomingDamage.latest.simultaneous&&
        <p className="mt-1 text-amber-200">
         Fue un intercambio simultáneo durante tu ataque; esta mecánica no abre una segunda oportunidad de esquivar.
        </p>}
      </div>
      <button type="button" aria-label="Cerrar aviso de daño"
       onClick={()=>setDismissedIncomingNotice(incomingNoticeKey)}
       className="shrink-0 rounded-md border border-rose-400/50 p-1 text-rose-100 hover:bg-rose-900">
       <X size={18}/>
      </button>
     </div>
    </aside>}
   <div className="mb-4 flex flex-wrap items-center gap-4 rounded-xl border border-zinc-700 p-3 text-sm">
    <span>Turno: <b>{state.round}</b></span><span>Tick global: <b>{state.tick}</b></span>
    <span>{state.status==="ACTIVE"?"En curso":"Finalizado"}</span>
    {!temporal&&tiedSpeed&&state.status==="ACTIVE"&&
      <span>Iniciativa alternada: <b>{
        state.pending?("Reacción de "+state.actors[state.pending.against].name)
          : canAct(state,"PLAYER")?state.actors.PLAYER.name
          : canAct(state,"NPC")?state.actors.NPC.name:"Sin acciones disponibles"
      }</b></span>}
    {state.winner&&<b>Ganador: {state.actors[state.winner].name}</b>}
   </div>

   {!opponentInView&&<div className="fixed inset-x-2 top-1 z-[45] mx-auto max-w-2xl rounded-xl border border-rose-400/50 bg-zinc-950/95 p-2 text-xs shadow-xl backdrop-blur"
    aria-label="Estado del adversario al desplazarse">
    <button type="button" className="flex w-full items-center justify-between gap-2 text-left"
     onClick={()=>setOpponentMiniOpen(value=>!value)} aria-expanded={opponentMiniOpen}>
     <span className="truncate font-semibold text-rose-200">{state.actors[opposingSide].name}</span>
     <span className="whitespace-nowrap text-rose-200">♥ {state.actors[opposingSide].hp}/{state.actors[opposingSide].maxHp}</span>
     <span className="whitespace-nowrap text-cyan-200">◆ {state.mana?.[opposingSide]?.current??"—"}</span>
     <span className="whitespace-nowrap text-amber-200">{temporal&&clock?Math.max(0,clock.pa[opposingSide].limit-clock.pa[opposingSide].used):remainingAp(state.actors[opposingSide])} PA</span>
     <ChevronDown size={15} className={opponentMiniOpen?"rotate-180":""}/>
    </button>
    <div className="mt-1 h-1 overflow-hidden rounded-full bg-zinc-800">
     <div className="h-full bg-rose-400" style={{width:Math.max(0,100*state.actors[opposingSide].hp/Math.max(1,state.actors[opposingSide].maxHp))+"%"}}/>
    </div>
    {opponentMiniOpen&&<p className="mt-2 text-zinc-300">
     Maná: {state.mana?.[opposingSide]?.current??"—"}/{state.mana?.[opposingSide]?.max??"—"} ·
     {temporal?"Tick absoluto: "+(clock?.tick??state.tick):
       "Ticks: "+(100-state.actors[opposingSide].spentTicks)+"/100"} ·
     Distancia: {fieldDistance(state.actors[side],state.actors[opposingSide]).toFixed(2)} m
    </p>}
   </div>}
   <div ref={opponentCardRef} className="rounded-2xl border border-zinc-800 p-3">
    <p className="mb-2 text-xs uppercase tracking-[.15em] text-zinc-500">Adversario</p>
    <Fighter name={state.actors[opposingSide].name} side={opposingSide} state={state} timeline={clock}/>
   </div>
   <CombatCharacterHud fighter={state.actors[side]} opponent={state.actors[opposingSide]}
    side={side} mana={state.mana?.[side]} flair={characterData?.flair??characterData?.character?.flair}
    open={hudOpen} onOpenChange={setHudOpen} onPanel={openPanel}
    canCreate={canCreateObjects} attackMode={attackMode} attackSource={activeAttackSource}
    onChooseAttack={chooseAttackMode} canActNow={ready} status={state.status}
    activeStatusCount={activeStatusViews.length}
     guardEndsAtTick={temporal?activeTemporalBlock?.endsAtTick:state.activeBlocks?.[side]?.endsAtTick}
     combatTick={clock?.tick??state.tick}
     temporal={temporal&&clock&&ownClockPa?{tick:clock.tick,
       nextActionTick:clock.running.find(event=>event.owner===side)?.endsAtTick,
       pa:ownClockPa}:undefined}/>
   <section className="mt-5 rounded-xl border border-zinc-700 bg-zinc-950 p-4">
    {view?.permissions.PLAYER&&view?.permissions.NPC&&<label className="mb-3 block text-xs text-zinc-400">Controlar personaje
     <select value={side} onChange={e=>setSide(e.target.value as Side)}
      className="ml-2 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm">
      <option value="PLAYER">{state.actors.PLAYER.name}</option>
      <option value="NPC">{state.actors.NPC.name}</option>
     </select>
    </label>}
    {pending?
      <p role="status" className="mt-4 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-3 text-amber-200">
       <b>Reacción pendiente:</b> {state.actors[pending.by].name} lanzó {pending.attackArea?.shape==="SELF_FIELD"?<>un barrido físico a su alrededor de <b>{pending.attackArea.radiusMeters} m</b></>:pending.attackArea?.shape==="STRIP"?<>una franja de <b>{pending.attackArea.lengthMeters} × {pending.attackArea.widthMeters} m</b></>
       :pending.attackArea?.shape==="CONE"?<>un cono de <b>{pending.attackArea.radiusMeters} m y apertura {pending.attackArea.openingDegrees}°</b></>
       :pending.attackArea?.shape==="SWEEP"?<>un barrido en arco de <b>{pending.attackArea.innerRadiusMeters} a {pending.attackArea.outerRadiusMeters} m y apertura {pending.attackArea.openingDegrees}°</b></>
       :pending.attackArea?<>un ataque circular de <b>{pending.attackArea.radiusMeters} m de radio</b></>:pending.usesMagic?<>un ataque mágico de <b>{attackNames[pending.attackType]}</b></>:pending.hybridMagicalContact?<>un golpe físico imbuido con magia de <b>{attackNames[pending.attackType]}</b></>:<>un ataque de <b>{attackNames[pending.attackType]}</b></>} contra {state.actors[pending.against].name}.
       {" "}{pending.usesMagic||(pending.attackArea&&pending.attackArea.shape!=="SELF_FIELD")?<>Región aproximada: <b>{hint}</b> (cuatro casillas resaltadas). El centro exacto está oculto.</>:<>Trayectoria aparente: <b>{attackDirection(pending.trajectory)}</b>.</>}
       {defending?" Elige cómo responder.":" Esperando la decisión del defensor."}
      </p>:
      <p className="mt-4 text-sm text-zinc-400">
       {temporal?ready?"Puedes declarar una acción.":"Esperando la resolución del reloj o una nueva decisión."
        :ready?"Puedes actuar.":"En espera: el oponente debe avanzar sus ticks o se agotaron tus PA."}
       {" "}{temporal?"Las acciones duran ticks de tiempo global; no se gastan. Los PA son independientes.":"Las acciones gastan PA y ticks según la velocidad; la IA rival avanza automáticamente."}
      </p>}
    {ready&&counterRisk&&
     <p className="mt-2 rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
      Atención: si atacas, el oponente podría responder con «Intercambiar golpes».
      Ambos ataques se resuelven juntos, sin una segunda pantalla para esquivar.
      Si recibes daño, aparecerá un aviso persistente.
     </p>}
    {state.status==="ACTIVE" && !pending && !ready && side==="PLAYER" && hasAccess
      && state.actors.NPC.characterId===null &&
      <button type="button" disabled={busy} onClick={()=>void submit({kind:"ADVANCE"})}
        className="mt-3 rounded-lg border border-amber-400 px-4 py-2 text-sm text-amber-200 disabled:opacity-40">
        Avanzar IA del NPC (si quedó esperando)
      </button>}
    {temporal&&state.status==="ACTIVE"&&hasAccess&&<section aria-label="Decisiones temporales"
      className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-950/10 p-3 text-xs">
      <span className="text-cyan-200">Reloj: <b>{clock?.tick??state.tick}</b> · PA disponibles: <b>{remainingClockPa}</b></span>
      <button type="button" disabled={!ready} onClick={()=>setTemporalDefenseOpen(true)}
       className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-amber-500/60 px-3 text-amber-200 disabled:opacity-35">
       <Shield size={16}/> Preparar bloqueo o esquiva
      </button>
      {clock?.waitingFor.includes(side)&&remainingClockPa===0&&
       <button type="button" disabled={busy} onClick={()=>void submit({kind:"WAIT"})}
        className="min-h-10 rounded-lg border border-zinc-500 px-3 text-zinc-100 disabled:opacity-40">
        Esperar (0 PA)
       </button>}
      {!clock?.waitingFor.includes(side)&&<span role="status" className="text-zinc-400">
       {clock?.running.find(event=>event.owner===side)
         ? "Acción en curso hasta tick "+clock.running.find(event=>event.owner===side)?.endsAtTick
         : "Esperando el siguiente acontecimiento"}
      </span>}
     </section>}
    <div className="mt-5 grid grid-cols-2 gap-2 sm:gap-4" aria-label="Dos planos del combate">
     <section className="min-w-0 space-y-2 rounded-xl border border-cyan-400/30 bg-zinc-950/70 p-2 sm:p-3">
      <h2 className="text-xs font-bold text-cyan-200 sm:text-base">Plano horizontal · terreno</h2>
      <div className="flex flex-nowrap gap-1" role="group" aria-label="Orden del movimiento horizontal">
       {([
        {value:"MOVE_ONLY" as const,label:"Solo mover · 1 PA",icons:[Footprints]},
        {value:"MOVE_BEFORE" as const,label:"Mover y atacar · 2 PA",icons:[Footprints,Swords]},
        {value:"MOVE_AFTER" as const,label:"Atacar y mover · 2 PA",icons:[Swords,Footprints]},
       ]).map(item=><button key={item.value} type="button" title={item.label}
        aria-label={item.label} aria-pressed={fieldMode==="MOVE"&&movementPlan===item.value}
        onClick={()=>{setFieldMode("MOVE");setMovementPlan(item.value);
         if(panel==="construction")setPanel("none");
         if(item.value!=="MOVE_ONLY"&&!fieldMove&&suggestedMove)setFieldMove(suggestedMove);
        }}
        className={"flex h-9 min-w-0 flex-1 items-center justify-center gap-0.5 rounded-md border "+
         (fieldMode==="MOVE"&&movementPlan===item.value?"border-cyan-300 bg-cyan-900/50 text-cyan-100":"border-cyan-500/50 text-cyan-300")}>
        {item.icons.map((Icon,index)=><Icon key={index} size={item.icons.length===1?18:13}/>)}
       </button>)}
       {canCreateObjects&&<button type="button" title="Colocar construcción" aria-label="Colocar construcción"
        aria-pressed={panel==="construction"} onClick={()=>{
         if(panel==="construction"){setPanel("none");setFieldMode("MOVE");setConstructionOptionsOpen(false);}
         else {setPanel("construction");setFieldMode("CONSTRUCT");setMovementPlan("MOVE_ONLY");}
        }}
        className="flex h-9 min-w-0 flex-1 items-center justify-center rounded-md border border-cyan-500/50 text-cyan-300"><Box size={18}/></button>}
       <button type="button" title="Ver terreno" aria-label="Ver terreno" aria-pressed={fieldMode==="VIEW"}
        onClick={()=>{setPanel("none");setConstructionOptionsOpen(false);
          setFieldMode("VIEW");setFieldMove(null);setMovementPlan("MOVE_ONLY");}}
        className="flex h-9 min-w-0 flex-1 items-center justify-center rounded-md border border-zinc-600 text-zinc-300"><Eye size={18}/></button>
      </div>
      <CombatTopDownPlane state={state} side={side}
       mode={panel==="construction"?"CONSTRUCT":fieldMode==="CONSTRUCT"?"MOVE":fieldMode}
       disabled={!hasAccess||state.status!=="ACTIVE"||(!!pending&&!defending)||(!pending&&!ready)}
       move={fieldMove??(panel!=="construction"&&fieldMode==="MOVE"?suggestedMove??null:null)}
       onMove={setFieldMove} placement={constructionFieldPoint}
       plannedFootprintRadiusMeters={panel==="construction"&&constructionForm==="BLOCK"&&
        constructionFootprintRadiusMeters!==""?Number(constructionFootprintRadiusMeters):null}
       onPlacement={p=>{setConstructionFieldPoint(p);if(!constructionCenter)setConstructionCenter({x:0.5,y:0.5});}}/>
      <p className="text-[10px] text-zinc-400 sm:text-xs">
       {panel==="construction"?"Marca el lugar donde aparecerá la construcción.":
        fieldMode==="MOVE"?proposedMovement
          ?(drawnMovement?"Trazo: ":"Paso sugerido: ")+Math.hypot(proposedMovement.x,proposedMovement.y).toFixed(2)+" m · "+(movementPlan==="MOVE_ONLY"?"1 PA":"combinación 2 PA")
          :"Dibuja un desplazamiento de hasta 1 m.":"Vista del terreno desde arriba."}
      </p>
      {fieldMode==="MOVE"&&panel!=="construction"&&drawnMovement&&
       <div className="space-y-1">
        <p className="text-xs text-cyan-200">Desplazamiento manual seleccionado</p>
        <div className="flex flex-wrap gap-1">
         <button type="button" onClick={()=>setFieldMove(null)}
          className="rounded border border-zinc-700 px-2 py-1 text-xs">Borrar</button>
        </div>
       </div>}
     </section>
     <section className="min-w-0 space-y-2 rounded-xl border border-rose-400/30 bg-zinc-950/70 p-2 sm:p-3">
      <h2 className="text-xs font-bold text-rose-200 sm:text-base">Plano vertical · altura</h2>
      {panel==="construction"&&canCreateObjects
       ?<div className="flex h-9 items-center gap-1 text-[10px] text-cyan-200 sm:text-xs"
         aria-label="Modo de creación"><Box size={17}/> Crear objeto</div>
       :defending?<div className="grid grid-cols-3 gap-1" role="group" aria-label="Controles de reacción vertical">
        {(["BLOCK","DEFLECT","DODGE"] as const).map(choice=>{
         const Icon=defenseIcons[choice];
         return <button key={choice} type="button" title={options.find(o=>o.value===choice)?.label}
          aria-label={options.find(o=>o.value===choice)?.label} aria-pressed={selectedDefense===choice}
          onClick={()=>setDefense(choice)}
          disabled={pending?.usesMagic&&choice!=="DODGE"||Boolean(pending?.attackArea)&&choice==="DEFLECT"}
          className={"flex h-9 w-full min-w-0 max-w-9 items-center justify-center justify-self-center rounded-md border disabled:opacity-30 "+
           (selectedDefense===choice?"border-amber-400 text-amber-200":"border-zinc-700")}>
          <Icon size={18}/></button>;
        })}
       </div>
       :<div className="grid grid-cols-4 gap-1" role="group" aria-label="Controles de ataque vertical">
        {([
         {label:"Arma",Icon:Swords,active:attackMode==="PHYSICAL"&&["MAIN_HAND","OFF_HAND"].includes(activeAttackSource),
          onClick:()=>chooseAttackMode("MAIN_HAND")},
         {label:"Puño",Icon:Hand,active:attackMode==="PHYSICAL"&&["FIST_RIGHT","FIST_LEFT"].includes(activeAttackSource),
          onClick:()=>{setAttackMode("PHYSICAL");setAttackSource("FIST_RIGHT");}},
         {label:"Patada",Icon:Footprints,active:attackMode==="PHYSICAL"&&activeAttackSource==="KICK",
          onClick:()=>{setAttackMode("PHYSICAL");setAttackSource("KICK");}},
         {label:"Magia",Icon:WandSparkles,active:attackMode==="MAGIC_AREA",
          onClick:()=>chooseAttackMode("MAGIC_AREA")},
        ]).map(({label,Icon,active,onClick})=><button type="button" key={label}
         title={label} aria-label={label} aria-pressed={active} onClick={onClick}
         className={"flex h-9 w-full min-w-0 max-w-9 items-center justify-center justify-self-center rounded-md border "+
          (active?"border-rose-300 bg-rose-950/40 text-rose-100":"border-rose-500/50 text-rose-300")}>
         <Icon size={18}/></button>)}
       </div>}
      {panel==="construction"&&canCreateObjects
       ?<><CombatVerticalActionPlane mode="CONSTRUCTION" height={constructionHeightMeters}
         onHeight={height=>{setConstructionHeightMeters(height);setConstructionCenter({x:0.5,y:1-height/10});}}
         angle={angle} onAngle={setAngle}/>
        <label className="block text-[10px] sm:text-xs">Elevación de la base: {constructionHeightMeters.toFixed(1)} m
         <input type="range" min={0} max={10} step={0.1} value={constructionHeightMeters}
          aria-label="Elevación de la base de la construcción"
          onChange={e=>{const h=Number(e.target.value);setConstructionHeightMeters(h);setConstructionCenter({x:.5,y:1-h/10});}}
          className="mt-1 w-full accent-cyan-400"/>
        </label></>
       :pending?
        (pending.usesMagic||pending.rangedPhysical||(pending.attackArea&&pending.attackArea.shape!=="SELF_FIELD"))&&["DODGE","DEFLECT"].includes(selectedDefense)
        ?<svg viewBox="0 0 100 100" preserveAspectRatio="none"
        onPointerDown={e=>setPredictedCenter(toPoint(e))}
        className="aspect-square w-full cursor-crosshair touch-none rounded-xl border border-amber-500/40 bg-zinc-900"
        aria-label="Terreno grande para predecir el centro de la explosión mágica">
        {Array.from({length:9},(_,i)=><rect key={i} x={(i%3)*100/3}
          y={Math.floor(i/3)*100/3} width={100/3} height={100/3}
          fill={warningCells.includes(i)?"#fbbf24":"#334155"}
          fillOpacity={warningCells.includes(i)?0.24:0.09}
          stroke="#64748b" strokeWidth={0.35}/>)}
        {predictedCenter&&<>
          <circle cx={predictedCenter.x*100} cy={predictedCenter.y*100}
            r={(isOrientedCombatArea(pending.attackArea)?0.04:pending.attackArea?.radiusNormalized??BASIC_MAGIC_AREA_RADIUS)*100} fill="#38bdf8" fillOpacity={0.16}
            stroke="#7dd3fc" strokeDasharray="3 2" strokeWidth={1}/>
          <circle cx={predictedCenter.x*100} cy={predictedCenter.y*100} r={2.5} fill="#7dd3fc"/>
        </>}
      </svg>
        :<CombatVerticalActionPlane mode="REACTION" defense={selectedDefense}
          angle={angle} onAngle={setAngle} height={constructionHeightMeters} onHeight={setConstructionHeightMeters}/>
       :<svg ref={canvas} viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet"
       onPointerDown={startDraw} onPointerMove={continueDraw}
       onPointerUp={endDraw} onPointerCancel={endDraw}
       className="aspect-square w-full cursor-crosshair touch-none rounded-xl border border-rose-500/40 bg-zinc-900"
       aria-label="Lienzo para dibujar la trayectoria del ataque">
       {Array.from({length:9},(_,i)=><line key={i} x1={(i+1)*10} x2={(i+1)*10} y1="0" y2="100" stroke="#3f3f46" strokeWidth="0.3"/>)}
       {enemyMirrors.map(mirror=><g key={mirror.id} pointerEvents="none">
        <rect x={mirror.center.x*100-3.5} y={mirror.center.y*100-7}
         width="7" height="14" rx="1.5" stroke={selectedAttackTargetId===mirror.id?"#fbbf24":"#67e8f9"}
         fill="#164e63" strokeWidth={selectedAttackTargetId===mirror.id?1.5:0.8}/>
        <path d={`M${mirror.center.x*100-1.8},${mirror.center.y*100-5} l3.5,9`}
         stroke="#a5f3fc" strokeWidth="0.6"/>
       </g>)}
       {(attackMode!=="MAGIC_AREA"||preparedAreaSkill)&&<circle cx="50" cy="50" r={preparedAreaSkill&&attackMode==="MAGIC_AREA"?2.6:displayedAttackType==="BLUNT"?16:displayedAttackType==="CUT"?10:6.5}
         stroke="#fb7185" strokeWidth="0.9" strokeDasharray="2 2" fill="#fb7185" fillOpacity={0.08}/>}
       {(attackMode!=="MAGIC_AREA"||preparedAreaSkill)&&<circle cx="50" cy="50" r="1.2" fill="#fb7185"/>}
       {attackMode!=="PHYSICAL"?
        areaCenter&&<>
          {!preparedAreaSkill&&displayedAttackType==="CUT"&&<line x1={Math.max(0,areaCenter.x*100-25)} y1={areaCenter.y*100} x2={Math.min(100,areaCenter.x*100+25)} y2={areaCenter.y*100} stroke="#e9d5ff" strokeWidth="4" strokeLinecap="round"/>}
          {preparedAreaSkill?.attackArea?.shape==="STRIP"&&attackMode==="MAGIC_AREA"&&
           <rect x={(areaCenter.x-preparedAreaSkill.attackArea.lengthNormalized/2)*100}
            y={(areaCenter.y-preparedAreaSkill.attackArea.widthNormalized/2)*100}
            width={preparedAreaSkill.attackArea.lengthNormalized*100}
            height={preparedAreaSkill.attackArea.widthNormalized*100}
            transform={`rotate(${areaAngleDegrees},${areaCenter.x*100},${areaCenter.y*100})`}
            fill="#c084fc" fillOpacity={0.3} stroke="#e9d5ff" strokeWidth={1.1}/>}
          {(preparedAreaSkill?.attackArea?.shape==="CONE"||preparedAreaSkill?.attackArea?.shape==="SWEEP")&&attackMode==="MAGIC_AREA"&&
            <path d={angularAreaSvgPath(areaCenter,preparedAreaSkill.attackArea,areaAngleDegrees)}
             fill="#c084fc" fillOpacity={0.3} stroke="#e9d5ff" strokeWidth={1.1}/>}
          {!isOrientedCombatArea(preparedAreaSkill?.attackArea)&&<circle cx={areaCenter.x*100} cy={areaCenter.y*100}
            r={(attackMode==="MAGIC_AREA"&&preparedAreaSkill?.attackArea?.shape==="CIRCLE"?preparedAreaSkill.attackArea.radiusNormalized:((attackMode==="RANGED"||attackMode==="THROW")?(displayedAttackType==="BLUNT"?0.12:displayedAttackType==="CUT"?0.085:0.045):displayedAttackType==="BLUNT"?BASIC_MAGIC_AREA_RADIUS:displayedAttackType==="CUT"?0.06:0.035))*100} fill="#c084fc" fillOpacity={0.3}
            stroke="#e9d5ff" strokeWidth={1.1}/>}
          <circle cx={areaCenter.x*100} cy={areaCenter.y*100} r={2.3} fill="#f5d0fe"/>
        </>
        :<>
          {displayedAttackType==="PIERCE"?<circle cx={normalizedPath.at(-1)!.x*100} cy={normalizedPath.at(-1)!.y*100} r="2.5" stroke="#22d3ee" fill="#22d3ee" />:<polyline points={displayedAttackType==="BLUNT"?`${normalizedPath[0].x*100},${normalizedPath[0].y*100} ${normalizedPath.at(-1)!.x*100},${normalizedPath.at(-1)!.y*100}`:polyline} fill="none" stroke="#22d3ee" strokeWidth={displayedAttackType==="BLUNT"?4:1.8} strokeLinecap="round" strokeLinejoin="round"/>}
          <circle cx={normalizedPath[0].x*100} cy={normalizedPath[0].y*100} r="2.5" fill="#34d399"/>
          <circle cx={normalizedPath.at(-1)!.x*100} cy={normalizedPath.at(-1)!.y*100} r="2.5" fill="#f59e0b"/>
        </>}
      </svg>}
      <p className="text-[10px] text-zinc-400 sm:text-xs">
       {panel==="construction"?"Elige altura y posición.":
        defending&&selectedDefense==="DEFLECT"?"Orienta el desvío.":
        defending?"Prepara tu reacción.":
        attackMode==="PHYSICAL"?"Traza el golpe en este plano.":"Marca el impacto en este plano."}
      </p>
      {!pending&&state.status==="ACTIVE"&&hasAccess&&panel!=="construction"&&
       <div className="space-y-2 pt-1" aria-label="Acciones junto al plano vertical">
        <p className="flex flex-wrap items-center gap-2 text-[11px] text-rose-200">
         {attackMode==="MAGIC_AREA"?<WandSparkles size={14}/>:<Swords size={14}/>}
         {selectedWeapon?.name??(attackMode==="MAGIC_AREA"?preparedAreaSkill?.name??"Magia básica":
           activeAttackSource==="KICK"?"Patada":activeAttackSource==="FIST_LEFT"?"Puño izquierdo":"Puño derecho")}
         <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 px-2 py-0.5">
          <Activity size={12}/> {attackNames[displayedAttackType]}
         </span>
        </p>
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Ejecutar acciones del combate">
         <button type="button" aria-label="Solo mover · 1 PA" disabled={!ready||!proposedMovement}
          onClick={()=>{if(proposedMovement)void submit({kind:"MOVE",direction:"VECTOR",
           planarMove:proposedMovement,meters:Math.round(Math.hypot(proposedMovement.x,proposedMovement.y)*1000)/1000});}}
          className="min-h-10 rounded-lg border border-cyan-500/60 px-1 py-1.5 text-[11px] text-cyan-200 disabled:opacity-35">
          <span className="sm:hidden">Mover · 1 PA</span><span className="hidden sm:inline">Solo mover · 1 PA</span></button>
         <button type="button" aria-label="Mover y atacar · 2 PA" disabled={!canExecuteAttack("BEFORE")}
          onClick={()=>launchAttack("BEFORE")}
          className="min-h-10 rounded-lg border border-rose-400/70 px-1 py-1.5 text-[11px] text-rose-200 disabled:opacity-35">
          <span className="sm:hidden">Mover + ataque · 2 PA</span><span className="hidden sm:inline">Mover y atacar · 2 PA</span></button>
         <button type="button" aria-label="Atacar y mover · 2 PA" disabled={!canExecuteAttack("AFTER")}
          onClick={()=>launchAttack("AFTER")}
          className="min-h-10 rounded-lg border border-rose-400/70 px-1 py-1.5 text-[11px] text-rose-200 disabled:opacity-35">
          <span className="sm:hidden">Ataque + mover · 2 PA</span><span className="hidden sm:inline">Atacar y mover · 2 PA</span></button>
         <button type="button" aria-label="Solo atacar · 1 PA" disabled={!canExecuteAttack()}
          onClick={()=>launchAttack()}
          className="min-h-10 rounded-lg bg-rose-500/90 px-1 py-1.5 text-[11px] font-semibold text-zinc-950 disabled:opacity-35">
          <span className="sm:hidden">Atacar · 1 PA</span><span className="hidden sm:inline">Solo atacar · 1 PA</span></button>
        </div>
        {!attackConfigurationReady&&<p role="status" className="text-[11px] text-amber-200">
         {attackMode==="MAGIC_AREA"&&!areaCenter?"Marca primero el impacto en el plano vertical.":
          "Prepara el ataque o revisa el maná y el arma seleccionada."}
        </p>}
        <p className="text-[11px] text-zinc-400">
         Rival: {targetDistance.toFixed(2)} m · Tras el paso: {afterMovementDistance.toFixed(2)} m · Alcance: {configuredReach.toFixed(2)} m
        </p>
        {!inRangeFor("BEFORE")&&<p role="status" className="text-[11px] text-amber-200">
         El objetivo sigue fuera de alcance tras avanzar; utiliza «Solo mover» para acercarte.
        </p>}
        {!canCombineAttack&&<p role="status" className="text-[11px] text-amber-200">
         {temporal?"La combinación requiere 2 PA en el reloj compartido.":actor&&remainingAp(actor)<2?
   "Faltan PA para combinar.":"Has agotado los 100 ticks de este turno."}
        </p>}
        <div className="flex flex-wrap gap-1">
         <button type="button" onClick={()=>setAttackOptionsOpen(true)}
          className="rounded-lg border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300">
          <Info size={13} className="mr-1 inline-block"/>Opciones del ataque
         </button>
         <button type="button" disabled={!ready} onClick={()=>void submit({kind:"WAIT"})}
          className="rounded-lg border border-zinc-700 px-2 py-1 text-[11px] disabled:opacity-35">
          <Undo2 size={13} className="mr-1 inline-block"/>{temporal?"Esperar":"Terminar turno"}
         </button>
        </div>
       </div>}
      {panel==="construction"&&canCreateObjects&&state.status==="ACTIVE"&&
       <div className="space-y-2 pt-1" aria-label="Crear objetos junto a los planos">
        <p className="text-[11px] text-cyan-200">
         {constructionFieldPoint?"Posición marcada":"Marca la posición a la izquierda"} · elevación de base {constructionHeightMeters.toFixed(1)} m
        </p>
        <div className="grid gap-1.5">
         {(constructionSkills[side]??[]).map(skill=>{
          const nextRound=state.skillCooldowns?.[side]?.[String(skill.id)]??0;
          const unavailable=nextRound===-1||nextRound>state.round;
          const requiresSolidSize=constructionForm==="BLOCK"&&
           skill.constructionMaterial!=="LIGHT"&&skill.constructionMaterial!=="MIRROR";
          const validSolidSize=constructionFootprintRadiusMeters!==""&&constructionSolidHeightMeters!==""&&
           Number.isFinite(Number(constructionFootprintRadiusMeters))&&
           Number(constructionFootprintRadiusMeters)>=0.1&&Number(constructionFootprintRadiusMeters)<=3&&
           Number.isFinite(Number(constructionSolidHeightMeters))&&
           Number(constructionSolidHeightMeters)>=0.1&&
           constructionHeightMeters+Number(constructionSolidHeightMeters)<=10;
          const disabled=!ready||!constructionFieldPoint||!constructionCenter||unavailable||
           (requiresSolidSize&&!validSolidSize)||
           (state.mana?.[side]?.current??0)<skill.manaCost||
           (skill.constructionMaterial==="MIRROR"&&targetDistance>(skill.rangeMeters??0));
          return <button key={skill.id} type="button" disabled={disabled} onClick={()=>castSkill(skill)}
           className="min-h-10 rounded-lg border border-cyan-500/70 bg-cyan-950/30 px-2 py-1.5 text-[11px] text-cyan-100 disabled:opacity-35">
           <Plus size={13} className="mr-1 inline-block"/>Crear con {skill.name} · {skill.manaCost} maná
          </button>;
         })}
        </div>
        <button type="button" onClick={()=>setConstructionOptionsOpen(true)}
         className="rounded-lg border border-cyan-500/40 px-2 py-1 text-[11px] text-cyan-200">
         <Info size={13} className="mr-1 inline-block"/>Opciones de creación
        </button>
       </div>}
     </section>
    </div>
    {(combatChargeBalance(state,side,"LUNAR_CHARGES")>0||
      (state.summons??[]).some(x=>x.owner===side&&x.contactEffects?.some(e=>
        e.kind==="INVERT_STATUS"&&e.chargeAccumulator==="LUNAR_CHARGES")))&&
       <p className="mt-3 rounded-lg border border-violet-500/40 px-3 py-2 text-sm text-violet-200" role="status">
        🌙 Reserva Lunar: <strong>{combatChargeBalance(state,side,"LUNAR_CHARGES")}/6</strong> cargas propias
       </p>}
    {activeChaosField(state,side)&&<p role="status"
       className="mt-3 rounded-lg border border-fuchsia-700/60 bg-fuchsia-950/30 px-3 py-2 text-xs text-fuchsia-100">
       🌀 Estás dentro de un campo caótico: tus movimientos deliberados giran
       {" "}{activeChaosField(state,side)?.degrees}° antes de ejecutarse.
       Los obstáculos siguen bloqueando el paso.
     </p>}
    {(state.summons?.length??0)>0&&<section className="mt-4 space-y-2 rounded-xl border border-emerald-500/30 bg-zinc-950/70 p-3" aria-label="Criaturas invocadas">
     <h2 className="text-sm font-semibold text-emerald-200">🐇 Criaturas en el campo</h2>
     <p className="text-xs text-zinc-400">Atacar y acompañar funcionan automáticamente en las oportunidades de cada criatura, según su velocidad y PA propios. Cambiar sus órdenes cuesta 1 PA al invocador. Mantener posición y Manual no actúan solos. El mantenimiento se cobra al iniciar cada turno.</p>
     {(state.summonStatuses?.length??0)>0&&<div className="space-y-1 rounded-lg border border-zinc-800 p-2 text-xs">
       <strong className="text-cyan-200">Estados temporales activos</strong>
       {state.summonStatuses?.map(status=><p key={status.id} className="text-zinc-300">
         {state.actors[status.target].name}: {friendlyMicroKey(status.stat)} {status.operation==="MULTIPLIER"?"×"+status.value:
           (status.value>=0?"+":"")+status.value} · {Math.max(0,status.expiresAtRound-state.round)} turnos
       </p>)}
     </div>}
     <div className="grid gap-2 sm:grid-cols-2">
      {state.summons?.map(summon=>{
       const combatChoice=summon.contactEffects?.flatMap(effect=>
         effect.kind==="APPLY_STATUS"&&typeof effect.stat!=="string"&&effect.stat.mode==="COMBAT"
           ?[effect.stat]:[])[0];
       const inversionRule=summon.contactEffects?.find(effect=>
         effect.kind==="INVERT_STATUS"&&effect.selection==="SELECTED_DEBUFF");
       const inversionTarget=inversionRule?.target==="USER"?summon.owner:
         summon.owner==="PLAYER"?"NPC":"PLAYER";
       const reversible=(state.summonStatuses??[]).filter(status=>
         status.target===inversionTarget&&
         (status.operation==="MULTIPLIER"?status.value<1:status.value<0));
       const selectedStat=summonChosenStats[summon.id]??combatChoice?.allowed[0];
       const selectedStatusId=summonChosenStatuses[summon.id]??reversible[0]?.id;
       const opponentSide=summon.owner==="PLAYER"?"NPC":"PLAYER";
       const hostileSummons=(state.summons??[]).filter(s=>s.owner!==summon.owner);
       const chosenTarget=summon.targetId?.startsWith("SUMMON:")&&
         hostileSummons.some(s=>"SUMMON:"+s.id===summon.targetId)
           ?summon.targetId:"FIGHTER:"+opponentSide;
       return <div key={summon.id}
       className={"space-y-2 rounded-lg border p-2 text-xs "+(summon.owner===side?"border-emerald-700/50":"border-rose-700/50")}>
       <div className="flex flex-wrap items-center justify-between gap-1">
        <strong>{summon.label}</strong>
        <span className="text-zinc-400">{summon.owner===side?"Aliada":"Rival"} · {Math.max(0,summon.expiresAtRound-state.round)} turnos</span>
       </div>
       <p className="text-zinc-300">Integridad {Math.ceil(summon.integrity)} · Golpes {summon.hitCount}/{summon.hitLimit} · Mantenimiento {summon.maintenanceMana} maná</p>
       <p className="text-zinc-400">Modo {summon.behavior.mode==="FOLLOW"?"Acompañar":summon.behavior.mode==="ATTACK"?"Atacar":summon.behavior.mode==="PROTECT"?"Proteger":summon.behavior.mode==="HOLD"?"Mantener posición":"Manual"} · Objetivo {summon.behavior.mode==="FOLLOW"||summon.behavior.mode==="PROTECT"||summon.behavior.target==="USER"
         ?"invocador":hostileSummons.find(s=>"SUMMON:"+s.id===chosenTarget)?.label??state.actors[opponentSide].name} · Acciones propias: {summon.autoSpentAp??0}</p>
       {Object.keys(summon.charges??{}).filter(name=>!summon.chargesMigrated).map(name=>
         <p key={name} className="text-violet-300">🌙 {friendlyMicroKey(name)}: {combatChargeBalance(state,summon.owner,name)}/6 cargas del propietario</p>)}
       {summon.fusedFrom?.length?<p className="text-violet-200">
          🌀 Fusionada a partir de {summon.fusedFrom.length} criaturas
        </p>:null}
        {summon.chaosField?<p className="text-fuchsia-200">
          Campo de caos · radio {summon.chaosField.radiusMeters} m ·
          giro actual {" "}{chaosRotationDegrees(summon.chaosField,summon.createdRound,state.round)}°
          {summon.chaosField.rotateEachRound?" (cambia por ronda)":" (fijo)"}
        </p>:null}
        {summon.contactEffects?.length? <p className="text-emerald-300">
         {summon.contactEffects.length} efecto(s) al contacto · {summon.behavior.trigger==="HP_DAMAGE"?"requiere daño real a HP":"requiere contacto"}
       </p>:null}
       {summon.owner===side&&hasAccess&&state.status==="ACTIVE"&&<div className="space-y-2">
        {combatChoice&&<label className="block text-xs">Estadística para el próximo contacto
          <select value={selectedStat} onChange={e=>setSummonChosenStats(values=>({...values,[summon.id]:e.target.value}))}
           className="mt-1 w-full rounded border border-zinc-700 bg-zinc-900 p-2">
           {combatChoice.allowed.map(stat=><option key={stat} value={stat}>{friendlyMicroKey(stat)}</option>)}
          </select>
        </label>}
        {inversionRule&&<label className="block text-xs">Debilitamiento a invertir
          <select value={selectedStatusId??""} onChange={e=>setSummonChosenStatuses(values=>({...values,[summon.id]:e.target.value}))}
           className="mt-1 w-full rounded border border-zinc-700 bg-zinc-900 p-2">
           {reversible.length===0&&<option value="">No hay debilitamientos activos</option>}
           {reversible.map(status=><option value={status.id} key={status.id}>
             {friendlyMicroKey(status.stat)} · {state.actors[status.target].name} · {status.operation==="MULTIPLIER"?"×"+status.value:status.value}
           </option>)}
          </select>
        </label>}
        <label className="block text-xs">Comportamiento (cambiar cuesta 1 PA)
         <select value={summon.behavior.mode} disabled={!ready} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-900 p-2 disabled:opacity-40"
          onChange={e=>void submit({kind:"COMMAND_SUMMON",summonId:summon.id,order:"CHANGE_BEHAVIOR",
            newBehavior:e.target.value as typeof summon.behavior.mode})}>
          {[...new Set(["FOLLOW",...summon.behavior.allowedModes])].map(mode=><option key={mode} value={mode}>
           {mode==="FOLLOW"?"Acompañar al invocador":mode==="ATTACK"?"Atacar automáticamente":mode==="PROTECT"?"Proteger (seguir de cerca)":mode==="HOLD"?"Mantener posición":"Control manual"}
          </option>)}
         </select>
        </label>
        {summon.behavior.target==="OPPONENT"&&<label className="block text-xs">
         Objetivo de esta criatura (cambiar cuesta 1 PA)
         <select value={chosenTarget} disabled={!ready}
          onChange={e=>void submit({kind:"COMMAND_SUMMON",summonId:summon.id,
            order:"CHANGE_TARGET",targetId:e.target.value})}
          className="mt-1 w-full rounded border border-zinc-700 bg-zinc-900 p-2 disabled:opacity-40">
          <option value={"FIGHTER:"+opponentSide}>{state.actors[opponentSide].name}</option>
          {hostileSummons.map(target=><option key={target.id} value={"SUMMON:"+target.id}>
           🐇 {target.label} (integridad {Math.ceil(target.integrity)})
          </option>)}
         </select>
        </label>}
        <div className="flex flex-wrap gap-2">
         <button type="button" disabled={!ready}
          onClick={()=>void submit({kind:"COMMAND_SUMMON",summonId:summon.id,order:"ACT",
            chosenStat:selectedStat,chosenStatusId:selectedStatusId})}
          className="rounded border border-emerald-500/60 px-3 py-2 text-emerald-200 disabled:opacity-40">
          Ordenar acción inmediata (1 PA)
         </button>
         {summon.behavior.allowedModes.includes("MANUAL")&&<button type="button"
          disabled={!ready||!drawnMovement}
          title="Usa el vector dibujado en el plano superior."
          onClick={()=>drawnMovement&&void submit({kind:"COMMAND_SUMMON",summonId:summon.id,order:"MOVE",planarMove:drawnMovement})}
          className="rounded border border-cyan-600/50 px-3 py-2 text-cyan-200 disabled:opacity-40">Mover según trazo</button>}
         {summon.behavior.target==="OPPONENT"&&(summon.behavior.mode==="ATTACK"||summon.behavior.allowedModes.includes("MANUAL"))&&
          <button type="button" disabled={!ready}
           onClick={()=>void submit({kind:"COMMAND_SUMMON",summonId:summon.id,order:"ATTACK",
             chosenStat:selectedStat,chosenStatusId:selectedStatusId})}
           className="rounded border border-rose-600/50 px-3 py-2 text-rose-200 disabled:opacity-40">
           Ordenar ataque (1 PA)
          </button>}
         {temporal&&<p role="status" className="w-full text-xs text-cyan-200">
          La orden manual reserva 1 PA y se resuelve al finalizar su intervalo, sin adelantar los ataques automáticos de la criatura.
         </p>}
        </div>
       </div>}
      </div>;})}
     </div>
    </section>}
    {defending&&hasAccess&&<div ref={reactionSectionRef} className="mt-4 scroll-mt-24 space-y-3">
     <h2 className="font-bold text-lg">Elige tu respuesta</h2>
     {!hasReactionBudget&&<p role="status" className="rounded-lg border border-amber-400/50 bg-amber-400/10 p-3 text-sm text-amber-200">
      No puedes esquivar ni defenderte activamente: {temporal?"te faltan puntos de acción":actor&&remainingAp(actor)<=0?"agotaste tus puntos de acción":"agotaste los 100 ticks de este turno"}. Puedes recibir el impacto sin gastar otra acción.
     </p>}
     <div className="grid grid-cols-4 gap-2 sm:grid-cols-8" role="group" aria-label="Opciones de defensa">
      {options.filter(opt=>!hasReactionBudget?opt.value==="NONE":pending.usesMagic
        ? ["DODGE","MAGIC_FIELD","CONSTRUCTION","ENDURE","COUNTER","NONE"].includes(opt.value)&&
          (opt.value!=="CONSTRUCTION"||defenderBlocks.length>0)
        : (opt.value!=="MAGIC_FIELD"||pending.hybridMagicalContact)&&
          (!pending.attackArea||opt.value!=="DEFLECT")&&
          (opt.value!=="CONSTRUCTION"||defenderBlocks.length>0)).filter(opt=>counterAllowed||opt.value!=="COUNTER").map(opt=>{
       const DefenseIcon=defenseIcons[opt.value];
       const active=selectedDefense===opt.value;
       return <button key={opt.value} type="button" aria-pressed={active} aria-label={opt.label} title={opt.label}
        disabled={(opt.value==="MAGIC_FIELD"&&(state.mana?.[side]?.current??0)<1)||
          (opt.value==="COUNTER"&&!counterPlan)}
        onClick={()=>setDefense(opt.value)}
        className={"flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl border px-1 py-2 text-[10px] transition disabled:opacity-30 "+
          (active?"border-amber-400 bg-amber-400/15 text-amber-200":"border-zinc-700 bg-zinc-900/60 text-zinc-400 hover:border-zinc-500 hover:text-white")}>
        <DefenseIcon size={24} strokeWidth={1.7}/><span className="text-center leading-3">{opt.label}</span>
       </button>;
      })}
     </div>
     <p className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-xs text-zinc-300">
      {options.find(opt=>opt.value===selectedDefense)?.description}
      {selectedDefense==="MAGIC_FIELD"&&actor?.magicFieldDescription?" · "+actor.magicFieldDescription:""}
      {selectedDefense==="MAGIC_FIELD"?" · "+fieldNames[actor?.magicFieldType??"CONCENTRATED"]:""}
     </p>
     {selectedDefense==="COUNTER"&&<div className="space-y-2 rounded-lg border border-rose-500/30 bg-rose-950/10 p-2 text-xs">
      <p className="font-semibold text-rose-200">Intercambio simultáneo: ambos golpes se resuelven, aunque uno resulte letal. No se reduce el daño recibido.</p>
      <div className="flex flex-wrap gap-2">
       <button type="button" aria-pressed={!counterMagic} onClick={()=>setCounterMagic(false)}
        className={"rounded-lg border px-2 py-1.5 "+(!counterMagic?"border-rose-300 text-rose-100":"border-zinc-700 text-zinc-400")}>
        Priorizar arma o golpe
       </button>
       <button type="button" aria-pressed={counterMagic} onClick={()=>setCounterMagic(true)}
        disabled={(state.mana?.[side]?.current??0)<1}
        className={"rounded-lg border px-2 py-1.5 disabled:opacity-35 "+(counterMagic?"border-violet-300 text-violet-100":"border-zinc-700 text-zinc-400")}>
        Priorizar magia · 1 maná
       </button>
      </div>
      <p role="status" className="text-zinc-300">{counterPlan
        ? "Preparado: "+(counterPlan.usesMagic?"magia básica":
            counterPlan.rangedPhysical?"proyectil físico":"golpe físico")+
          " · 1 PA · "+Math.min(100,turnTicks(actor!,counterPlan.usesMagic?undefined:counterPlan.attackType))+" ticks"
        :"No tienes un ataque al alcance o te faltan PA, ticks o maná."}</p>
     </div>}
     {(pending.usesMagic||pending.rangedPhysical||(pending.attackArea&&pending.attackArea.shape!=="SELF_FIELD"))&&["DODGE","DEFLECT"].includes(selectedDefense)&&<div className="space-y-2">
      <p className="text-sm text-zinc-300">{pending.rangedPhysical?"Predice el impacto del proyectil para esquivar o interceptarlo; NO marques una zona segura.":pending.attackArea?.shape==="STRIP"?"Predice el centro de la franja; su orientación exacta se revelará tras el ataque."
       :pending.attackArea?.shape==="CONE"?"Predice el vértice del cono; su dirección exacta permanece oculta."
       :pending.attackArea?.shape==="SWEEP"?"Predice el centro del arco; su dirección exacta permanece oculta.":(pending.attackArea&&pending.attackArea.shape!=="SELF_FIELD")?"Predice el epicentro del ataque circular; NO marques una zona segura.":"Predice el centro del ataque mágico: debes señalar dónde crees que está, NO dónde estarías a salvo."} Toca el terreno para marcarlo. La región resaltada es una pista, no el punto exacto; acertar la predicción también requiere superar la tirada defensiva.</p>
      
      <p className="text-xs text-zinc-400">{predictedCenter?"Predicción marcada. Puedes cambiarla tocando otro punto.":"Aún no has señalado el posible impacto."}</p>
     </div>}
     {selectedDefense==="DEFLECT"&&<label className="block text-sm">Orientación de la guardia: {angle}°
      <input className="mt-2 w-full" type="range" min="0" max="359" value={angle}
       onChange={e=>setAngle(Number(e.target.value))}/>
      <span className="block text-xs text-zinc-400">Orientación aproximada: {guardHint(deflectionAlignment(pending.trajectory,angle))}. No garantiza desviar el golpe; también intervienen tu agilidad, la fuerza rival y la tirada.</span>
     </label>}
     {selectedDefense==="DODGE"&&dodgeDirection==="WEAPON"&&droppedForActor.length>1&&
      <label className="block text-sm">Arma hacia la que esquivar
       <select value={activeRecoverSlot} onChange={e=>setRecoverSlot(e.target.value as "MAIN_HAND"|"OFF_HAND")}
         className="ml-2 rounded-lg border border-zinc-700 bg-zinc-900 p-2">
         {droppedForActor.map(w=><option key={"dodge-"+(w.slot??"MAIN_HAND")} value={w.slot??"MAIN_HAND"}>{w.weapon.name} · {w.slot==="OFF_HAND"?"Secundaria":"Principal"}</option>)}
       </select>
      </label>}
     {selectedDefense==="DODGE"&&<label className="block text-sm">Desplazamiento al esquivar
       <select value={dodgeDirection} onChange={e=>setDodgeDirection(e.target.value as "AWAY"|"TOWARD"|"WEAPON")} className="ml-2 rounded-lg border border-zinc-700 bg-zinc-900 p-2">
         <option value="AWAY">Alejarse</option><option value="TOWARD">Acercarse</option>
         {state.droppedWeapons?.some(w=>w.owner===side)&&<option value="WEAPON">Hacia el arma arrojada</option>}
       </select>
     </label>}
     {selectedDefense==="BLOCK"&&activeBlockSlot&&<label className="block text-sm">Arma con la que bloquear (o escudo)
      <select aria-label="Arma para bloquear" value={activeBlockSlot}
       onChange={e=>setBlockWeaponSlot(e.target.value as "MAIN_HAND"|"OFF_HAND")}
       className="ml-2 rounded-lg border border-zinc-700 bg-zinc-900 p-2">
       {combatWeaponOperational(actor?.equippedWeapon)&&<option value="MAIN_HAND">Principal · {actor!.equippedWeapon!.name} ({actor!.equippedWeapon!.durability??actor!.weaponIntegrity}/100)</option>}
       {combatWeaponOperational(actor?.offhandWeapon)&&<option value="OFF_HAND">Secundaria · {actor!.offhandWeapon!.name} ({actor!.offhandWeapon!.durability??actor!.weaponIntegrity}/100)</option>}
       {!actor?.offhandWeapon&&offhandShield&&offhandShield.durability>0&&
        <option value="OFF_HAND">Escudo · {offhandShield.name} ({offhandShield.durability}/100)</option>}
      </select>
      <span className="mt-1 block text-xs text-zinc-400">Resistencia física del material: {activeBlockingWeapon?.materialPhysicalResistance&&activeBlockingWeapon.materialPhysicalResistance>0
       ?activeBlockingWeapon.materialPhysicalResistance:100} · el acero (100) tiene desgaste neutro.</span>
     </label>}
     {selectedDefense==="BLOCK"&&!activeBlockSlot&&
      (actor?.equippedWeapon||actor?.offhandWeapon||offhandShield)&&
      <p role="status" className="text-xs text-amber-300">
       No hay armas ni escudos utilizables para bloquear. El equipamiento roto no intercepta como un objeto íntegro; puedes elegir otra defensa.
      </p>}
     {selectedDefense==="CONSTRUCTION"&&defenderBlocks.length>0&&
      <label className="block text-sm">Bloque que interceptará el golpe
       <select value={chosenDefenseConstruction} onChange={e=>setDefenseConstruction(e.target.value)}
        className="mt-1 block w-full rounded-lg border border-zinc-700 bg-zinc-900 p-2">
        {defenderBlocks.map(block=><option key={block.id} value={block.id}>
          {block.label} · resistencia restante {block.durability}
          {block.passive?" · pasiva activa":""}
        </option>)}
       </select>
      </label>}
     <button onClick={()=>void submit({kind:"DEFEND",defense:selectedDefense,
       counterMagic:selectedDefense==="COUNTER"?counterMagic:undefined,
       planarMove:paidReactionMovement,
       constructionId:selectedDefense==="CONSTRUCTION"?chosenDefenseConstruction:undefined,defenseAngle:angle,weaponSlot:selectedDefense==="BLOCK"?activeBlockSlot:
        selectedDefense==="DODGE"&&dodgeDirection==="WEAPON"?activeRecoverSlot:undefined,
       dodgeDirection:selectedDefense==="DODGE"&&!preparedMovement?dodgeDirection:undefined,
        predictedCenter:(pending.usesMagic||pending.rangedPhysical||(pending.attackArea&&pending.attackArea.shape!=="SELF_FIELD"))&&["DODGE","DEFLECT"].includes(selectedDefense)?predictedCenter??undefined:undefined})}
      disabled={busy||(selectedDefense==="COUNTER"&&!counterPlan)||
        (!!paidReactionMovement&&!canCombine)||
        ((pending.usesMagic||pending.rangedPhysical||(pending.attackArea&&pending.attackArea.shape!=="SELF_FIELD"))&&["DODGE","DEFLECT"].includes(selectedDefense)&&!predictedCenter)} className="rounded-lg bg-amber-400 px-5 py-3 font-bold text-zinc-950 disabled:opacity-50">
      {busy?"Resolviendo…":!hasReactionBudget?"Recibir impacto (sin reacción)":selectedDefense==="COUNTER"?"Atacar mientras recibes el impacto · 1 PA":selectedDefense==="NONE"?"Recibir impacto · 0 PA":paidReactionMovement?"Mover + reaccionar · 2 PA":"Responder al ataque · 1 PA"}
     </button>
    </div>}
    {!pending&&state.status==="ACTIVE"&&hasAccess&&<CombatDialog
     open={attackOptionsOpen} title="Opciones avanzadas del ataque"
     onClose={()=>setAttackOptionsOpen(false)}>
     {(state.consumables?.[side]??[]).some(item=>item.quantity>0)&&<section className="rounded-xl border border-emerald-500/25 bg-emerald-950/10 p-3">
      <h3 className="font-semibold text-emerald-200">Consumibles del encuentro</h3>
      <p className="mt-1 text-xs text-zinc-400">Las pociones gastan una acción, PA y ticks. Las de personajes reales se descuentan del inventario al usarlas.</p>
      <div className="mt-3 flex flex-wrap gap-2">
       {(state.consumables?.[side]??[]).filter(item=>item.quantity>0).map((item,index)=>{
        const full=item.action==="HEAL_HP"?(actor?.hp??0)>=(actor?.maxHp??0):
         (state.mana?.[side]?.current??0)>=(state.mana?.[side]?.max??0);
        return <button type="button" key={item.itemId+":"+(item.characterItemId??index)}
         onClick={()=>{
          const key=combatResourceRequestKey(id,side,state,{kind:"USE_ITEM",
           itemId:item.itemId,characterItemId:item.characterItemId});
          const previous=itemRequestRef.current;
          const requestId=previous?.key===key?previous.id:crypto.randomUUID();
          itemRequestRef.current={key,id:requestId};
          void submit({kind:"USE_ITEM",itemId:item.itemId,characterItemId:item.characterItemId,requestId});
         }}
         disabled={!ready||busy||full} title={full?"Ya tienes el recurso al máximo":item.name}
         className="rounded-lg border border-emerald-400/40 bg-zinc-900 px-3 py-2 text-sm text-emerald-200 disabled:opacity-40">
         {item.action==="HEAL_HP"?"HP":"Maná"} +{item.amount} · {item.quantity} ud.
        </button>;
       })}
      </div>
     </section>}
     <details className="rounded-lg border border-zinc-800 p-2">
      <summary className="cursor-pointer text-xs text-zinc-400">Desplazamiento avanzado y recuperación de armas</summary>
     <div className="mt-2 flex flex-wrap items-end gap-3">
      <label className="text-sm">Avanzar (máx. {maxMove} m)
       <input type="number" min="0" max={maxMove} step="0.5" value={meters}
        onChange={e=>setMeters(Number(e.target.value))}
        className="mt-1 block w-32 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2"/>
      </label>
      <select aria-label="Dirección del desplazamiento" value={moveDirection} onChange={e=>setMoveDirection(e.target.value as "TOWARD"|"AWAY"|"WEAPON")} className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2"><option value="TOWARD">Acercarse</option><option value="AWAY">Alejarse</option>{state?.droppedWeapons?.some(w=>w.owner===side)&&<option value="WEAPON">Ir hacia arma arrojada</option>}</select>
      {moveDirection==="WEAPON"&&droppedForActor.length>1&&<select aria-label="Arma por recuperar"
        value={activeRecoverSlot} onChange={e=>setRecoverSlot(e.target.value as "MAIN_HAND"|"OFF_HAND")}
        className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2">
        {droppedForActor.map(w=><option key={(w.slot??"MAIN_HAND")+w.weapon.name} value={w.slot??"MAIN_HAND"}>{w.weapon.name} · {w.slot==="OFF_HAND"?"Secundaria":"Principal"}</option>)}
      </select>}
      <button disabled={!ready} onClick={()=>void submit({kind:"MOVE",meters,direction:moveDirection,weaponSlot:moveDirection==="WEAPON"?activeRecoverSlot:undefined})}
       className="rounded-lg border border-cyan-500 px-4 py-2 text-cyan-200 disabled:opacity-40"><Footprints size={17} className="mr-1 inline-block align-[-3px]"/> Mover</button>
      <button disabled={!ready} onClick={()=>void submit({kind:"WAIT"})}
       className="rounded-lg border border-zinc-500 px-4 py-2 disabled:opacity-40"><Undo2 size={17} className="mr-1 inline-block align-[-3px]"/> {temporal?"Esperar":"Terminar turno"}</button>
     </div>
     </details>
     <div className="rounded-xl border border-zinc-700 p-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
       <b>{attackMode==="MAGIC_AREA"?(preparedAreaSkill?"Marca el epicentro de "+preparedAreaSkill.name:displayedAttackType==="CUT"?"Elige el centro de la línea mágica":displayedAttackType==="PIERCE"?"Elige la punta mágica":"Elige el centro de la explosión"):displayedAttackType==="PIERCE"?"Marca el punto de perforación":displayedAttackType==="BLUNT"?"Dibuja un golpe contundente rígido":"Dibuja la trayectoria del corte"}</b>
       <button onClick={()=>{setPoints(physicalAnchor?[physicalAnchor,physicalAnchor]:defaultPath);setAreaCenter(null);}} className="rounded border border-zinc-600 px-3 py-1 text-xs">Restablecer</button>
      </div>
      <p className="mb-2 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
       {attackMode==="MAGIC_AREA"?<><WandSparkles size={16}/> {preparedAreaSkill?`Habilidad de área: ${preparedAreaSkill.name}`:"Magia básica"}</>:
        <><Swords size={16}/> {selectedWeapon?.name??(activeAttackSource==="KICK"?"Patada":activeAttackSource==="FIST_LEFT"?"Puño izquierdo":"Puño derecho")}</>}
       <span>· Cambia de mano o magia en el panel inferior.</span>
      </p>
      {attackMode!=="MAGIC_AREA"&&<details className="mb-3 rounded-lg border border-zinc-800 bg-zinc-900/40 p-2">
       <summary className="cursor-pointer text-xs text-zinc-400">Otras opciones: puños, patada, proyectiles y arrojar armas</summary>
       <div className="mt-2 flex flex-wrap gap-2">
        {(["FIST_RIGHT","FIST_LEFT","KICK"] as const).map(source=><button type="button" key={source}
         aria-pressed={activeAttackSource===source} onClick={()=>{setAttackSource(source);setAttackMode("PHYSICAL");setAreaCenter(null);}}
         className={"flex min-h-9 items-center gap-1 rounded-lg border px-2 text-xs "+
          (activeAttackSource===source?"border-cyan-400 text-cyan-200":"border-zinc-700 text-zinc-400")}>
         {source==="KICK"?<Footprints size={15}/>:<Hand size={15}/>} {source==="KICK"?"Patada":source==="FIST_LEFT"?"Puño izquierdo":"Puño derecho"}
        </button>)}
        {selectedWeapon?.throwable&&<button type="button" onClick={()=>{setAttackMode(attackMode==="THROW"?"PHYSICAL":"THROW");setAreaCenter(null);}}
         aria-pressed={attackMode==="THROW"} className="flex min-h-9 items-center gap-2 rounded-lg border border-zinc-700 px-3 text-xs text-zinc-300">
         <Send size={15}/> {attackMode==="THROW"?"Volver a cuerpo a cuerpo":"Arrojar arma"}
        </button>}
        {selectedWeapon?.mode==="RANGED"&&<button type="button" onClick={()=>{setAttackMode("RANGED");setAreaCenter(null);}}
         aria-pressed={attackMode==="RANGED"} className="flex min-h-9 items-center gap-2 rounded-lg border border-zinc-700 px-3 text-xs text-zinc-300">
         <Target size={15}/> Disparo a distancia
        </button>}
       </div>
      </details>}
      {(enemyMirrors.length>0||enemySummons.length>0)&&<label className="mb-3 block text-sm">Objetivo del ataque
       <select value={selectedAttackTargetId} disabled={!secondaryTargetSupported} onChange={e=>setAttackTargetId(e.target.value)}
        className="mt-1 block w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 disabled:opacity-50">
        <option value="">Personaje rival</option>
        {enemySummons.map(summon=><option key={summon.id} value={"SUMMON:"+summon.id}>
         🐇 {summon.label} · integridad {Math.ceil(summon.integrity)} · golpes {summon.hitCount}/{summon.hitLimit}
        </option>)}
        {enemyMirrors.map(mirror=><option key={mirror.id} value={mirror.id}>
         {mirror.label} · resistencia {mirror.durability} · posición {Math.round(mirror.center.x*100)}%, {Math.round(mirror.center.y*100)}%
        </option>)}
       </select>
       <span className="mt-1 block text-xs text-zinc-400">{temporal
        ?"Puedes dirigir golpes físicos, magia básica, disparos y armas arrojadas a criaturas o espejos. Las habilidades compatibles también pueden seleccionarlos."
        :"Puedes atacar invocaciones para reducir su integridad y destruirlas al llegar a su límite de impactos. Los espejos siguen reflejando magia."}</span>
      </label>}
      <p className="mb-2 text-xs text-zinc-400">{attackMode==="MAGIC_AREA"
       ? preparedAreaSkill?.attackArea
          ? preparedAreaSkill.attackArea.shape==="STRIP"
            ? "Marca el centro de "+preparedAreaSkill.name+". La franja mide "+preparedAreaSkill.attackArea.lengthMeters+" × "+preparedAreaSkill.attackArea.widthMeters+" m y puedes girarla con el deslizador. El alcance se verifica por separado; el defensor no verá el ángulo hasta resolver el ataque."
            : preparedAreaSkill.attackArea.shape==="CONE"
             ? "Marca el vértice del cono de "+preparedAreaSkill.name+". Radio: "+preparedAreaSkill.attackArea.radiusMeters+" m, apertura: "+preparedAreaSkill.attackArea.openingDegrees+"°. Gira el cono para cubrir al objetivo; el alcance real se comprueba por separado."
            : preparedAreaSkill.attackArea.shape==="SWEEP"
             ? "Marca el centro del barrido de "+preparedAreaSkill.name+". El arco abarca de "+preparedAreaSkill.attackArea.innerRadiusMeters+" a "+preparedAreaSkill.attackArea.outerRadiusMeters+" m y tiene apertura "+preparedAreaSkill.attackArea.openingDegrees+"°. Gíralo con el deslizador."
             : "Toca el epicentro para "+preparedAreaSkill.name+". Radio real: "+preparedAreaSkill.attackArea.radiusMeters+" m en el lienzo local de 10 × 10 m. Solo reciben impacto los objetivos dentro del círculo. La distancia máxima de lanzamiento se verifica por separado y el defensor solo verá la región aproximada."
          : "Toca una posición: el punto será el epicentro y el círculo la zona de explosión. El defensor solo verá la región aproximada. Ataque mágico básico: "+BASIC_MAGIC_MANA_COST+" maná y alcance "+BASIC_MAGIC_RANGE_METERS+" m."
       : physicalAnchor
        ? "Esta arma o mano continúa desde su último ataque (punto verde). Cambiar de arma o mano conserva su propia trayectoria."
        : "Arrastra el dedo o el cursor. La dirección final influye en la posibilidad de desviar el golpe."}</p>
      {attackMode!=="MAGIC_AREA"&&<p className="mb-2 text-xs text-rose-200">El objetivo está marcado en rojo. El corte debe cruzarlo; el golpe y la perforación deben terminar dentro de su zona. Fuera del alcance efectivo disminuye la precisión.</p>}
      {(attackMode==="RANGED"||attackMode==="THROW")&&
       <div className="mb-3 grid gap-3 rounded-lg border border-amber-800/50 bg-zinc-950/50 p-3 sm:grid-cols-2" aria-label="Alturas de la trayectoria del proyectil">
        <label className="text-xs text-amber-100">Altura de salida: {projectileLaunchHeight.toFixed(2)} m
         <input type="range" min={0} max={10} step={0.25} value={projectileLaunchHeight}
          aria-label="Altura de salida del proyectil" onChange={e=>{
            const next=Number(e.target.value);setProjectileLaunchHeight(next);
            setProjectileArcRise(prev=>Math.min(prev,Math.max(0,10-Math.max(next,projectileImpactHeight))));
          }}
          className="mt-2 w-full accent-amber-400"/>
        </label>
        <label className="text-xs text-amber-100">Altura de impacto: {projectileImpactHeight.toFixed(2)} m
         <input type="range" min={0} max={10} step={0.25} value={projectileImpactHeight}
          aria-label="Altura de impacto del proyectil" onChange={e=>{
            const next=Number(e.target.value);setProjectileImpactHeight(next);
            setProjectileArcRise(prev=>Math.min(prev,Math.max(0,10-Math.max(projectileLaunchHeight,next))));
          }}
          className="mt-2 w-full accent-amber-400"/>
        </label>
        <label className="text-xs text-amber-100 sm:col-span-2">
         Elevación del arco sobre la línea recta: {projectileArcRise.toFixed(2)} m
         <input type="range" min={0} max={maxProjectileArcRise} step={0.25}
          value={Math.min(projectileArcRise,maxProjectileArcRise)}
          aria-label="Elevación del arco del proyectil" onChange={e=>setProjectileArcRise(Number(e.target.value))}
          className="mt-2 w-full accent-amber-400"/>
        </label>
        <p className="text-[11px] text-zinc-400 sm:col-span-2">
         Con 0 m de arco el proyectil sigue una línea recta. Al aumentarlo, asciende sobre ella a mitad del recorrido y vuelve a la altura de impacto. La colisión comprueba toda la curva en el plano horizontal real: puede superar paredes bajas, chocar con obstáculos elevados o romper varias barreras. El punto del lienzo sigue determinando si aciertas al objetivo.
        </p>
       </div>}
      
      {attackMode==="MAGIC_AREA"&&isOrientedCombatArea(preparedAreaSkill?.attackArea)&&
       <label className="mt-3 block max-w-md text-sm text-violet-200">
        Dirección {preparedAreaSkill?.attackArea?.shape==="STRIP"?"de la franja":preparedAreaSkill?.attackArea?.shape==="CONE"?"del cono":"del barrido"}: {areaAngleDegrees}°
        <input type="range" min={0} max={359} step={1} value={areaAngleDegrees}
         aria-label={preparedAreaSkill?.attackArea?.shape==="STRIP"?"Dirección de la franja en grados":preparedAreaSkill?.attackArea?.shape==="CONE"?"Dirección del cono en grados":"Dirección del barrido en grados"}
         onChange={e=>setAreaAngleDegrees(Number(e.target.value))}
         className="mt-2 w-full accent-violet-400"/>
        <span className="mt-1 block text-xs text-zinc-400">0° horizontal · 90° vertical · el ángulo solo se revela tras la reacción.</span>
       </label>}
      <div className="mt-3 flex flex-wrap items-end gap-3">
       <p className="flex items-center gap-2 text-xs text-zinc-300">
        <Swords size={16} className="text-rose-300"/> {attackNames[displayedAttackType]}
        <span className="text-zinc-500">{preparedAreaSkill&&attackMode==="MAGIC_AREA"?
         "Tipo de la habilidad":"Según ficha o arma"}</span>
       </p>
       {!preparedAreaSkill&&basicOutOfRange&&<p role="status" className="mb-2 text-xs text-amber-300">
         {movementOrder==="AFTER"?"«Atacar y mover» exige estar al alcance antes del desplazamiento. ":""}
         El objetivo está a {attackDistance.toFixed(2)} m; el alcance máximo de este ataque es {basicReach.toFixed(2)} m.
         {drawnMovement&&afterMovementDistance>basicReach
          ?" Incluso después de avanzar sigue fuera de alcance. Usa «Solo mover» para acercarte otra vez."
          :" Dibuja un paso hacia el rival y elige «Mover y atacar»."}
        </p>}
        {missingMoveTrace&&<p role="status" className="mb-2 text-xs text-cyan-200">Dibuja primero el desplazamiento en el plano izquierdo o selecciona «Solo mover».</p>}
        {preparedMovement&&!canCombineAttack&&<p role="status" className="mb-2 text-xs text-amber-300">
         {actor&&(temporal?remainingClockPa:remainingAp(actor))<2
          ?"Necesitas 2 PA para combinar movimiento y ataque; tienes "+
           (temporal?remainingClockPa:remainingAp(actor))+"."
          :actor
           ?temporal?"Espera al siguiente intervalo con PA disponibles.":"Ya agotaste los 100 ticks de este turno."
           :"No hay recursos disponibles para esta combinación."}
        </p>}
        {attackMode==="MAGIC_AREA"&&!areaCenter&&<p role="status" className="mb-2 text-xs text-violet-300">Marca el centro de la magia en el plano vertical para poder lanzarla.</p>}
       <p className="text-xs text-zinc-500">Ejecuta el ataque junto al plano vertical; aquí solo se configuran sus opciones avanzadas.</p>
       {attackMode==="MAGIC_AREA"&&preparedAreaSkill&&<button type="button"
         onClick={()=>{setPreparedAreaSkill(null);setAreaCenter(null);}}
         className="rounded-lg border border-zinc-600 px-3 py-2 text-xs text-zinc-300">Cancelar preparación</button>}
      </div>
     </div>
    </CombatDialog>}
   </section>
   {isPvp&&<p className="mt-4 text-xs text-zinc-400">PvP compartido: el dueño de cada personaje abre esta misma URL en su cuenta. Las acciones aparecen aproximadamente cada 3,5 segundos; no hay invitaciones automáticas todavía.</p>}

   <CombatDialog open={panel==="karma"} title="Mini boost de karma" onClose={closePanel}>
    {error&&<p role="alert" className="mb-3 text-sm text-rose-300">{error}</p>}
     <section className="rounded-xl border border-amber-400/30 bg-zinc-950 p-3">
      <h3 className="font-semibold text-amber-200">Mini boost de karma 🪷</h3>
      {temporal&&<p role="status" className="mt-2 rounded border border-cyan-500/50 p-2 text-xs text-cyan-200">
       La potenciación ocupa una acción de 1 PA. Sus estadísticas se aplican al terminar y el karma real se descuenta una sola vez en esa misma transacción.
      </p>}
      <p className="mt-1 text-xs text-zinc-400">2 karma por +1 en una estadística base. Toda la distribución cuesta una sola acción (1 PA); el karma gastado no se recupera y los bonos terminan con el combate.</p>
      <p className="mt-2 text-sm">Saldo: <b>{karmaAvailable} 🪷</b> · Gasto seleccionado: <b>{karmaCost} 🪷</b> · Coste de acción: <b>1 PA</b></p>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
       {(view?.boostStats??[]).map(stat=><label className="text-xs" key={stat.key}>
        {stat.label}
        <input aria-label={"Puntos de "+stat.label} type="number" min="0" step="1"
         value={karmaAllocation[stat.key]??0}
         onChange={e=>setKarmaAllocation(old=>({...old,[stat.key]:Number(e.target.value)}))}
         className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-900 p-2"/>
       </label>)}
      </div>
      <button type="button" disabled={!ready||karmaPoints<=0||karmaCost>karmaAvailable||
        Object.values(karmaAllocation).some(n=>!Number.isSafeInteger(n)||n<0)}
       onClick={boostKarma} className="mt-3 rounded-lg border border-amber-400 px-4 py-2 font-semibold text-amber-200 disabled:opacity-40">
       Activar boost ({karmaCost} 🪷, 1 PA)
      </button>
      <section className="mt-4 rounded-xl border border-zinc-700 p-3" aria-label="Efectos temporales activos">
      <h3 className="text-sm font-semibold text-cyan-200">Efectos temporales activos · {activeStatusViews.length}</h3>
      <p className="mt-1 text-xs text-zinc-400">
       Estos estados pertenecen al encuentro. Caducan automáticamente al inicio de la ronda indicada;
       no modifican tu ficha permanente.
      </p>
      {activeStatusViews.length===0?
       <p className="mt-2 text-xs text-zinc-400">No hay aumentos ni reducciones temporales activos.</p>:
       <ul className="mt-3 space-y-2">
        {activeStatusViews.map(status=>
         <li key={status.id} className={"rounded-lg border px-3 py-2 text-xs "+
          (status.tone==="DEBUFF"?"border-rose-700/50 bg-rose-950/15":"border-emerald-700/50 bg-emerald-950/15")}>
          <p className="font-semibold">{status.source} · {status.description}</p>
          <p className="mt-1 text-zinc-400">
           Caduca al comenzar la ronda {status.expiresAtRound}
           {" "}({status.remainingRounds} {status.remainingRounds===1?"ronda":"rondas"} restante{status.remainingRounds===1?"":"s"}).
          </p>
         </li>)}
       </ul>}
     </section>
     {Object.keys(state.karmaBoosts?.[side]??{}).length>0&&
       <p className="mt-2 text-xs text-amber-300">Bonos de este encuentro: {Object.entries(state.karmaBoosts?.[side]??{}).map(([stat,n])=>stat+" +"+n).join(", ")}</p>}
     </section>

   </CombatDialog>
   <CombatDialog open={constructionOptionsOpen&&panel==="construction"} title="Opciones de creación"
    onClose={()=>setConstructionOptionsOpen(false)}>
    <p className="text-xs text-zinc-400">
     Marca el punto de creación en el plano horizontal y la altura en el vertical. Las propiedades dependen del material y de las pasivas. Los objetos decorativos no bloquean ataques.
    </p>
    <p className="mt-2 text-xs text-cyan-200">
     {constructionFieldPoint?"Ubicación marcada":"Ubicación sin seleccionar"} · elevación de base {constructionHeightMeters.toFixed(1)} m
    </p>
    {canCreateMaterialBlocks&&<label className="mt-3 block text-sm">Forma del material
     <select value={constructionForm} onChange={e=>{
      const form=e.target.value as "FIELD"|"BLOCK";
      setConstructionForm(form);
      if(form==="BLOCK"){setConstructionHeightMeters(0);setConstructionCenter({x:0.5,y:1});}
     }}
      className="mt-1 block w-full rounded-lg border border-zinc-700 bg-zinc-900 p-2">
      <option value="FIELD">Campo de material</option><option value="BLOCK">Bloque defensivo</option>
     </select>
    </label>}
    {canCreateMaterialBlocks&&constructionForm==="BLOCK"&&<div className="mt-3 space-y-2 rounded-lg border border-cyan-500/35 p-3">
      <p className="text-xs text-cyan-200">Dimensiones físicas del bloque · obligatorias para bloquear caminos y trayectorias. No se calculan a partir del icono.</p>
      <label className="block text-sm">Radio horizontal (m, 0.1–3)
       <input type="number" min={0.1} max={3} step={0.1}
        value={constructionFootprintRadiusMeters}
        onChange={e=>setConstructionFootprintRadiusMeters(e.target.value)}
        placeholder="Elige un radio"
        className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-900 p-2"/>
      </label>
      <label className="block text-sm">Altura sólida (m, desde la base)
       <input type="number" min={0.1} max={10-constructionHeightMeters} step={0.1}
        value={constructionSolidHeightMeters}
        onChange={e=>setConstructionSolidHeightMeters(e.target.value)}
        placeholder="Elige la altura física"
        className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-900 p-2"/>
      </label>
      <p className="text-xs text-zinc-400">Base a {constructionHeightMeters.toFixed(1)} m de altura. Un bloque suspendido no obstruye el movimiento sobre el suelo.</p>
     </div>}
    <label className="mt-3 block text-sm">Nombre del objeto (opcional)
     <input value={constructionLabel} maxLength={60} onChange={e=>setConstructionLabel(e.target.value)}
      className="mt-1 block w-full rounded-lg border border-zinc-700 bg-zinc-900 p-2"
      placeholder="Nombre opcional"/>
    </label>
    {(state.constructions??[]).length>0&&<div className="mt-3 space-y-1 text-xs text-zinc-300">
     {state.constructions?.map(c=><p key={c.id}>{c.label} · {c.form==="MIRROR"?"Espejo":c.form==="BLOCK"?"Bloque":"Campo"} · resistencia {c.durability??"—"}{c.form==="BLOCK"&&c.footprintRadiusMeters!==undefined
      ?" · radio "+c.footprintRadiusMeters+" m · altura sólida "+c.solidHeightMeters+" m":""}</p>)}
    </div>}
    <button type="button" onClick={()=>{setConstructionOptionsOpen(false);openPanel("skills",null);}}
     className="mt-3 rounded-lg border border-cyan-500 px-3 py-2 text-sm text-cyan-200">
     <Sparkles size={16} className="mr-1 inline-block"/>Ver habilidades de creación
    </button>
   </CombatDialog>
   <CombatDialog open={panel==="skills"} title="Habilidades de combate" onClose={closePanel}>
    {error&&<p role="alert" className="mb-3 rounded-lg border border-rose-700/50 p-2 text-sm text-rose-200">{error}</p>}
    {!ready&&state.status==="ACTIVE"&&<p role="status" className="mb-3 rounded-lg border border-amber-500/40 p-2 text-sm text-amber-300">
      {advancingNpc?"El adversario está tomando su iniciativa.":defending?"Tienes una reacción pendiente; resuélvela antes de lanzar una habilidad.":pending?.against===opposingSide?"Tu ataque está pendiente de la reacción del adversario. No es un ataque entrante; espera a que se resuelva.":"La habilidad estará disponible cuando te corresponda actuar."}
    </p>}
   <CombatSkillLoadout encounterId={id} side={side} authorized={hasAccess}
    onPrepareArea={prepareAreaSkill} preparedAreaSkillId={preparedAreaSkill?.id??null}
    canUseSkill={ready}
    canUseAttackSkill={ready&&!missingMoveTrace&&(!preparedMovement||canCombineAttack)}
    busy={busy} round={state.round}
    mana={state.mana?.[side]?.current??null}
    cooldowns={state.skillCooldowns?.[side]??{}}
    chargeState={state}
    onCast={(skill,charges)=>castSkill(skill,undefined,undefined,charges)} aimMode={attackMode==="MAGIC_AREA"?"MAGIC_AREA":"PHYSICAL"} magicAimReady={areaCenter!==null} constructionAimReady={canCreateObjects&&constructionCenter!==null} onConstructionMaterialsChange={onConstructionMaterialsChange} onConstructionSkillsChange={onConstructionSkillsChange} categoryFilter={skillCategory} distanceMeters={attackDistance} constructionDistanceMeters={targetDistance} temporal={temporal}
    temporalSupportedSkillIds={view?.supportedSkillIds}
    secondaryTargetSelected={!!selectedAttackTargetId}
    temporalTargetableSkillIds={view?.targetableSkillIds}/>

   </CombatDialog>
   {temporal&&<CombatDialog open={temporalDefenseOpen} title="Preparar defensa temporal" onClose={()=>setTemporalDefenseOpen(false)}>
    <p className="text-sm text-zinc-300">Elige una postura ahora. Su duración dependerá de tu velocidad; el reloj decidirá qué golpes llegan mientras está activa. La defensa usa las reglas originales de V1.</p>
    <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label="Defensas anticipadas">
     {options.filter(option=>option.value!=="CONSTRUCTION"||defenderBlocks.length>0).map(option=>{
      const DefenseIcon=defenseIcons[option.value];
      const inactive=option.value==="BLOCK"&&!activeBlockSlot&&Boolean(actor?.equippedWeapon||actor?.offhandWeapon||offhandShield)||
       option.value==="CONSTRUCTION"&&!chosenDefenseConstruction||
       option.value==="COUNTER"&&!counterPlan||
       option.value==="MAGIC_FIELD"&&(state.mana?.[side]?.current??0)<1;
      return <button type="button" key={option.value} aria-label={option.label}
       aria-pressed={defense===option.value} disabled={inactive}
       onClick={()=>setDefense(option.value)}
       className={"flex min-h-14 flex-col items-center justify-center gap-1 rounded-lg border px-2 py-2 text-xs disabled:opacity-35 "+
        (defense===option.value?"border-amber-300 bg-amber-950/40 text-amber-200":"border-zinc-700 text-zinc-300")}>
       <DefenseIcon size={19}/>{option.label}
      </button>;
     })}
    </div>
    <p className="mt-2 text-xs text-zinc-400">{options.find(option=>option.value===defense)?.description}</p>
    {defense==="BLOCK"&&activeBlockSlot&&<label className="mt-3 block text-sm">Arma o escudo para la guardia
     <select value={activeBlockSlot} onChange={e=>setBlockWeaponSlot(e.target.value as "MAIN_HAND"|"OFF_HAND")}
      className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-900 p-2">
      {combatWeaponOperational(actor?.equippedWeapon)&&<option value="MAIN_HAND">Mano principal · {actor?.equippedWeapon?.name}</option>}
      {(combatWeaponOperational(actor?.offhandWeapon)||(offhandShield?.durability??0)>0)&&
       <option value="OFF_HAND">Mano secundaria · {actor?.offhandWeapon?.name??offhandShield?.name}</option>}
     </select>
    </label>}
    {defense==="CONSTRUCTION"&&defenderBlocks.length>0&&
      <label className="mt-3 block text-sm">Bloque propio para interceptar ataques
       <select value={chosenDefenseConstruction}
        onChange={e=>setDefenseConstruction(e.target.value)}
        className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-900 p-2">
        {defenderBlocks.map(block=><option key={block.id} value={block.id}>
         {block.label} · durabilidad {block.durability??0}
        </option>)}
       </select>
       <span className="mt-1 block text-xs text-zinc-400">La cobertura solo intercepta los impactos que realmente alcancen su ubicación. Si se destruye, deja de proteger.</span>
      </label>}
    {defense!=="NONE"&&defense!=="COUNTER"&&drawnMovement&&<label className="mt-3 flex items-center gap-2 text-sm">
      <input type="checkbox" checked={temporalDrawnDefense} onChange={e=>setTemporalDrawnDefense(e.target.checked)}/>
      Combinar la defensa con el trazo del plano horizontal (2 PA).
    </label>}
    {["DODGE","DEFLECT"].includes(defense)&&<div className="mt-3 space-y-2">
      <p className="text-sm text-zinc-300">Marca una predicción del punto de impacto en el plano. Cada golpe conserva sus comprobaciones de contacto y defensa de V1.</p>
      <svg viewBox="0 0 100 100" role="button" tabIndex={0}
       aria-label="Elegir predicción de impacto para esquivar"
       onPointerDown={e=>setPredictedCenter(toPoint(e))}
       onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setPredictedCenter({x:.5,y:.5});}}}
       className="aspect-[2/1] w-full max-w-sm touch-none cursor-crosshair rounded-lg border border-cyan-500/40 bg-zinc-950">
       {Array.from({length:5},(_,i)=><g key={i} pointerEvents="none">
        <line x1={i*25} y1="0" x2={i*25} y2="100" stroke="#334155" strokeWidth=".6"/>
        <line x1="0" y1={i*25} x2="100" y2={i*25} stroke="#334155" strokeWidth=".6"/>
       </g>)}
       {predictedCenter&&<circle cx={predictedCenter.x*100} cy={predictedCenter.y*100} r="3"
         fill="#38bdf8" stroke="#e0f2fe" strokeWidth="1" pointerEvents="none"/>}
      </svg>
      {defense==="DODGE"&&!(temporalDrawnDefense&&drawnMovement)&&<><label className="flex items-center gap-2 text-sm">
       <input type="checkbox" checked={temporalDodgeMoves}
        onChange={e=>setTemporalDodgeMoves(e.target.checked)}/>
       Desplazarse durante la esquiva (2 PA). Sin desplazamiento: 1 PA.
      </label>
      {temporalDodgeMoves&&<label className="block text-sm">Dirección del movimiento evasivo
       <select value={dodgeDirection==="WEAPON"&&!droppedForActor.length?"AWAY":dodgeDirection}
        onChange={e=>setDodgeDirection(e.target.value as "AWAY"|"TOWARD"|"WEAPON")}
        className="ml-2 rounded-lg border border-zinc-700 bg-zinc-900 p-2">
        <option value="AWAY">Alejarse</option><option value="TOWARD">Acercarse</option>
        {droppedForActor.length>0&&<option value="WEAPON">Recuperar arma</option>}
       </select>
      </label>}
      {temporalDodgeMoves&&dodgeDirection==="WEAPON"&&droppedForActor.length>1&&<select value={activeRecoverSlot} onChange={e=>setRecoverSlot(e.target.value as "MAIN_HAND"|"OFF_HAND")} className="rounded bg-zinc-900 p-2">
       {droppedForActor.map(w=><option key={w.slot??"MAIN_HAND"} value={w.slot??"MAIN_HAND"}>{w.weapon.name}</option>)}
      </select>}</>}
      <p className="text-xs text-zinc-400">{predictedCenter?"Predicción marcada.":"Toca el plano para establecer tu predicción."}</p>
    </div>}
    {defense==="DEFLECT"&&<label className="mt-3 block text-sm">Ángulo de desvío: {angle}°
     <input type="range" min="0" max="359" value={angle} onChange={e=>setAngle(Number(e.target.value))}
      className="mt-2 w-full"/>
    </label>}
    {defense==="COUNTER"&&<label className="mt-3 flex items-center gap-2 text-sm">
     <input type="checkbox" checked={counterMagic} onChange={e=>setCounterMagic(e.target.checked)}/>
     Priorizar magia en el contraataque
    </label>}
    <button type="button" disabled={!ready||busy||
     defense==="BLOCK"&&!activeBlockSlot&&Boolean(actor?.equippedWeapon||actor?.offhandWeapon||offhandShield)||
     defense==="DODGE"&&!predictedCenter||
     ((defense==="DODGE"&&temporalDodgeMoves)||(temporalDrawnDefense&&drawnMovement&&defense!=="COUNTER"&&defense!=="NONE"))&&remainingClockPa<2||
     defense==="COUNTER"&&!counterPlan||
     defense==="MAGIC_FIELD"&&(state.mana?.[side]?.current??0)<1||
     defense==="CONSTRUCTION"&&!chosenDefenseConstruction}
     onClick={()=>{
      const chosen:Extract<CombatCommand,{kind:"DEFEND"}>={
       kind:"DEFEND",defense,
       ...(temporalDrawnDefense&&drawnMovement&&defense!=="COUNTER"&&defense!=="NONE"?{planarMove:drawnMovement}:{}),
       ...(defense==="BLOCK"&&activeBlockSlot?{weaponSlot:activeBlockSlot}:{}),
       ...(defense==="DODGE"&&predictedCenter?{
        predictedCenter,
        ...(temporalDodgeMoves&&!(temporalDrawnDefense&&drawnMovement)?{
         dodgeDirection:dodgeDirection==="WEAPON"&&!droppedForActor.length?"AWAY":dodgeDirection,
         ...(dodgeDirection==="WEAPON"&&droppedForActor.length?{weaponSlot:activeRecoverSlot}:{})}: {})}:{}),
       ...(defense==="DEFLECT"?{defenseAngle:angle,...(predictedCenter?{predictedCenter}:{})}:{}),
       ...(defense==="COUNTER"?{counterMagic}:{}),
       ...(defense==="CONSTRUCTION"&&chosenDefenseConstruction
         ?{constructionId:chosenDefenseConstruction}:{})
      };
      setTemporalDefenseOpen(false);
      void submit(chosen);
     }}
     className="mt-4 w-full rounded-lg bg-amber-400 px-4 py-3 font-semibold text-zinc-950 disabled:opacity-35">
     {defense==="NONE"?"Esperar sin reaccionar":"Preparar "+(options.find(x=>x.value===defense)?.label.toLowerCase()??"defensa")+
      ((defense==="DODGE"&&temporalDodgeMoves)||(temporalDrawnDefense&&drawnMovement&&defense!=="COUNTER"&&defense!=="NONE")?" · 2 PA":" · 1 PA")}
    </button>
    {defense==="DODGE"&&temporalDodgeMoves&&remainingClockPa<2&&<p role="status" className="mt-2 text-xs text-amber-300">
     Esquivar con desplazamiento requiere 2 PA. Desmarca el desplazamiento para esquivar con 1 PA o espera.
    </p>}
   </CombatDialog>}
   <CombatDialog open={panel==="stats"} title="Estado y estadísticas" onClose={closePanel}>
    <p className="mb-3 text-xs text-zinc-400">Estadísticas y recursos del encuentro actual. Los modificadores temporales no se guardan en la ficha.</p>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
     {combatStatRows.map(([label,value])=>
      <div key={label} className="rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2">
       <p className="text-xs text-zinc-400">{label}</p><b>{value??"—"}</b>
      </div>)}
    </div>
    {Object.keys(state.karmaBoosts?.[side]??{}).length>0&&
     <p className="mt-3 text-sm text-amber-200">Boosts de combate: {Object.entries(state.karmaBoosts?.[side]??{}).map(([stat,value])=>stat+" +"+value).join(", ")}</p>}
    {actor?.characterId&&<Link href={"/characters/"+actor.characterId} className="mt-4 inline-block text-sm text-cyan-300">Ver ficha completa de estadísticas</Link>}
   </CombatDialog>
   <CombatDialog open={panel==="inventory"} title="Equipo e inventario" onClose={closePanel}>
    <CombatEquipmentStatus state={state} side={side}/>
    <details className="mt-5 rounded-xl border border-zinc-700 p-3">
     <summary className="cursor-pointer text-sm font-semibold text-zinc-200">
      Inventario completo de la ficha (referencia)
     </summary>
     <p className="mt-2 text-xs text-amber-200">
      La ficha puede mostrar cantidades o durabilidades distintas.
      Para este encuentro manda la instantánea de combate de arriba.
      La durabilidad ganada o perdida sí se guarda en el ejemplar real;
      los HP y el maná del encuentro no se descuentan de la ficha.
     </p>
     {characterDataError&&<p role="status" className="mt-2 text-sm text-amber-300">{characterDataError}</p>}
     <div className="mt-3 grid gap-2 sm:grid-cols-2">
      {(Array.isArray(characterData?.equipment)?characterData.equipment:[]).map((entry:any)=>
       <div key={entry.id} className="rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
         <b className="text-sm">{entry.item?.name??entry.name??"Objeto"}</b>
         <span className="text-xs text-zinc-400">×{entry.quantity??1}</span>
        </div>
        <p className="mt-1 text-xs text-zinc-500">
         {entry.item?.description??(entry.equipped?"Equipado":"Sin descripción")}
        </p>
       </div>)}
     </div>
     {!characterData&&!characterDataError&&
      <p className="mt-2 text-xs text-zinc-400">Consultando datos de la ficha…</p>}
     {characterData&&(!Array.isArray(characterData.equipment)||characterData.equipment.length===0)&&
      <p className="mt-2 text-xs text-zinc-400">La ficha no contiene objetos.</p>}
    </details>
    {actor?.characterId&&<Link href={"/characters/"+actor.characterId}
     className="mt-3 inline-block text-sm text-cyan-300">
     Abrir inventario completo en la ficha
    </Link>}
   </CombatDialog>
   {state.status==="FINISHED"&&<section className="mt-5 rounded-xl border border-amber-500/40 bg-zinc-950 p-4" aria-label="Crónica del encuentro">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
     <h2 className="text-lg font-bold text-amber-200">Crónica del encuentro</h2>
     <div className="flex flex-wrap gap-2">
      <button type="button" onClick={()=>void copyChronicle()}
       className="rounded-lg border border-amber-400 px-3 py-2 text-sm text-amber-100">
       Copiar narración
      </button>
      <button type="button" onClick={()=>void load()}
       className="rounded-lg border border-zinc-600 px-3 py-2 text-sm text-zinc-200">
       Actualizar resultado
      </button>
     </div>
    </div>
    <p className="mb-3 text-sm text-zinc-400">Relato del encuentro organizado por turnos, con sus acciones y consecuencias. El refresco automático ya está detenido.</p>
    {narrativeCopyStatus&&<p role="status" className="mb-3 text-sm text-amber-200">{narrativeCopyStatus}</p>}
    {state.narrativePartial&&<p className="mb-2 text-xs text-zinc-400">Encuentro anterior: este relato utiliza únicamente las acciones todavía conservadas en el registro.</p>}
    <article aria-label="Narración completa del encuentro"
     className="select-text whitespace-pre-wrap rounded-lg border border-zinc-700 bg-zinc-900/60 p-4 text-sm leading-7 text-zinc-100">
     {chronicle}
    </article>
   </section>}
   <section className="mt-5 rounded-xl border border-zinc-700 bg-zinc-950 p-4">
    <h2 className="mb-3 text-lg font-bold">Registro de combate</h2>
    {state.log.length===0?<p className="text-sm text-zinc-500">Aún no hay acciones.</p>:
     <ol className="max-h-96 space-y-2 overflow-auto text-sm">
      {state.log.slice().reverse().map((entry,index)=>
       <li key={state.log.length-index} className="border-b border-zinc-800 pb-2">
        <span className="text-zinc-500">Tick {entry.tick} · </span>{entry.summary}
        {entry.defense&&<span className="ml-2 text-cyan-300">[{entry.defense==="MAGIC_FIELD"?"Campo mágico":entry.defense}]</span>}
        {entry.critical&&<strong className="ml-2 text-amber-300">¡Crítico!</strong>}
        {entry.knockbackMeters!==undefined&&entry.knockbackMeters>0&&
         <small className="ml-2 text-zinc-400">Desplazamiento: {entry.knockbackMeters} m</small>}
        {entry.kind==="RESOLVE"&&entry.areaCenter&&
         <div className="mt-2 max-w-[200px]">
          <p className="text-xs text-zinc-400">{entry.mirrorShot?"Rayo del espejo revelado (cian) · impacto (morado)":entry.attackArea?.shape==="STRIP"?`Franja revelada · ${entry.attackArea.lengthMeters} × ${entry.attackArea.widthMeters} m · ${entry.areaAngleDegrees}° (morado)`
             :entry.attackArea?.shape==="CONE"?`Cono revelado · radio ${entry.attackArea.radiusMeters} m · apertura ${entry.attackArea.openingDegrees}° · dirección ${entry.areaAngleDegrees}°`
             :entry.attackArea?.shape==="SWEEP"?`Barrido en arco revelado · ${entry.attackArea.innerRadiusMeters}–${entry.attackArea.outerRadiusMeters} m · apertura ${entry.attackArea.openingDegrees}° · dirección ${entry.areaAngleDegrees}°`
             :entry.attackArea?`Ataque circular revelado · radio ${entry.attackArea.radiusMeters} m (morado)`:"Explosión revelada (morado)"}{entry.predictedCenter?" · predicción (azul)":""}</p>
          <svg viewBox="0 0 100 100" className="mt-1 w-full rounded border border-zinc-700 bg-zinc-900" aria-label={entry.mirrorShot?"Trayectoria del rayo e impacto revelados":"Resultado de predicción e impacto mágico"}>
           {entry.mirrorShot
            ?entry.mirrorOrigin&&<line x1={entry.mirrorOrigin.x*100} y1={entry.mirrorOrigin.y*100}
              x2={entry.areaCenter.x*100} y2={entry.areaCenter.y*100}
              stroke="#67e8f9" strokeWidth={1.5} strokeLinecap="round"/>
            :entry.attackArea?.shape==="STRIP"
              ?<rect x={(entry.areaCenter.x-entry.attackArea.lengthNormalized/2)*100}
               y={(entry.areaCenter.y-entry.attackArea.widthNormalized/2)*100}
               width={entry.attackArea.lengthNormalized*100} height={entry.attackArea.widthNormalized*100}
               transform={`rotate(${entry.areaAngleDegrees??0},${entry.areaCenter.x*100},${entry.areaCenter.y*100})`}
               fill="#c084fc" fillOpacity={0.4} stroke="#e9d5ff" strokeWidth={1}/>
              :entry.attackArea?.shape==="CONE"||entry.attackArea?.shape==="SWEEP"
                ?<path d={angularAreaSvgPath(entry.areaCenter,entry.attackArea,entry.areaAngleDegrees??0)}
                 fill="#c084fc" fillOpacity={0.4} stroke="#e9d5ff" strokeWidth={1}/>
              :<circle cx={entry.areaCenter.x*100} cy={entry.areaCenter.y*100} r={(entry.attackArea?.radiusNormalized??BASIC_MAGIC_AREA_RADIUS)*100}
               fill="#c084fc" fillOpacity={0.4} stroke="#e9d5ff" strokeWidth={1}/>}
           {entry.mirrorShot&&entry.mirrorOrigin&&<rect x={entry.mirrorOrigin.x*100-1.8}
             y={entry.mirrorOrigin.y*100-3.5} width={3.6} height={7} rx={0.7}
             fill="#164e63" stroke="#67e8f9" strokeWidth={0.8}/>}
           <circle cx={entry.areaCenter.x*100} cy={entry.areaCenter.y*100} r={2} fill="#f5d0fe"/>
           {entry.predictedCenter&&<circle cx={entry.predictedCenter.x*100} cy={entry.predictedCenter.y*100} r={2.8} fill="#38bdf8"/>}
          </svg>
         </div>}
       </li>)}
     </ol>}
   </section>
  </>}
 </main>;
}
