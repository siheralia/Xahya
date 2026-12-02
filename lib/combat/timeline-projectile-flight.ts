import {reservedTimelineTurnTicks} from "./timeline-tempo.ts";
/**
 * Autonomous V2 projectile. Its action occupies only the wind-up; the
 * authoritative world queue resolves its separate future impact.
 */
import {defaultAttackSource,effectiveWeaponReachMeters,turnTicks,weaponForSource,
 v1SecondaryProjectileAim,resolveV1SecondaryProjectileImpact,
 type CombatCommand,type CombatState,type CombatFighter,type Side,type Point} from "./turn-engine.ts";
import type {AuthorizedTimelineEffect} from "./timeline-batch-resolver.ts";
import type {ContinuousCombatTimeline,TimelineEvent} from "./action-timeline.ts";
import {simulateBasicPhysicalTimelineHit,isolatePhysicalShadow} from "./timeline-basic-strike.ts";
import {projectV1TargetedWorldDelta} from "./timeline-targeted-basic.ts";
import {fieldPosition} from "./field-plane.ts";
import {validateProjectileHeights} from "./physical-obstacles.ts";
import type {PhysicalAttackSource} from "./turn-engine.ts";

export type BasicProjectile=Extract<CombatCommand,{kind:"ATTACK"}>;
export const PROJECTILE_METERS_PER_TICK=0.25;
const sideOther=(s:Side):Side=>s==="PLAYER"?"NPC":"PLAYER";
const isPoint=(p:unknown):p is {x:number;y:number}=>{
 const v=p as {x?:number;y?:number}|null;
 return !!v&&typeof v.x==="number"&&typeof v.y==="number"&&
   Number.isFinite(v.x)&&Number.isFinite(v.y)&&
   v.x>=0&&v.x<=1&&v.y>=0&&v.y<=1;
};

function secondaryProjectileTarget(combat:CombatState,owner:Side,attack:BasicProjectile):
 {point:Point;center:Point}|undefined{
 const enemy=sideOther(owner);
 const summon=attack.targetSummonId?combat.summons?.find(s=>
   s.id===attack.targetSummonId&&s.owner===enemy&&s.integrity>0):undefined;
 const mirror=attack.targetConstructionId?combat.constructions?.find(c=>
   c.id===attack.targetConstructionId&&c.owner===enemy&&
   c.form==="MIRROR"&&c.mirror&&(c.durability??0)>0):undefined;
 if(summon)return {point:summon.fieldPosition,center:{x:.5,y:.5}};
 if(mirror)return {point:mirror.fieldPosition??fieldPosition(combat.actors[enemy]),
   center:mirror.center};
 return undefined;
}

export function physicalProjectileFlightTicks(
 combat:CombatState,owner:Side,attack:BasicProjectile,
 reservedTarget?:Point,reservedAimContact?:boolean,
):{flightTicks:number;source:PhysicalAttackSource;weaponCopyId?:number;target:Point;aimContact?:boolean}{
 if(attack.kind!=="ATTACK"||attack.usesMagic===true||
   !(attack.rangedPhysical===true||attack.throwWeapon===true)||
   attack.planarMove!==undefined||attack.movementOrder!==undefined||
   attack.targetSummonId!==undefined&&attack.targetConstructionId!==undefined||
   attack.areaAngleDegrees!==undefined||
   !isPoint(attack.areaCenter)||
   !attack.projectileHeights||
   attack.trajectory!==undefined&&attack.trajectory.length>0)
   throw new Error("El proyectil necesita puntería y alturas autorizadas, sin movimiento compuesto.");
 const source=attack.attackSource??defaultAttackSource(combat.actors[owner]);
 if(source!=="MAIN_HAND"&&source!=="OFF_HAND")
   throw new Error("Los proyectiles físicos requieren un arma equipada.");
 const weapon=weaponForSource(combat.actors[owner],source);
 if(!weapon||weapon.attackType!==attack.attackType||
   (weapon.durability??100)<=0||
   (attack.throwWeapon===true
     ?!weapon.throwable||!weapon.throwRangeMeters||
       !Number.isSafeInteger(weapon.characterItemId)||
       (weapon.characterItemId??0)<=0
     :weapon.mode!=="RANGED"))
   throw new Error("El arma no permite este disparo o lanzamiento.");
 const reach=effectiveWeaponReachMeters(combat.actors[owner],
   attack.throwWeapon===true,source);
 const from=fieldPosition(combat.actors[owner]);
 const secondary=Boolean(attack.targetSummonId||attack.targetConstructionId);
 const live=secondary?secondaryProjectileTarget(combat,owner,attack):undefined;
 if(secondary&&(!reservedTarget&&!live||reservedTarget&&typeof reservedAimContact!=="boolean")||
   !secondary&&reservedAimContact!==undefined)
   throw new Error("El objetivo secundario del proyectil no está autorizado.");
 const to=reservedTarget??live?.point??fieldPosition(combat.actors[sideOther(owner)]);
 const aimContact=secondary?(reservedTarget?reservedAimContact:
   v1SecondaryProjectileAim(attack,live!.center)):undefined;
 const horizontal=Math.hypot(to.x-from.x,to.y-from.y);
 if(!Number.isFinite(horizontal)||horizontal>reach+1e-8)
   throw new Error("El objetivo está fuera del alcance del proyectil.");
 const raw=attack.projectileHeights;
 const heights=validateProjectileHeights(raw.launchMeters,
   raw.impactMeters,raw.arcRiseMeters);
 // Piecewise path length includes the configured arc and vertical travel.
 // No speed/tick coefficient is accepted from a browser command.
 let distance=0,previous=heights.launchHeightMeters;
 for(let i=1;i<=16;i++){
   const t=i/16;
   const z=heights.launchHeightMeters+
     (heights.impactHeightMeters-heights.launchHeightMeters)*t+
     4*heights.arcRiseMeters*t*(1-t);
   distance+=Math.hypot(horizontal/16,z-previous);
   previous=z;
 }
 const flightTicks=Math.max(1,Math.ceil(distance/PROJECTILE_METERS_PER_TICK));
 if(!Number.isSafeInteger(flightTicks)||flightTicks>10000)
   throw new Error("El vuelo del proyectil excede el horizonte permitido.");
 return {flightTicks,source,target:{...to},
   ...(aimContact!==undefined?{aimContact}:{}),
   ...(weapon.characterItemId?{weaponCopyId:weapon.characterItemId}:{})};
}


