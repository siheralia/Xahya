/**
 * Deterministic action scheduler for combat's continuous (v2) tick timeline.
 *
 * This module is intentionally pure and server-agnostic: the live v1 attack
 * resolver must not be replaced until commands, damages and reactions have
 * all been migrated atomically. Timed events are _reservations_, not strikes
 * that deal damage when submitted. The caller executes the returned batch
 * together and applies HP/wear only after every concurrent event is known.
 */
export const TIMELINE_TICKS_PER_ROUND = 100;
export type TimelineSide = "PLAYER" | "NPC";
export type TimelineActionKind = "ATTACK" | "MOVE" | "BLOCK" | "REACT" | "SKILL" | "SUMMON" | "ITEM" | "KARMA" | "WAIT" | "AUTO_SUMMON" | "AUTO_MIRROR" | "AUTO_PROJECTILE";
export type TimelineEventStatus = "QUEUED" | "RESOLVED" | "INTERRUPTED";

export interface TimelineEvent {
  id: string;
  owner: TimelineSide;
  kind: TimelineActionKind;
  /** Absolute ticks. Never clip an action to an arbitrary round boundary. */
  startsAtTick: number;
  endsAtTick: number;
  durationTicks: number;
  /** Server-frozen speed; later status changes do not move this deadline. */
  reservedSpeedValue?: number;
  paidAp: number;
  /** The exact item copy being held, not an item catalog definition. */
  blockToolCopyId?: number;
  blockToolSlot?: "MAIN_HAND" | "OFF_HAND";
  /** Frozen V1 dodge delta. The world interpolates it at every hit tick. */
  evasionVector?:{x:number;y:number};
  /** Server-reserved travel ticks, added after attack wind-up for ranged shots. */
  projectileFlightTicks?: number;
  /** Frozen server-measured world geometry, not public UI inputs. */
  projectileOrigin?:{x:number;y:number};
  projectileTarget?:{x:number;y:number};
  projectileAimContact?:boolean;
  status: TimelineEventStatus;
  /** Stable insertion sequence for resolving simultaneous events. */
  sequence: number;
}

export interface TimelineActor {
  availableAtTick: number;
  apLimitPerRound: number;
  /** Locked the first time this actor declares in a given round. */
  apLimitsByRound?: Record<string, number>;
  spentApByRound: Record<string, number>;
}

export interface ContinuousCombatTimeline {
  version: 2;
  nowTick: number;
  nextSequence: number;
  actors: Record<TimelineSide, TimelineActor>;
  events: TimelineEvent[];
  /** Durable request ledger; pruning old event bodies must never enable replay. */
  seenActionIds: string[];
}

export type TimelineIntent = {
  id: string;
  kind: TimelineActionKind;
  durationTicks: number;
  reservedSpeedValue?: number;
  paCost: number;
  blockToolCopyId?: number;
  blockToolSlot?: "MAIN_HAND" | "OFF_HAND";
  evasionVector?:{x:number;y:number};
  projectileFlightTicks?: number;
  projectileOrigin?:{x:number;y:number};
  projectileTarget?:{x:number;y:number};
  projectileAimContact?:boolean;
};

const SIDES: readonly TimelineSide[] = ["PLAYER", "NPC"];
const validTick=(n:number)=>Number.isSafeInteger(n)&&n>=0;
const validDuration=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<=1_000_000;
const validPa=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=100;
// Constitution can legitimately grant more than 100 AP. This is a per-round
// limit, not the cost of one individual action.
const validApBudget=(n:number)=>Number.isSafeInteger(n)&&n>=1&&n<=1_000_000;
const validId=(id:string)=>/^[a-zA-Z0-9_:-]{1,100}$/.test(id);

export function timelineRoundOf(tick:number):number {
  if(!validTick(tick))throw new Error("Tick de combate inválido.");
  return Math.floor(tick/TIMELINE_TICKS_PER_ROUND)+1;
}

