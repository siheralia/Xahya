import test from "node:test";
import assert from "node:assert/strict";
import {newCombatState} from "../lib/combat/turn-engine.ts";
import {newTimelineDeclarationSession,declareTimelineCommand}
 from "../lib/combat/timeline-declarations.ts";
import {timelineDefenseForImpact} from "../lib/combat/timeline-defense.ts";
import {parseExperimentalV2Command} from "../lib/combat/timeline-experiment.ts";
import {v1IntentToTimeline} from "../lib/combat/v1-temporal-client.ts";

const actor=(name,x)=>({
 characterId:null,name,hp:160,maxHp:160,agility:100,speedValue:100,
 strength:30,constitution:20,precision:100,dodge:30,
 physicalAttack:30,physicalDefense:10,magicAttack:20,magicDefense:15,
 critical:0,luck:10,race:20,massKg:70,positionMeters:x,
 attackType:"BLUNT",defenseType:"SOLID",
 weaponIntegrity:100,spentTicks:0,spentAp:0,
});
const cover=()=>({
 id:"approved-cover-01",owner:"NPC",sourceSkillId:900,material:"EARTH",
 form:"BLOCK",label:"Muralla",center:{x:.5,y:.5},createdRound:1,
 fieldPosition:{x:.45,y:0},heightMeters:0,solidHeightMeters:2,
 footprintRadiusMeters:.08,tangible:true,durability:40,hitCount:0,
});

test("V1 construction defense reserves its real cover for one temporal PA",()=>{
 const c=newCombatState(actor("A",0),actor("B",.5));
 c.constructions=[cover()];
 const command=v1IntentToTimeline({kind:"DEFEND",defense:"CONSTRUCTION",
   constructionId:"approved-cover-01"});
 assert.deepEqual(parseExperimentalV2Command(command),command);
 const first=declareTimelineCommand(newTimelineDeclarationSession(c),c,
  "NPC",command,"owned-cover-guard-0001");
 const event=first.clock.events[0];
 assert.equal(event.kind,"REACT");
 assert.equal(event.paidAp,1);
 assert.equal(event.endsAtTick,10);
 const posture=timelineDefenseForImpact({
  kind:"PREPARE_REACTION",defense:"CONSTRUCTION",
  constructionId:"approved-cover-01",
 },{usesMagic:false,isArea:false});
 assert.deepEqual(posture,{kind:"DEFEND",defense:"CONSTRUCTION",
  constructionId:"approved-cover-01"});
 assert.deepEqual(timelineDefenseForImpact({
  kind:"PREPARE_REACTION",defense:"CONSTRUCTION",
  constructionId:"approved-cover-01",
 },{usesMagic:true,isArea:true}),posture);
 assert.equal(c.constructions[0].durability,40);
 assert.equal(c.actors.NPC.spentTicks,0);
});

test("foreign or destroyed V1 blocks cannot be reserved as timed defense",()=>{
 const c=newCombatState(actor("A",0),actor("B",.5));
 c.constructions=[{...cover(),owner:"PLAYER"}];
 const command={kind:"PREPARE_REACTION",defense:"CONSTRUCTION",
  constructionId:"approved-cover-01"};
 assert.throws(()=>declareTimelineCommand(newTimelineDeclarationSession(c),
  c,"NPC",command,"enemy-wall-guard-0001"),/bloque defensivo V1 propio/);
 c.constructions=[{...cover(),durability:0}];
 assert.throws(()=>declareTimelineCommand(newTimelineDeclarationSession(c),
  c,"NPC",command,"broken-wall-guard-0001"),/bloque defensivo V1 propio/);
 assert.throws(()=>v1IntentToTimeline({kind:"DEFEND",defense:"CONSTRUCTION"}),
  /Selecciona tu bloque defensivo/);
});
