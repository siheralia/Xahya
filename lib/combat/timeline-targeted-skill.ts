/**
 * One approved V1 OFFENSE skill aimed at an enemy summon or physical mirror.
 * The skill is NEVER recomputed from a client graph. The existing V1 executor
 * evaluates contact, damage, reflection, weapon wear, mana and cooldown in a
 * disposable SHARED-clock snapshot; only authorized deltas enter the batch.
 */
import {
 applyResolvedCombatSkill,defaultAttackSource,weaponForSource,
 type CombatCommand,type CombatState,type Side,
} from "./turn-engine.ts";
import {fieldPosition} from "./field-plane.ts";
import {isolatePhysicalShadow} from "./timeline-basic-strike.ts";
import {projectV1TargetedWorldDelta} from "./timeline-targeted-basic.ts";
import {reservedTimelineTurnTicks} from "./timeline-tempo.ts";
import {timelineRoundOf,type ContinuousCombatTimeline,type TimelineEvent}
 from "./action-timeline.ts";
import type {CombatSkillPlan} from "./skill-casting.ts";
import type {AuthorizedTimelineEffect} from "./timeline-batch-resolver.ts";

type Skill=Extract<CombatCommand,{kind:"CAST_SKILL"}>;
type Dice={hit:number;critical:number;defense:number};
const opposite=(side:Side):Side=>side==="PLAYER"?"NPC":"PLAYER";
const allowed=new Set(["kind","skillId","requestId","trajectory","areaCenter",
 "areaAngleDegrees","attackSource","planarMove","movementOrder",
 "targetSummonId","targetConstructionId"]);
const diceValid=(r:Dice)=>r!=null&&
 [r.hit,r.critical,r.defense].every(x=>Number.isFinite(x)&&x>=0&&x<=1);

/** A selected target may cease to exist before a paid strike completes.
 * Both the cost and cooldown still apply; V1's original cooldown policy is
 * used to avoid a free retry or a failed locked encounter transaction. */
function missedSkill(
 combat:CombatState,event:TimelineEvent,plan:CombatSkillPlan,
 message:string,
):AuthorizedTimelineEffect{
 const owner=event.owner,round=timelineRoundOf(event.endsAtTick);
 const until=plan.oncePerCombat?-1:
   plan.cooldownRounds>0?round+plan.cooldownRounds+1:0;
 return {eventId:event.id,
   ...(plan.cost?{manaSpent:{[owner]:plan.cost}}:{}),
   skillCooldowns:[{owner,skillId:plan.id,nextAvailableRound:until}],
   logs:[{kind:"SKILL",tick:event.endsAtTick,by:owner,skillId:plan.id,
     skillName:plan.name,manaCost:plan.cost,
     summary:combat.actors[owner].name+" terminó "+plan.name+
      ", pero "+message+"; consumió su coste y enfriamiento."}]};
}