export function newContinuousCombatTimeline(playerAp:number,npcAp:number):ContinuousCombatTimeline {
  if(!validApBudget(playerAp)||!validApBudget(npcAp))
    throw new Error("Puntos de acción inválidos para el planificador.");
  return {
    version:2,nowTick:0,nextSequence:0,
    actors:{
      PLAYER:{availableAtTick:0,apLimitPerRound:playerAp,
        apLimitsByRound:{"1":playerAp},spentApByRound:{}},
      NPC:{availableAtTick:0,apLimitPerRound:npcAp,
        apLimitsByRound:{"1":npcAp},spentApByRound:{}},
    },
    events:[],seenActionIds:[],
  };
}

function checkTimeline(state:ContinuousCombatTimeline):void {
  if(state?.version!==2||!validTick(state.nowTick)||!Number.isSafeInteger(state.nextSequence))
    throw new Error("Estado del reloj de combate inválido.");
}

export function queueTimelineAction(
  original:ContinuousCombatTimeline,owner:TimelineSide,intent:TimelineIntent,
):ContinuousCombatTimeline {
  checkTimeline(original);
  if(!SIDES.includes(owner))throw new Error("Combatiente temporal inválido.");
  if(!intent||!validId(intent.id)||!validDuration(intent.durationTicks)||
    !validPa(intent.paCost)||!["ATTACK","MOVE","BLOCK","REACT","SKILL","SUMMON","ITEM","KARMA","WAIT"].includes(intent.kind))
    throw new Error("Acción temporal inválida.");
  if(intent.reservedSpeedValue!==undefined&&
    (!Number.isFinite(intent.reservedSpeedValue)||
      intent.reservedSpeedValue<1||intent.reservedSpeedValue>1_000_000))
    throw new Error("Velocidad de reserva temporal inválida.");
  if(intent.kind!=="WAIT"&&intent.paCost===0)
    throw new Error("Las acciones activas requieren PA; solo ESPERAR puede ser gratuito.");
  if(intent.kind==="BLOCK"&&intent.blockToolCopyId!==undefined&&
    (!Number.isSafeInteger(intent.blockToolCopyId)||intent.blockToolCopyId<=0))
    throw new Error("El bloqueo requiere una copia equipada válida.");
  if(intent.blockToolSlot!==undefined&&
    (intent.kind!=="BLOCK"||!["MAIN_HAND","OFF_HAND"].includes(intent.blockToolSlot)))
    throw new Error("Solo BLOQUEAR puede reservar una mano equipada.");
  if(intent.kind!=="BLOCK"&&intent.blockToolCopyId!==undefined)
    throw new Error("Solo BLOQUEAR puede reservar una copia de equipo.");
  if(intent.evasionVector!==undefined&&
    (!["REACT","BLOCK"].includes(intent.kind)||
     !Number.isFinite(intent.evasionVector.x)||
     !Number.isFinite(intent.evasionVector.y)||
     Math.hypot(intent.evasionVector.x,intent.evasionVector.y)>1.000001))
    throw new Error("La trayectoria evasiva no procede de una reacción válida.");
  const worldPoint=(p:{x:number;y:number}|undefined)=>!!p&&
    Number.isFinite(p.x)&&Number.isFinite(p.y)&&
    Math.abs(p.x)<=1_000_000&&Math.abs(p.y)<=1_000_000;
  if(intent.projectileFlightTicks!==undefined
    ?intent.kind!=="ATTACK"||!validDuration(intent.projectileFlightTicks)||
      !worldPoint(intent.projectileOrigin)||!worldPoint(intent.projectileTarget)||
      intent.projectileAimContact!==undefined&&typeof intent.projectileAimContact!=="boolean"
    :intent.projectileOrigin!==undefined||intent.projectileTarget!==undefined||
      intent.projectileAimContact!==undefined)
    throw new Error("El vuelo requiere un origen y objetivo oficiales.");
  if(original.seenActionIds.includes(intent.id)||original.events.some(x=>x.id===intent.id))
    throw new Error("Identificador de acción temporal duplicado.");
  // Waiting for a fighter to select a new intent is deliberate: the other
  // fighter's long action must never jump to its end without this chance.
  if(original.events.some(x=>x.owner===owner&&x.status==="QUEUED"))
    throw new Error("El combatiente ya tiene una acción temporal pendiente.");
  const actor=original.actors[owner];
  const start=Math.max(original.nowTick,actor.availableAtTick);
  const finish=start+intent.durationTicks;
  if(!validTick(finish))throw new Error("El horizonte temporal es demasiado largo.");
  const round=String(timelineRoundOf(start));
  const budget=actor.apLimitsByRound?.[round]??actor.apLimitPerRound;
  if((actor.spentApByRound[round]??0)+intent.paCost>budget)
    throw new Error("No quedan PA para iniciar esa acción en esta ronda.");
  if(original.seenActionIds.length>=20_000)throw new Error("Límite de acciones del encuentro superado.");
  const next=structuredClone(original),updated=next.actors[owner];
  next.seenActionIds.push(intent.id);
  updated.apLimitsByRound??={};
  updated.apLimitsByRound[round]??=budget;
  updated.spentApByRound[round]=(updated.spentApByRound[round]??0)+intent.paCost;
  updated.availableAtTick=finish;
  next.events.push({id:intent.id,owner,kind:intent.kind,startsAtTick:start,
    endsAtTick:finish,durationTicks:intent.durationTicks,paidAp:intent.paCost,
    ...(intent.reservedSpeedValue!==undefined
      ?{reservedSpeedValue:intent.reservedSpeedValue}:{}),
    ...(intent.kind==="BLOCK"&&intent.blockToolCopyId!==undefined
      ?{blockToolCopyId:intent.blockToolCopyId}:{}),
    ...(intent.kind==="BLOCK"&&intent.blockToolSlot!==undefined
      ?{blockToolSlot:intent.blockToolSlot}:{}),
    ...(intent.evasionVector!==undefined?{evasionVector:{...intent.evasionVector}}:{}),
    ...(intent.projectileFlightTicks!==undefined
      ?{projectileFlightTicks:intent.projectileFlightTicks,
        projectileOrigin:{...intent.projectileOrigin!},
        projectileTarget:{...intent.projectileTarget!},
        ...(intent.projectileAimContact!==undefined?{projectileAimContact:intent.projectileAimContact}:{})}: {}),
    status:"QUEUED",sequence:next.nextSequence++});
  return next;
}

