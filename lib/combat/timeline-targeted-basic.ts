/**
 * Direct attacks against real V1 summon / mirror targets on the shared clock.
 * Only basic melee and basic magic without projectile flight are supported.
 * Formula, geometry, reflection and wear are run by the SAME V1 executor.
 */
import {
 applyCombatCommand,defaultAttackSource,effectiveWeaponReachMeters,weaponForSource,
 type CombatCommand,type CombatState,type Side,
} from "./turn-engine.ts";
import {fieldPosition} from "./field-plane.ts";
import {isolatePhysicalShadow,weaponCopies} from "./timeline-basic-strike.ts";
import {diffConstructionWorld} from "./timeline-construction-world.ts";
import {assertEquipmentOnlyShadowStats} from "./timeline-equipment-replay.ts";
import {reservedTimelineTurnTicks} from "./timeline-tempo.ts";
import type {ContinuousCombatTimeline,TimelineEvent} from "./action-timeline.ts";
import type {AuthorizedTimelineEffect} from "./timeline-batch-resolver.ts";

type Attack=Extract<CombatCommand,{kind:"ATTACK"}>;
type Dice={hit:number;critical:number;defense:number};
const opposite=(side:Side):Side=>side==="PLAYER"?"NPC":"PLAYER";

/** The exact V1 world delta after a single direct impact to a summoned creature
 * or mirror. Shared by basic attacks and server-approved offensive skills.
 * All mutations remain in a disposable V1 shadow until atomic commit. */
export function projectV1TargetedWorldDelta(
 combat:CombatState,event:TimelineEvent,resolved:CombatState,
 attack:Pick<Attack,"attackSource"|"usesMagic"|"targetSummonId"|"targetConstructionId">,
 manaCost:number,
):AuthorizedTimelineEffect{
 const owner=event.owner,enemy=opposite(owner),actor=combat.actors[owner];
 const summon=attack.targetSummonId?combat.summons?.find(s=>
   s.id===attack.targetSummonId&&s.owner===enemy):undefined;
 const source=attack.attackSource??defaultAttackSource(actor);
 if(JSON.stringify(combat.summonStatuses??[])!==JSON.stringify(resolved.summonStatuses??[])||
   JSON.stringify(combat.combatCharges??{})!==JSON.stringify(resolved.combatCharges??{})||
   JSON.stringify(combat.droppedWeapons??[])!==JSON.stringify(resolved.droppedWeapons??[])||
   (combat.summons??[]).some(previous=>
     previous.id!==attack.targetSummonId&&
     JSON.stringify(previous)!==JSON.stringify(resolved.summons?.find(s=>s.id===previous.id))))
   throw new Error("El golpe dirigido modificó efectos ajenos a su único objetivo.");
 const hpDamage:NonNullable<AuthorizedTimelineEffect["hpDamage"]>={};
 for(const side of ["PLAYER","NPC"] as const){
   const damage=combat.actors[side].hp-resolved.actors[side].hp;
   if(damage<0||!Number.isFinite(damage))
     throw new Error("El objeto restauró vida fuera de las reglas V1.");
   if(damage>0)hpDamage[side]=damage;
 }
 const equipmentWear:NonNullable<AuthorizedTimelineEffect["equipmentWear"]>=[];
 for(const side of ["PLAYER","NPC"] as const){
   const old=weaponCopies(combat,side),updated=weaponCopies(resolved,side);
   for(const [copy,initial] of old){
     const actual=updated.get(copy);
     if(actual===undefined||actual>initial)
       throw new Error("El impacto alteró equipamiento sin permiso.");
     if(actual<initial)equipmentWear.push({
       owner:side,characterItemId:copy,amount:initial-actual});
   }
 }
 assertEquipmentOnlyShadowStats(combat,resolved,equipmentWear);
 const structures=diffConstructionWorld(combat.constructions,resolved.constructions);
 if(structures.created.length)
   throw new Error("El ataque básico creó un objeto sin habilidad aprobada.");
 const summonImpacts:NonNullable<AuthorizedTimelineEffect["summonImpacts"]>=[];
 if(summon){
   const after=resolved.summons?.find(s=>s.id===summon.id);
   const hit=resolved.log.findLast(e=>
     e.kind==="RESOLVE"&&e.summonId===summon.id);
   const count=(after?.hitCount??summon.hitCount+(hit?.contact?1:0))-summon.hitCount;
   const damage=after?summon.integrity-after.integrity:
     hit?.contact?Math.max(0,hit.damage??0):0;
   if(damage<0||count<0||count>1)
     throw new Error("La integridad de la criatura no corresponde a V1.");
   if(damage>0||count>0)summonImpacts.push({
     id:summon.id,owner:summon.owner,damage,
     hitCountDelta:Math.max(1,count),
   });
 }
 const mana=Math.max(0,(combat.mana?.[owner]?.current??0)-
   (resolved.mana?.[owner]?.current??0));
 if(mana!==manaCost)
   throw new Error("El coste de maná dirigido no coincide con la ejecución V1.");
 const from=fieldPosition(actor),after=fieldPosition(resolved.actors[owner]);
 const positionDelta:NonNullable<AuthorizedTimelineEffect["positionDelta"]>={};
 if(from.x!==after.x||from.y!==after.y)
   positionDelta[owner]={x:after.x-from.x,y:after.y-from.y};
 const physicalStrokes:NonNullable<AuthorizedTimelineEffect["physicalStrokes"]>=[];
 const end=resolved.physicalPathEnds?.[owner]?.[source];
 if(end&&!attack.usesMagic&&!positionDelta[owner])
   physicalStrokes.push({owner,source,end:{...end}});
 return {eventId:event.id,hpDamage,equipmentWear,
   ...(structures.wear.length?{constructionWear:structures.wear}:{}),
   ...(summonImpacts.length?{summonImpacts}:{}),
   ...(mana?{manaSpent:{[owner]:mana}}:{}),
   ...(positionDelta[owner]?{positionDelta,resetPhysicalStrokes:[owner]}:{}),
   ...(physicalStrokes.length?{physicalStrokes}:{}),
   logs:resolved.log.filter(log=>log.kind!=="END"&&log.kind!=="ROUND")
     .map(log=>({...log,tick:event.endsAtTick})),
 };
}

