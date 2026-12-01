import test from "node:test";
import assert from "node:assert/strict";
import {newCombatState} from "../lib/combat/turn-engine.ts";
import {parseExperimentalV2Command}
 from "../lib/combat/timeline-experiment.ts";
import {newTimelineDeclarationSession,declareTimelineCommand}
 from "../lib/combat/timeline-declarations.ts";
import {resolveBasicTimelineWindow}
 from "../lib/combat/timeline-basic-actions.ts";

const fighter=(name,x)=>({
 characterId:1,name,hp:100,maxHp:100,agility:90,speedValue:90,
 strength:25,constitution:20,precision:60,dodge:40,
 physicalAttack:25,physicalDefense:7,magicAttack:10,magicDefense:10,
 critical:0,luck:10,race:20,massKg:70,positionMeters:x,
 weaponIntegrity:100,attackType:"BLUNT",defenseType:"SOLID",
 spentTicks:0,spentAp:0,
});
const requestId="karma-v1-clock-001";
const command={kind:"BOOST_KARMA",requestId,allocation:{strength:1}};
const approved={requestId,allocation:{strength:1},cost:2,
 deltas:{strength:1,physicalAttack:3,maxHp:10}};

test("temporal karma commands never accept client-supplied stats, price or delta",()=>{
 assert.deepEqual(parseExperimentalV2Command(command),command);
 for(const extra of [
  {deltas:{strength:1000}},{cost:0},{paidAp:0},
  {allocation:{strength:-1}},{allocation:{}},
  {allocation:{strength:1.5}},{allocation:{"__proto__":1}},
 ]){
  if(Object.keys(extra).length===0)continue;
  assert.throws(()=>parseExperimentalV2Command({...command,...extra}),
   /Orden no disponible/);
 }
});

test("one reserved karma action requires a frozen server approval and exactly one PA",async()=>{
 const state=newCombatState(fighter("A",0),fighter("B",.5));
 state.timelineMode="SHARED";
 const initial=newTimelineDeclarationSession(state);
 assert.throws(()=>declareTimelineCommand(initial,state,"PLAYER",command,
  "V2_PLAYER:"+requestId),/aprobación/);
 const prepared=declareTimelineCommand(initial,state,"PLAYER",command,
  "V2_PLAYER:"+requestId,{approvedKarma:approved});
 assert.equal(prepared.clock.events[0].kind,"KARMA");
 assert.equal(prepared.clock.events[0].paidAp,1);
 assert.deepEqual(prepared.declarations["V2_PLAYER:"+requestId].approvedKarma,
  approved);
 const npc=declareTimelineCommand(prepared,state,"NPC",{kind:"WAIT"},
  "V2_NPC:wait-karma-00001");
 const out=await resolveBasicTimelineWindow(state,npc,()=>({
  hit:.5,critical:.5,defense:.5,
 }));
 assert.ok(out);
 assert.equal(out.combat.timelineMode,"SHARED");
 assert.equal(out.combat.actors.PLAYER.strength,state.actors.PLAYER.strength+1);
 assert.equal(out.combat.actors.PLAYER.physicalAttack,
  state.actors.PLAYER.physicalAttack+3);
 assert.equal(out.combat.actors.PLAYER.maxHp,state.actors.PLAYER.maxHp+10);
 assert.equal(out.combat.actors.PLAYER.spentTicks,0);
 assert.equal(out.combat.actors.PLAYER.spentAp,0,
  "the scheduler, not the V1 shadow, owns the persistent AP escrow");
 assert.deepEqual(out.combat.processedKarmaRequests,[requestId]);
 assert.deepEqual(out.combat.karmaBoosts.PLAYER,{strength:1});
 const event=out.combat.log.find(e=>e.kind==="KARMA");
 assert.equal(event.requestId,requestId);
 assert.equal(event.karmaSpent,2);
 assert.equal(out.timeline.clock.actors.PLAYER.spentApByRound["1"],1);
});

test("temporal karma request replay cannot reserve or debit twice",()=>{
 const state=newCombatState(fighter("A",0),fighter("B",.5));
 state.timelineMode="SHARED";
 const initial=newTimelineDeclarationSession(state);
 const first=declareTimelineCommand(initial,state,"PLAYER",command,
  "V2_PLAYER:"+requestId,{approvedKarma:approved});
 assert.equal(declareTimelineCommand(first,state,"PLAYER",command,
   "V2_PLAYER:"+requestId),first);
 assert.equal(first.clock.events.filter(e=>e.kind==="KARMA").length,1);
 assert.throws(()=>declareTimelineCommand(first,state,"PLAYER",
   {...command,allocation:{agility:2}},
   "V2_PLAYER:"+requestId),/identificador/);
});

test("no temporal karma action may be resolved with a fabricated approval",()=>{
 const state=newCombatState(fighter("A",0),fighter("B",.5));
 assert.throws(()=>declareTimelineCommand(
  newTimelineDeclarationSession(state),state,"PLAYER",command,
  "V2_PLAYER:"+requestId,{approvedKarma:{
   ...approved,allocation:{agility:1},
  }}),/aprobación/);
});