/** Lock the new round's PA budget from server CON. Already-used rounds
 * (including legacy snapshots) keep their original budget unchanged.
 */
export function reserveTimelineRoundBudget(
 original:ContinuousCombatTimeline,owner:TimelineSide,
 startTick:number,proposedLimit:number,
):ContinuousCombatTimeline{
 checkTimeline(original);
 if(!SIDES.includes(owner)||!validTick(startTick)||!validApBudget(proposedLimit))
   throw new Error("Presupuesto temporal de PA inválido.");
 const key=String(timelineRoundOf(startTick));
 if(original.actors[owner].apLimitsByRound?.[key]!==undefined)return original;
 const next=structuredClone(original),actor=next.actors[owner];
 actor.apLimitsByRound??={};
 const wasSpent=Object.hasOwn(actor.spentApByRound,key);
 const budget=wasSpent||key==="1"?actor.apLimitPerRound:proposedLimit;
 actor.apLimitsByRound[key]=budget;
 actor.apLimitPerRound=budget;
 return next;
}

export function pendingTimelineSides(state:ContinuousCombatTimeline):TimelineSide[] {
  checkTimeline(state);
  return SIDES.filter(side=>!state.events.some(event=>
    event.owner===side&&event.status==="QUEUED"));
}

export function activeTimelineBlockAt(
 state:ContinuousCombatTimeline,owner:TimelineSide,impactTick:number,
):TimelineEvent|null {
 checkTimeline(state);
 if(!SIDES.includes(owner)||!validTick(impactTick))
   throw new Error("Consulta de guardia temporal inválida.");
 // Occupation is [start,end); guard coverage includes a strike completing
 // exactly at end (simultaneous shield raise/impact). It is not spent per hit.
 return state.events.find(event=>event.owner===owner&&event.kind==="BLOCK"&&
   event.status!=="INTERRUPTED"&&event.startsAtTick<=impactTick&&
   impactTick<=event.endsAtTick)??null;
}