export function simulateV1TimelineTargetedBasicAttack(
 combat:CombatState,clock:ContinuousCombatTimeline,event:TimelineEvent,
 attack:Attack,rolls:Dice,
):AuthorizedTimelineEffect {
 if(event.kind!=="ATTACK"||event.status!=="RESOLVED"||
    clock.version!==2||clock.nowTick!==event.endsAtTick||
    combat.status!=="ACTIVE"||combat.pending||
    event.owner!=="PLAYER"&&event.owner!=="NPC"||
    Boolean(attack.targetSummonId)===Boolean(attack.targetConstructionId)||
    attack.rangedPhysical||attack.throwWeapon||
    event.paidAp!==(attack.planarMove?2:1)||
    event.projectileFlightTicks!==undefined)
   throw new Error("El impacto a criatura u objeto no es una acción V1 temporal válida.");
 const owner=event.owner,enemy=opposite(owner),actor=combat.actors[owner];
 const source=attack.attackSource??defaultAttackSource(actor);
 const selected=weaponForSource(actor,source);
 const strikeTicks=reservedTimelineTurnTicks(actor,event,
   attack.usesMagic?undefined:selected?attack.attackType:undefined);
 const expected=attack.planarMove?
   Math.max(reservedTimelineTurnTicks(actor,event),strikeTicks):strikeTicks;
 if(event.durationTicks!==expected)
   throw new Error("La duración del golpe secundario no corresponde al arma V1.");
 const summon=attack.targetSummonId
   ?combat.summons?.find(s=>s.id===attack.targetSummonId&&
     s.owner===enemy&&s.integrity>0):undefined;
 const mirror=attack.targetConstructionId
   ?combat.constructions?.find(c=>c.id===attack.targetConstructionId&&
     c.owner===enemy&&c.form==="MIRROR"&&c.mirror&&
     (c.durability??0)>0):undefined;
 const target=summon?.fieldPosition??
   (mirror?mirror.fieldPosition??fieldPosition(combat.actors[enemy]):undefined);
 // A target destroyed by an earlier event, or one that moved beyond
 // the originally legal range, is a true miss at IMPACT, not a refund or
 // a combat-stalling range error.
 // Even a vanished target cannot refund the basic spell's single mana.
 // Its PA/time were already escrowed at declaration; missing at impact is
 // a miss, never a transaction error or a no-cost magic retry.
 const missedCost=attack.usesMagic===true?{manaSpent:{[owner]:1}}:{};
 if(!target)return {eventId:event.id,...missedCost,logs:[{
   kind:"RESOLVE",tick:event.endsAtTick,by:owner,against:enemy,
   contact:false,damage:0,summary:"El objetivo secundario desapareció antes del impacto.",
 }]};
 const reach=attack.usesMagic?4:
   effectiveWeaponReachMeters(actor,false,source);
 const to=Math.hypot(fieldPosition(actor).x-target.x,
   fieldPosition(actor).y-target.y);
 if(to>reach+1e-8&&!attack.planarMove)
   return {eventId:event.id,...missedCost,logs:[{
     kind:"RESOLVE",tick:event.endsAtTick,by:owner,against:enemy,
     contact:false,damage:0,
     summary:actor.name+" no alcanzó a su objetivo, que se había alejado.",
   }]};
 const shadow=isolatePhysicalShadow(combat,owner,event.endsAtTick);
 const resolved=applyCombatCommand(shadow,owner,attack,rolls);
 if(resolved.pending)throw new Error("Un objeto no admite una defensa de personaje.");
 return projectV1TargetedWorldDelta(combat,event,resolved,attack,
   attack.usesMagic?1:0);
}
