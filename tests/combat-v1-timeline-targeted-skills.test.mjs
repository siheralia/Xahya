import test from "node:test";
import assert from "node:assert/strict";
import {newCombatState,applyResolvedCombatSkill} from "../lib/combat/turn-engine.ts";
import {compileCombatSkill} from "../lib/combat/skill-casting.ts";
import {newTimelineDeclarationSession,declareTimelineCommand}
 from "../lib/combat/timeline-declarations.ts";
import {resolveBasicTimelineWindow} from "../lib/combat/timeline-basic-actions.ts";
import {parseExperimentalV2Command} from "../lib/combat/timeline-experiment.ts";
import {simulateV1TimelineTargetedSkill}
 from "../lib/combat/timeline-targeted-skill.ts";

const fighter=(name,x)=>({
 characterId:name==="Atacante"?101:102,name,hp:180,maxHp:180,
 agility:100,speedValue:100,strength:25,constitution:15,
 precision:100,dodge:10,physicalAttack:35,physicalDefense:8,
 magicAttack:50,magicDefense:10,critical:0,luck:10,race:20,
 massKg:70,positionMeters:x,attackType:"BLUNT",defenseType:"SOLID",
 weaponIntegrity:100,spentTicks:0,spentAp:0,
});
const state=()=>{
 const c=newCombatState(fighter("Atacante",0),fighter("Defensora",.5),
   "PLAYER",true);
 c.mana={PLAYER:{current:80,max:80},NPC:{current:80,max:80}};
 return c;
};
const physical=()=>compileCombatSkill({
 id:420,name:"Golpe dirigido",characterId:101,
 status:"APPROVED",category:"OFFENSIVE",cost:8,pchCost:30,
 maintenanceCost:0,accumulationCost:0,accumulationPerTick:0,
 attackType:"BLUNT",duration:"Instantánea",cooldown:"1 turno",
 areaOfEffect:"Contacto | Alcance máximo: 2 m",mechanics:{},condition:"",
 effect:[{type:"DAMAGE_MULTIPLIER",target:"PHYSICAL_ATTACK",value:100}],
});
const magical=()=>compileCombatSkill({
 id:421,name:"Rayo dirigido",characterId:101,
 status:"APPROVED",category:"OFFENSIVE",cost:12,pchCost:30,
 maintenanceCost:0,accumulationCost:0,accumulationPerTick:0,
 attackType:"BLUNT",duration:"Instantánea",cooldown:"1 turno",
 areaOfEffect:"Objetivo único | Alcance máximo: 5 m",mechanics:{},condition:"",
 effect:[{type:"DAMAGE_MULTIPLIER",target:"MAGIC_ATTACK",value:100}],
});
const rabbit=()=>({
 id:"enemy-rabbit-001",owner:"NPC",sourceSkillId:7,
 entityKey:"RABBIT",label:"Conejo",fieldPosition:{x:.5,y:0},
 createdRound:1,expiresAtRound:5,controlRangeMeters:15,
 maintenanceMana:0,integrity:120,hitCount:0,hitLimit:3,
 links:[],behavior:{mode:"HOLD",allowedModes:["HOLD"],
 target:"OPPONENT",trigger:"CONTACT"},
 chargesMigrated:true,autoRound:1,autoSpentAp:0,autoNextTick:80,
});
const mirror=()=>({
 id:"enemy-mirror-001",owner:"NPC",sourceSkillId:5,
 material:"MIRROR",form:"MIRROR",label:"Espejo",
 center:{x:.5,y:.5},createdRound:1,
 fieldPosition:{x:.5,y:0},tangible:true,durability:100,hitCount:0,
 mirror:{rayMultiplier:1,reflectionMultiplier:1,rangeMeters:5,
 attackType:"PIERCE"},
});
const dice=()=>({hit:.01,critical:.99,defense:.99});

async function run(c,plan,command){
 let session=declareTimelineCommand(newTimelineDeclarationSession(c),c,
  "PLAYER",command,"V2_PLAYER:"+command.requestId,{approvedSkill:plan});
 session=declareTimelineCommand(session,c,"NPC",{kind:"WAIT"},
  "npc-wait-targeted-skill-001");
 return resolveBasicTimelineWindow(c,session,dice);
}

test("targeted offensive skill uses V1 summon integrity, cost and cooldown once",async()=>{
 const c=state(),plan=physical();c.summons=[rabbit()];
 const command={kind:"CAST_SKILL",skillId:plan.id,
  requestId:"skill-target-summon-001",targetSummonId:c.summons[0].id,
  trajectory:[{x:.1,y:.5},{x:.5,y:.5}],
  attackSource:"FIST_RIGHT"};
 assert.deepEqual(parseExperimentalV2Command(command),command);
 const original=structuredClone(c);
 const legacy=applyResolvedCombatSkill(c,"PLAYER",plan,
  {requestId:command.requestId,targetSummonId:command.targetSummonId,
   trajectory:command.trajectory,attackSource:command.attackSource},dice());
 const out=await run(c,plan,command);
 assert.ok(out);
 assert.equal(out.combat.summons[0]?.integrity,
  legacy.summons[0]?.integrity);
 assert.equal(out.combat.actors.NPC.hp,c.actors.NPC.hp,
  "direct summon target must never leak damage to fighter");
 assert.equal(out.combat.mana.PLAYER.current,80-plan.cost);
 assert.equal(out.combat.skillCooldowns.PLAYER[String(plan.id)],
  legacy.skillCooldowns.PLAYER[String(plan.id)]);
 assert.equal(out.timeline.clock.actors.PLAYER.spentApByRound["1"],1);
 assert.deepEqual(c,original,"declarations and resolution may not mutate source state");
});