/** Reaction coverage is an absolute interval. A previously-declared
 * dodge / deflect / magic field may protect multiple strikes that finish
 * within this window. Its PA was charged once at declaration.
 */
export function activeTimelineReactionAt(
 state:ContinuousCombatTimeline,owner:TimelineSide,impactTick:number,
):TimelineEvent|null{
 checkTimeline(state);
 if(!SIDES.includes(owner)||!validTick(impactTick))
   throw new Error("Consulta de reacción temporal inválida.");
 return state.events.find(event=>event.owner===owner&&event.kind==="REACT"&&
   event.status!=="INTERRUPTED"&&event.startsAtTick<=impactTick&&
   impactTick<=event.endsAtTick)??null;
}

export type TimelineBatch={
  state:ContinuousCombatTimeline;
  atTick:number;
  events:TimelineEvent[];
  simultaneous:boolean;
  /** Absolute 100-tick boundaries encountered during this advance.
   * Each boundary is emitted exactly once, even if a long action spans
   * multiple rounds. The resolver decides damage/upkeep ordering at ties.
   */
  crossedRoundBoundaries:number[];
};

/** Move the clock to exactly the next completed action, never to a response
 * timestamp or the end of a 100-tick round. Combatants must have declared
 * their next intention (including WAIT) to advance past another active
 * participant's possible response. Same-tick events are returned as ONE batch:
 * the game resolver should calculate their damage simultaneously.
 */
export function completeNextTimelineBatch(
 original:ContinuousCombatTimeline,requiredActors:readonly TimelineSide[]=SIDES,
):TimelineBatch {
 checkTimeline(original);
 const waiting=requiredActors.filter(side=>!SIDES.includes(side)||pendingTimelineSides(original).includes(side));
 if(waiting.length)throw new Error("Faltan acciones temporales de: "+waiting.join(", "));
 const queued=original.events.filter(e=>e.status==="QUEUED");
 if(!queued.length)throw new Error("No quedan acontecimientos temporales pendientes.");
 const tick=Math.min(...queued.map(event=>event.endsAtTick));
 if(tick<original.nowTick)throw new Error("La cola de eventos retrocedería en el tiempo.");
 const crossedRoundBoundaries:number[]=[];
 for(let crossing=(Math.floor(original.nowTick/TIMELINE_TICKS_PER_ROUND)+1)*TIMELINE_TICKS_PER_ROUND;
   crossing<=tick;crossing+=TIMELINE_TICKS_PER_ROUND)crossedRoundBoundaries.push(crossing);
 const next=structuredClone(original);
 next.nowTick=tick;
 const batch=next.events.filter(e=>e.status==="QUEUED"&&e.endsAtTick===tick)
   .sort((a,b)=>a.sequence-b.sequence);
 for(const event of batch)event.status="RESOLVED";
 // Retain a bounded chronological audit trace without losing queued events.
 const resolved=next.events.filter(e=>e.status!=="QUEUED");
 if(resolved.length>256){
   const keepIds=new Set(resolved.slice(-256).map(e=>e.id));
   next.events=next.events.filter(e=>e.status==="QUEUED"||keepIds.has(e.id));
 }
 return {state:next,atTick:tick,events:batch,simultaneous:batch.length>1,crossedRoundBoundaries};
}

/** An interrupted guard stops at the current tick, not at the original
 * deadline. Paid AP remain spent: interruptions cannot mint free turns.
 */
export function interruptTimelineAction(
 original:ContinuousCombatTimeline,owner:TimelineSide,
):ContinuousCombatTimeline {
 checkTimeline(original);
 if(!SIDES.includes(owner))throw new Error("Combatiente temporal inválido.");
 const pending=original.events.find(e=>e.owner===owner&&e.status==="QUEUED");
 if(!pending)throw new Error("No hay una acción que interrumpir.");
 const next=structuredClone(original);
 const event=next.events.find(e=>e.sequence===pending.sequence)!;
 event.status="INTERRUPTED";
 event.endsAtTick=Math.max(event.startsAtTick,next.nowTick);
 next.actors[owner].availableAtTick=next.nowTick;
 return next;
}