/** All geometry and command data are server-authored and kept encounter-local. */
export type TimelineFlyingProjectile={
 id:string;owner:Side;launchTick:number;impactTick:number;
 flightTicks:number;origin:Point;target:Point;
 /** Frozen hitbox aim for a secondary target, never recalculated mid-flight. */
 aimContact?:boolean;
 /** Wind-up speed frozen at declaration, not recomputed at release. */
 reservedSpeedValue?:number;
 shooter:CombatFighter;command:BasicProjectile;
};
type Dice={hit:number;critical:number;defense:number};
type Defense=Extract<CombatCommand,{kind:"DEFEND"}>;

/** A shot commits its release, not its damage, after normal weapon wind-up. */
export function simulateTimelineProjectileLaunch(
 combat:CombatState,clock:ContinuousCombatTimeline,event:TimelineEvent,
 command:BasicProjectile,
):AuthorizedTimelineEffect {
 if(combat.status!=="ACTIVE"||combat.pending||clock.version!==2||
   event.kind!=="ATTACK"||event.status!=="RESOLVED"||
   clock.nowTick!==event.endsAtTick||event.paidAp!==1||
   !Number.isSafeInteger(event.projectileFlightTicks)||
   event.projectileFlightTicks!<1||
   !event.projectileOrigin||!event.projectileTarget)
   throw new Error("El proyectil no tiene una reserva temporal de salida.");
 const owner=event.owner,other=sideOther(owner);
 const validation=structuredClone(combat);
 validation.actors[owner].fieldPosition={...event.projectileOrigin};
 validation.actors[owner].positionMeters=event.projectileOrigin.x;
 validation.actors[other].fieldPosition={...event.projectileTarget};
 validation.actors[other].positionMeters=event.projectileTarget.x;
 const approved=physicalProjectileFlightTicks(validation,owner,command,
   event.projectileTarget,event.projectileAimContact);
 const item=weaponForSource(combat.actors[owner],approved.source);
 const preparation=reservedTimelineTurnTicks(combat.actors[owner],event,
   item?command.attackType:undefined);
 if(approved.flightTicks!==event.projectileFlightTicks||
   event.durationTicks!==preparation)
   throw new Error("La preparación o el vuelo ya no coincide con su reserva.");
 const projectile:TimelineFlyingProjectile={
   id:event.id,owner,launchTick:event.endsAtTick,
   impactTick:event.endsAtTick+approved.flightTicks,
   flightTicks:approved.flightTicks,
   ...(event.reservedSpeedValue!==undefined
     ?{reservedSpeedValue:event.reservedSpeedValue}:{}),
   origin:{...event.projectileOrigin},target:{...event.projectileTarget},
   ...(approved.aimContact!==undefined?{aimContact:approved.aimContact}:{}),
   shooter:structuredClone(combat.actors[owner]),
   command:structuredClone(command),
 };
 if(!Number.isSafeInteger(projectile.impactTick)||
   projectile.impactTick<=event.endsAtTick)
   throw new Error("El horizonte del proyectil es inválido.");
 return {eventId:event.id,projectilesLaunched:[projectile],
   ...(command.throwWeapon?{resetPhysicalStrokes:[owner]}:{}),
   logs:[{kind:"PROJECTILE",tick:event.endsAtTick,by:owner,against:other,
     weaponName:item?.name,summary:combat.actors[owner].name+
       " disparó "+(item?.name??"un proyectil")+
       "; llegará al tick "+projectile.impactTick}]};
}