export function simulateV1TimelineTargetedSkill(
 combat:CombatState,clock:ContinuousCombatTimeline,event:TimelineEvent,
 command:Skill,plan:CombatSkillPlan,rolls:Dice,
):AuthorizedTimelineEffect{
 if(combat.status!=="ACTIVE"||combat.pending||clock.version!==2||
   clock.nowTick!==event.endsAtTick||event.status!=="RESOLVED"||
   event.kind!=="SKILL"||command.kind!=="CAST_SKILL"||
   plan.category!=="OFFENSE"||plan.id!==command.skillId||
   !plan.attackType||plan.approvedHybridContact||plan.approvedHostileStatus||
   plan.attackArea?.shape==="SELF_FIELD"||
   plan.construction||plan.summons?.length||plan.fusion||plan.chargeBuff||
   !/^[A-Za-z0-9:_-]{12,100}$/.test(command.requestId)||
   Object.keys(command).some(key=>!allowed.has(key))||
   Boolean(command.targetSummonId)===Boolean(command.targetConstructionId)||
   (command.movementOrder!==undefined)!==(command.planarMove!==undefined)||
   event.projectileFlightTicks!==undefined||
   event.paidAp!==(command.planarMove?2:1)||
   !diceValid(rolls))
   throw new Error("La técnica dirigida no tiene un resolutor V1 temporal aprobado.");
 const owner=event.owner,enemy=opposite(owner),actor=combat.actors[owner];
 const source=command.attackSource??
   (plan.attackArea?.shape==="SELF_FIELD"?"KICK":defaultAttackSource(actor));
 const selected=weaponForSource(actor,source);
 const weaponStrike=plan.usesMagic!==true&&selected!==undefined&&
   (command.attackSource==="MAIN_HAND"||command.attackSource==="OFF_HAND");
 const strikeTicks=reservedTimelineTurnTicks(actor,event,
   weaponStrike?plan.attackType:undefined);
 const expected=command.planarMove
   ?Math.max(reservedTimelineTurnTicks(actor,event),strikeTicks):strikeTicks;
 if(event.durationTicks!==expected)
   throw new Error("La duración de la técnica dirigida no coincide con V1.");
 const mana=combat.mana?.[owner]?.current;
 const round=timelineRoundOf(event.endsAtTick);
 const availability=combat.skillCooldowns?.[owner]?.[String(plan.id)]??0;
 if(mana===undefined||!Number.isFinite(mana)||mana<plan.cost||
   availability===-1||availability>round)
   throw new Error("Falta maná o la habilidad aún está en enfriamiento.");
 const summon=command.targetSummonId?combat.summons?.find(s=>
   s.id===command.targetSummonId&&s.owner===enemy&&s.integrity>0):undefined;
 const mirror=command.targetConstructionId?combat.constructions?.find(c=>
   c.id===command.targetConstructionId&&c.owner===enemy&&
   c.form==="MIRROR"&&c.mirror&&(c.durability??0)>0):undefined;
 const position=summon?.fieldPosition??
   (mirror?mirror.fieldPosition??fieldPosition(combat.actors[enemy]):undefined);
 if(!position)return missedSkill(combat,event,plan,"su objetivo ya no existía");
 const from=fieldPosition(actor);
 const attackPosition=command.planarMove&&command.movementOrder==="BEFORE"
   ?{x:from.x+command.planarMove.x,y:from.y+command.planarMove.y}:from;
 if(Math.hypot(position.x-attackPosition.x,position.y-attackPosition.y)>plan.rangeMeters+1e-8)
   return missedSkill(combat,event,plan,"su objetivo había salido del alcance");
 // The one skill PLAN and approved aim are executed by the original V1
 // function; never pretend the old basic-attack magic fee is the skill fee.
 const shadow=isolatePhysicalShadow(combat,owner,event.endsAtTick);
 const resolved=applyResolvedCombatSkill(shadow,owner,plan,{
   requestId:command.requestId,trajectory:command.trajectory,
   areaCenter:command.areaCenter,areaAngleDegrees:command.areaAngleDegrees,
   attackSource:command.attackSource,
   planarMove:command.planarMove,movementOrder:command.movementOrder,
   targetSummonId:command.targetSummonId,
   targetConstructionId:command.targetConstructionId,
 },rolls);
 if(resolved.pending||!resolved.processedSkillRequests?.includes(command.requestId))
   throw new Error("La habilidad dirigida no pudo completar su efecto V1.");
 const until=resolved.skillCooldowns?.[owner]?.[String(plan.id)];
 if(!Number.isSafeInteger(until))
   throw new Error("La habilidad no produjo el enfriamiento original V1.");
 const delta=projectV1TargetedWorldDelta(combat,event,resolved,{
   attackSource:command.attackSource,usesMagic:plan.usesMagic,
   targetSummonId:command.targetSummonId,
   targetConstructionId:command.targetConstructionId,
 },plan.cost);
 return {...delta,skillCooldowns:[{owner,skillId:plan.id,
   nextAvailableRound:until!}]};
}