test("approved magic skill reflects from real V1 mirror instead of hitting fighter",async()=>{
 const c=state(),plan=magical();c.constructions=[mirror()];
 const command={kind:"CAST_SKILL",skillId:plan.id,
  requestId:"skill-target-mirror-001",
  targetConstructionId:"enemy-mirror-001",
  areaCenter:{x:.5,y:.5}};
 const legacy=applyResolvedCombatSkill(c,"PLAYER",plan,{
   requestId:command.requestId,targetConstructionId:command.targetConstructionId,
   areaCenter:command.areaCenter},dice());
 const out=await run(c,plan,command);
 assert.ok(out);
 assert.equal(out.combat.actors.PLAYER.hp,legacy.actors.PLAYER.hp,
  "the caster must absorb V1 mirror reflection");
 assert.equal(out.combat.actors.NPC.hp,c.actors.NPC.hp);
 assert.equal(out.combat.mana.PLAYER.current,80-plan.cost);
 assert.equal(out.combat.skillCooldowns.PLAYER[String(plan.id)],
  legacy.skillCooldowns.PLAYER[String(plan.id)]);
});

test("missing target at impact consumes authorized mana and cooldown without refund",async()=>{
 const c=state(),plan=physical();c.summons=[rabbit()];
 const command={kind:"CAST_SKILL",skillId:plan.id,
  requestId:"skill-fizzle-target-001",targetSummonId:c.summons[0].id,
  trajectory:[{x:.1,y:.5},{x:.5,y:.5}]};
 let session=declareTimelineCommand(newTimelineDeclarationSession(c),
  c,"PLAYER",command,"skill-fizzle-001",{approvedSkill:plan});
 session=declareTimelineCommand(session,c,"NPC",{kind:"WAIT"},
  "npc-fizzle-wait-001");
 const changed=structuredClone(c);changed.summons=[];
 const out=await resolveBasicTimelineWindow(changed,session,dice);
 assert.ok(out);
 assert.equal(out.combat.mana.PLAYER.current,80-plan.cost);
 assert.equal(out.combat.skillCooldowns.PLAYER[String(plan.id)],
  1+plan.cooldownRounds+1);
 assert.ok(out.combat.log.some(log=>
   log.kind==="SKILL"&&/objetivo ya no existía/.test(log.summary)));
});

test("client cannot submit forged skill formula or choose two secondary targets",()=>{
 const plan=physical(),valid={kind:"CAST_SKILL",
  skillId:plan.id,requestId:"targeted-skill-verified-001",
  targetSummonId:"enemy-rabbit-001",
  trajectory:[{x:.1,y:.5},{x:.5,y:.5}]};
 for(const injected of [
   {damageMultiplier:999},{approvedSkill:plan},{paidAp:0},
   {targetConstructionId:"enemy-mirror-001"},
   {targetSummonId:""},
 ]){
   assert.throws(()=>parseExperimentalV2Command({...valid,...injected}),
     /Orden no disponible/);
 }
});

test("secondary-target basic magic is not free when the target disappears",async()=>{
 const c=state();c.summons=[rabbit()];
 let session=declareTimelineCommand(newTimelineDeclarationSession(c),c,"PLAYER",{
  kind:"ATTACK",attackType:"BLUNT",usesMagic:true,
  areaCenter:{x:.5,y:.5},targetSummonId:c.summons[0].id,
 },"basic-magic-summon-miss-001");
 session=declareTimelineCommand(session,c,"NPC",{kind:"WAIT"},
  "npc-magic-miss-wait-001");
 const changed=structuredClone(c);changed.summons=[];
 const out=await resolveBasicTimelineWindow(changed,session,dice);
 assert.ok(out);
 assert.equal(out.combat.actors.NPC.hp,changed.actors.NPC.hp);
 assert.equal(out.combat.mana.PLAYER.current,changed.mana.PLAYER.current-1,
  "magic consumes 1 mana even when the target vanished during casting");
 assert.ok(out.combat.log.some(e=>e.kind==="RESOLVE"&&!e.contact));
});

test("V1 client receives secondary-target authorization only from authenticated skill roster",async()=>{
 const {projectTimelineToV1}=await import("../lib/combat/v1-temporal-client.ts");
 const c=state();
 const response={mode:"EXPERIMENTAL_V2",state:c,viewerSide:"PLAYER",
  timeline:{tick:0,round:1,waitingFor:["PLAYER"],
   pa:{PLAYER:{used:0,limit:2},NPC:{used:0,limit:2}},running:[]},
  skills:[{id:11,name:"Directa",canTargetSecondary:true},
   {id:12,name:"Debuff",canTargetSecondary:false}]};
 assert.deepEqual(projectTimelineToV1(response).supportedSkillIds,[11,12]);
 assert.deepEqual(projectTimelineToV1(response).targetableSkillIds,[11]);
 const clean=projectTimelineToV1({...response,skills:undefined});
 assert.equal(clean.targetableSkillIds,undefined,
  "POST cannot overwrite the last authenticated roster with an empty one");
});

test("original V1 UI measures selected mirror position and unlocks only vetted area skills",async()=>{
 const {readFileSync}=await import("node:fs");
 const view=readFileSync(new URL("../app/combat/[id]/CombatEncounter.tsx",import.meta.url),"utf8");
 assert.match(view,/enemyMirrors\.find\(c=>c\.id===selectedMirrorId\)\?\.fieldPosition/);
 assert.match(view,/view\?\.targetableSkillIds\?\.includes\(preparedAreaSkill\.id\)===true/);
 assert.match(view,/temporalTargetableSkillIds=\{view\?\.targetableSkillIds\}/);
});