/** Independently impact from frozen origin/attacker into the current world's
 * defenses. The shooter may have moved, changed equipment, or fallen.
 * Leaving the frozen world target's hitbox makes the shot miss.
 */
export function simulateAutonomousTimelineProjectile(
 combat:CombatState,clock:ContinuousCombatTimeline,event:TimelineEvent,
 attackDice:Dice,defenseDice:Dice,
 posture:Defense={kind:"DEFEND",defense:"NONE"},
):AuthorizedTimelineEffect {
 if(combat.status!=="ACTIVE"||clock.version!==2||
   event.kind!=="AUTO_PROJECTILE"||event.status!=="RESOLVED"||
   event.endsAtTick!==clock.nowTick)
   throw new Error("El impacto autónomo no corresponde al reloj.");
 const projectile=(combat.timelineProjectiles??[]).find(p=>
   "WORLD:AUTO_PROJECTILE:"+event.endsAtTick+":"+
     encodeURIComponent(p.id)===event.id);
 if(!projectile||projectile.owner!==event.owner||
   projectile.impactTick!==event.endsAtTick||
   projectile.impactTick-projectile.launchTick!==projectile.flightTicks)
   throw new Error("El proyectil fue alterado o ya ha impactado.");
 const owner=projectile.owner,target=sideOther(owner);
 if(projectile.command.targetSummonId||projectile.command.targetConstructionId)
   return simulateSecondaryImpact(combat,event,projectile,attackDice);
 const simulation=structuredClone(combat);
 simulation.actors[owner]=structuredClone(projectile.shooter);
 simulation.actors[owner].fieldPosition={...projectile.origin};
 simulation.actors[owner].positionMeters=projectile.origin.x;
 const defender=simulation.actors[target],actual=fieldPosition(defender);
 defender.fieldPosition={...projectile.target};
 defender.positionMeters=projectile.target.x;
 const radius=projectile.command.attackType==="BLUNT"?.17:
   projectile.command.attackType==="CUT"?.11:.07;
 const missed=Math.hypot(actual.x-projectile.target.x,
   actual.y-projectile.target.y)>radius+1e-8;
 // The real V1 resolver still performs hit/contact, cover, mitigation and
 // shield wear. A miss changes only the relative aim point in the V1 shadow.
 const attack:BasicProjectile=missed
   ?{...projectile.command,areaCenter:{x:0,y:0}}
   :projectile.command;
 const source=projectile.command.attackSource??
   defaultAttackSource(projectile.shooter);
 const sourceItem=weaponForSource(projectile.shooter,source);
 const frozenShooter=projectile.reservedSpeedValue===undefined
   ?projectile.shooter
   :{...projectile.shooter,speedValue:projectile.reservedSpeedValue};
 const durationTicks=turnTicks(frozenShooter,
   sourceItem?projectile.command.attackType:undefined)+projectile.flightTicks;
 // A world event has zero duration; virtual impact represents the whole shot.
 const virtual:TimelineEvent={...event,kind:"ATTACK",paidAp:1,
   startsAtTick:event.endsAtTick-durationTicks,durationTicks,
   ...(projectile.reservedSpeedValue!==undefined
     ?{reservedSpeedValue:projectile.reservedSpeedValue}:{}),
   projectileFlightTicks:projectile.flightTicks};
 const defense:Defense=posture.defense==="COUNTER"
   ?{kind:"DEFEND",defense:"NONE"}:posture;
 const effect=simulateBasicPhysicalTimelineHit(simulation,clock,virtual,
   attack,attackDice,defenseDice,defense);
 if((effect.hpDamage?.[owner]??0)>0||
   effect.positionDelta?.[owner]!==undefined||
   (effect.weaponThrows?.length??0)!==(projectile.command.throwWeapon?1:0))
   throw new Error("El proyectil intentó alterar al tirador actual.");
 const sourceId=sourceItem?.characterItemId;
 const sourceWear=(effect.equipmentWear??[])
   .filter(w=>w.owner===owner&&w.characterItemId===sourceId)
   .reduce((sum,w)=>sum+w.amount,0);
 const equipmentWear=(effect.equipmentWear??[])
   .filter(w=>w.owner!==owner);
 // Worn bow copies may be updated only if still genuinely equipped.
 const equipped=weaponForSource(combat.actors[owner],source);
 if(!projectile.command.throwWeapon&&equipped&&
   equipped.characterItemId===sourceId)
   equipmentWear.push(...(effect.equipmentWear??[]).filter(w=>
     w.owner===owner&&w.characterItemId===sourceId));
 if((effect.equipmentWear??[]).some(w=>
   w.owner===owner&&w.characterItemId!==sourceId))
   throw new Error("Desgaste no autorizado del tirador congelado.");
 const {weaponThrows:discardThrows,physicalStrokes:discardStrokes,
   resetPhysicalStrokes:discardReset,...safe}=effect;
 void discardStrokes;void discardReset;
 const landing=discardThrows?.[0]?.landing;
 return {...safe,eventId:event.id,equipmentWear,
   projectilesImpacted:[{id:projectile.id,owner,
     weaponWear:projectile.command.throwWeapon?sourceWear:0,
     ...(landing?{landing:{...landing}}:{})}],
   ...(missed?{logs:[...(safe.logs??[]),{kind:"PROJECTILE",
     tick:event.endsAtTick,by:owner,against:target,
     summary:"El proyectil de "+projectile.shooter.name+
       " pasó por la posición original del objetivo."}]}:{})};
}

