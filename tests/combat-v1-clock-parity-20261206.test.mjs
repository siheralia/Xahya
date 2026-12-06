import test from "node:test";
import assert from "node:assert/strict";
import {newCombatState,applyCombatCommand,physicalAttackStart} from "../lib/combat/turn-engine.ts";
import {chooseTrainingNpcAction} from "../lib/combat/npc-policy.ts";
import {compileCombatSkill} from "../lib/combat/skill-casting.ts";
import {newTimelineDeclarationSession,declareTimelineCommand} from "../lib/combat/timeline-declarations.ts";
import {reserveNextTrainingNpcIntent} from "../lib/combat/timeline-experiment.ts";
import {resolveBasicTimelineWindow} from "../lib/combat/timeline-basic-actions.ts";
import {v1IntentToTimeline} from "../lib/combat/v1-temporal-client.ts";
import {fieldPosition} from "../lib/combat/field-plane.ts";

const fighter=(name,x)=>({characterId:null,name,hp:160,maxHp:160,
 agility:100,speedValue:100,strength:25,constitution:40,precision:90,dodge:20,
 physicalAttack:30,physicalDefense:8,magicAttack:20,magicDefense:10,
 critical:0,luck:10,race:20,massKg:70,positionMeters:x,
 attackType:"BLUNT",defenseType:"SOLID",weaponIntegrity:100,spentTicks:0,spentAp:0});
const battle=()=>{const c=newCombatState(fighter("A",0),fighter("B",.5));
 c.mana={PLAYER:{current:30,max:30},NPC:{current:30,max:30}};return c;};
const rolls=()=>({hit:.01,critical:.99,defense:.01});
const attack={kind:"ATTACK",attackType:"BLUNT",attackSource:"FIST_RIGHT",
 trajectory:[{x:.1,y:.5},{x:.5,y:.5}]};
const run=async(c,p,n)=>{
 let t=declareTimelineCommand(newTimelineDeclarationSession(c),c,"PLAYER",p,"player");
 t=declareTimelineCommand(t,c,"NPC",n,"npc");
 return resolveBasicTimelineWindow(c,t,rolls);
};
test("shared V1 NPC policy reserves equipped ranged weapon instead of fists",()=>{
 const c=battle();c.actors.NPC.equippedWeapon={name:"Arco",mode:"RANGED",attackType:"PIERCE",
   effectiveRangeMeters:5,maximumRangeMeters:5,durability:100,characterItemId:20};
 const choice=chooseTrainingNpcAction(c,()=>.9,"test-npc");
 assert.equal(choice.command.rangedPhysical,true);
 assert.equal(choice.command.attackSource,"MAIN_HAND");
 const session=reserveNextTrainingNpcIntent(c,newTimelineDeclarationSession(c),()=>.9);
 assert.equal(session.declarations["NPC_AUTO:1"]?.command.rangedPhysical??Object.values(session.declarations)[0].command.rangedPhysical,true);
 assert.equal(c.actors.NPC.spentAp,0);
});
test("NPC can reserve an approved catalog skill, with difficulty-sensitive selection",()=>{
 const c=battle();
 const plan=compileCombatSkill({id:33,name:"Impacto",status:"APPROVED",category:"OFFENSIVE",
   cost:3,attackType:"BLUNT",duration:"Instantánea",cooldown:"Sin cooldown",mechanics:{},
   areaOfEffect:"Contacto | Alcance máximo: 2 m",
   effect:[{type:"DAMAGE_MULTIPLIER",target:"PHYSICAL_ATTACK",value:100}]});
 c.trainingNpc={difficulty:"AGGRESSIVE",skills:[plan]};
 const a=reserveNextTrainingNpcIntent(c,newTimelineDeclarationSession(c),()=>.4);
 const entry=Object.values(a.declarations)[0];
 assert.equal(entry.command.kind,"CAST_SKILL");assert.equal(entry.approvedSkill.id,33);
 assert.equal(c.mana.NPC.current,30);
 c.trainingNpc.difficulty="BASIC";
 const b=reserveNextTrainingNpcIntent(c,newTimelineDeclarationSession(c),()=>.4);
 assert.notEqual(Object.values(b.declarations)[0].command.kind,"CAST_SKILL");
});
test("unarmed block preserves V1 damage and integrity for one PA",async()=>{
 const c=battle();
 const legacy=applyCombatCommand(applyCombatCommand(c,"PLAYER",attack,rolls()),"NPC",
   {kind:"DEFEND",defense:"BLOCK"},rolls());
 const result=await run(c,attack,v1IntentToTimeline({kind:"DEFEND",defense:"BLOCK"}));
 assert.equal(result.combat.actors.NPC.hp,legacy.actors.NPC.hp);
 assert.equal(result.combat.actors.NPC.weaponIntegrity,legacy.actors.NPC.weaponIntegrity);
 assert.ok(result.combat.actors.NPC.weaponIntegrity<100);
 assert.equal(result.timeline.clock.actors.NPC.spentApByRound["1"],1);
});
test("defensive drawn movement occupies the same window and costs two PA",async()=>{
 const c=battle();
 const result=await run(c,{kind:"WAIT"},v1IntentToTimeline({kind:"DEFEND",defense:"ENDURE",planarMove:{x:.3,y:.4}}));
 assert.equal(result.combat.tick,10);
 const position=fieldPosition(result.combat.actors.NPC);
 assert.ok(Math.abs(position.x-.8)<1e-8);assert.equal(position.y,.4);
 assert.equal(result.timeline.clock.actors.NPC.spentApByRound["1"],2);
});
test("dodge towards a dropped weapon recovers the exact owned copy",async()=>{
 const c=battle();
 c.droppedWeapons=[{owner:"NPC",slot:"MAIN_HAND",positionMeters:.9,fieldPosition:{x:.9,y:0},
   weapon:{name:"Maza",attackType:"BLUNT",mode:"MELEE",effectiveRangeMeters:1.5,characterItemId:55,durability:72}}];
 const result=await run(c,{kind:"WAIT"},v1IntentToTimeline({kind:"DEFEND",defense:"DODGE",
   predictedCenter:{x:.5,y:.5},dodgeDirection:"WEAPON",weaponSlot:"MAIN_HAND"}));
 assert.equal(result.combat.actors.NPC.equippedWeapon.characterItemId,55);
 assert.equal(result.combat.actors.NPC.equippedWeapon.durability,72);
 assert.equal(result.combat.droppedWeapons.length,0);
 assert.equal(result.timeline.clock.actors.NPC.spentApByRound["1"],2);
});
test("magic can be countered with the original paid exchange",async()=>{
 const c=battle();
 const result=await run(c,{kind:"ATTACK",usesMagic:true,attackType:"BLUNT",areaCenter:{x:.5,y:.5}},
   {kind:"PREPARE_REACTION",defense:"COUNTER",counterMagic:false});
 assert.ok(result.combat.actors.PLAYER.hp<160);
 assert.ok(result.combat.actors.NPC.hp<160);
 assert.equal(result.timeline.clock.actors.NPC.spentApByRound["1"],1);
 assert.equal(result.combat.mana.PLAYER.current,29);
});
