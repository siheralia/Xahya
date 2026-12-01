import test from "node:test";
import assert from "node:assert/strict";
import {newCombatState} from "../lib/combat/turn-engine.ts";
import {publicV2CombatState} from "../lib/combat/timeline-client-projection.ts";

const fighter=(name,x)=>({
 characterId:1,name,hp:100,maxHp:100,agility:80,speedValue:80,
 strength:20,constitution:15,precision:70,dodge:10,
 physicalAttack:20,physicalDefense:7,magicAttack:10,magicDefense:10,
 critical:0,luck:0,race:20,massKg:70,positionMeters:x,
 weaponIntegrity:100,attackType:"BLUNT",defenseType:"SOLID",
 spentTicks:0,spentAp:0,
});
test("no spectator or rival sees authenticated V1 karma receipts in either chronology",()=>{
 const c=newCombatState(fighter("A",0),fighter("B",.5));
 const log={kind:"KARMA",tick:10,by:"PLAYER",requestId:"private-karma-receipt-001",
  karmaSpent:2,summary:"A se potenció"};
 c.log=[log];
 c.narrativeHistory=[{...log}];
 c.processedKarmaRequests=[log.requestId];
 for(const viewer of ["SPECTATOR","NPC","PLAYER"]){
  const view=publicV2CombatState(c,viewer);
  assert.equal(view.log[0].requestId,undefined);
  assert.equal(view.narrativeHistory?.[0]?.requestId,undefined,
   "the complete history can be omitted, but never leak a receipt");
  assert.equal(view.processedKarmaRequests,undefined);
  assert.equal(view.log[0].karmaSpent,2);
 }
 assert.equal(c.log[0].requestId,log.requestId);
 assert.equal(c.narrativeHistory[0].requestId,log.requestId);
});