/** The original V1 object formulas run in a disposable impact shadow.
 * Its shooter and ballistic origin are frozen; only world targets/cover are live.
 * A thrown copy is already detached in the authoritative state at release.
 */
function simulateSecondaryImpact(
 combat:CombatState,event:TimelineEvent,p:TimelineFlyingProjectile,rolls:Dice,
):AuthorizedTimelineEffect{
 const owner=p.owner,command=p.command;
 const live=secondaryProjectileTarget(combat,owner,command);
 const radius=command.attackType==="BLUNT"?.17:command.attackType==="CUT"?.11:.07;
 const present=!!live&&Math.hypot(live.point.x-p.target.x,live.point.y-p.target.y)<=radius+1e-8;
 if(typeof p.aimContact!=="boolean"||!command.projectileHeights)
   throw new Error("El proyectil secundario perdió su puntería reservada.");
 const shadow=isolatePhysicalShadow(combat,owner,event.endsAtTick);
 shadow.actors[owner]=structuredClone(p.shooter);
 shadow.actors[owner].fieldPosition={...p.origin};
 shadow.actors[owner].positionMeters=p.origin.x;
 const source=command.attackSource??defaultAttackSource(p.shooter);
 const weapon=weaponForSource(p.shooter,source);
 if(!weapon||source!=="MAIN_HAND"&&source!=="OFF_HAND")
   throw new Error("El proyectil secundario perdió su arma reservada.");
 const attack={...command,attackSource:source};
 if(command.throwWeapon){
   const key=source==="MAIN_HAND"?"equippedWeapon":"offhandWeapon";
   shadow.actors[owner][key]=undefined;
   shadow.droppedWeapons??=[];
   shadow.droppedWeapons.push({owner,slot:source,weapon:structuredClone(weapon),
     fieldPosition:{...p.target},positionMeters:p.target.x});
 }
 const before=structuredClone(shadow);
 resolveV1SecondaryProjectileImpact(shadow,owner,attack,rolls,{
   from:p.origin,to:p.target,launchHeightMeters:command.projectileHeights.launchMeters,
   impactHeightMeters:command.projectileHeights.impactMeters,
   arcRiseMeters:command.projectileHeights.arcRiseMeters,
 },p.aimContact,present);
 let weaponWear=0,landing:Point|undefined;
 if(command.throwWeapon){
   const dropped=shadow.droppedWeapons?.findLast(d=>d.owner===owner&&
     d.weapon.characterItemId===weapon.characterItemId);
   if(!dropped?.fieldPosition)throw new Error("El arma secundaria arrojada no llegó al suelo.");
   weaponWear=Math.max(0,(weapon.durability??100)-(dropped.weapon.durability??100));
   landing={...dropped.fieldPosition};
   // Ground-copy wear/landing is committed by the autonomous projectile receipt,
   // not by the generic equipped-item patch.
   shadow.droppedWeapons=structuredClone(before.droppedWeapons);
 }
 const delta=projectV1TargetedWorldDelta(before,event,shadow,attack,0);
 if(Object.values(delta.hpDamage??{}).some(n=>n>0)||
   Object.keys(delta.positionDelta??{}).length||
   (delta.equipmentWear?.length??0)>0)
   throw new Error("El proyectil físico secundario alteró directamente a un combatiente.");
 const {physicalStrokes:discard,resetPhysicalStrokes:discardReset,...safe}=delta;
 void discard;void discardReset;
 return {...safe,projectilesImpacted:[{id:p.id,owner,weaponWear,
   ...(landing?{landing}:{})}]};
}
