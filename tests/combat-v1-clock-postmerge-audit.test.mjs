import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {newCombatState} from "../lib/combat/turn-engine.ts";
import {v1IntentToTimeline,projectTimelineToV1}
 from "../lib/combat/v1-temporal-client.ts";
import {parseExperimentalV2Command}
 from "../lib/combat/timeline-experiment.ts";
import {newTimelineDeclarationSession,declareTimelineCommand}
 from "../lib/combat/timeline-declarations.ts";

const source=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const fighter=(name,x)=>({
 characterId:null,name,hp:100,maxHp:100,agility:90,speedValue:90,
 strength:25,constitution:20,precision:60,dodge:40,
 physicalAttack:25,physicalDefense:7,magicAttack:10,magicDefense:10,
 critical:0,luck:10,race:20,massKg:70,positionMeters:x,
 weaponIntegrity:100,attackType:"BLUNT",defenseType:"SOLID",
 spentTicks:0,spentAp:0,
});

test("timed one-PA stationary dodge uses official V1 reaction without a free move",()=>{
 const snapshot=newCombatState(fighter("A",0),fighter("B",.5));
 const raw=v1IntentToTimeline({kind:"DEFEND",defense:"DODGE",
  predictedCenter:{x:.5,y:.5}});
 const parsed=parseExperimentalV2Command(raw);
 const session=declareTimelineCommand(newTimelineDeclarationSession(snapshot),
  snapshot,"PLAYER",parsed,"audit-stationary-dodge-001");
 const reserved=session.clock.events[0];
 assert.equal(reserved.kind,"REACT");
 assert.equal(reserved.paidAp,1);
 assert.equal(reserved.evasionVector,undefined);
 assert.equal(snapshot.actors.PLAYER.spentTicks,0);
});

test("V1 directional dodge reserves two PA and a server-derived continuous path",()=>{
 const snapshot=newCombatState(fighter("A",0),fighter("B",.5));
 const raw=v1IntentToTimeline({kind:"DEFEND",defense:"DODGE",
  predictedCenter:{x:.5,y:.5},dodgeDirection:"AWAY"});
 const parsed=parseExperimentalV2Command(raw);
 const session=declareTimelineCommand(newTimelineDeclarationSession(snapshot),
  snapshot,"PLAYER",parsed,"audit-moving-dodge-0002");
 const reserved=session.clock.events[0];
 assert.equal(reserved.paidAp,2);
 assert.equal(reserved.evasionVector.x,-.5);
 assert.equal(reserved.evasionVector.y,0);
 assert.equal(snapshot.actors.PLAYER.positionMeters,0);
});

test("V1 interface cannot falsely promise unsupported temporal powers",()=>{
 const page=source("app/combat/[id]/CombatEncounter.tsx");
 assert.match(page,/const temporal=mode==="TIMELINE"/);
 for(const feature of ["CombatCharacterHud","CombatTopDownPlane",
  "CombatVerticalActionPlane","CombatSkillLoadout","CombatEquipmentStatus",
  "CombatMusicPlayer"])
  assert.ok(page.includes(feature),feature);
 assert.match(page,/disabled=\{!ready\|\|karmaPoints<=0/);
 assert.match(page,/kind:"COMMAND_SUMMON",summonId:summon.id,order:"ATTACK"/);
 assert.match(page,/value=\{selectedAttackTargetId\} disabled=\{!secondaryTargetSupported\}/);
 assert.match(page,/temporalDodgeMoves&&remainingClockPa<2/);
 assert.match(page,/if\(sequence===snapshotSequence\.current\)/);
});

test("private PvP timeline never lets spectators or the opposing owner act",()=>{
 const snapshot=newCombatState(fighter("A",0),fighter("B",.5));
 const data={
  mode:"EXPERIMENTAL_V2",state:snapshot,
  timeline:{tick:101,round:2,waitingFor:["PLAYER","NPC"],
   pa:{PLAYER:{used:0,limit:2},NPC:{used:1,limit:2}},running:[]},
 };
 assert.deepEqual(projectTimelineToV1({...data,viewerSide:"SPECTATOR"}).canMove,
  {PLAYER:false,NPC:false});
 assert.deepEqual(projectTimelineToV1({...data,viewerSide:"PLAYER"}).canMove,
  {PLAYER:true,NPC:false});
 assert.deepEqual(projectTimelineToV1({...data,viewerSide:"NPC"}).canMove,
  {PLAYER:false,NPC:true});
});

test("unsupported V1 command kinds are never silently converted to fake effects",()=>{
 assert.deepEqual(parseExperimentalV2Command(
  v1IntentToTimeline({kind:"BOOST_KARMA",
   allocation:{strength:1},requestId:"audit-karma-001"})),
  {kind:"BOOST_KARMA",allocation:{strength:1},requestId:"audit-karma-001"});
 assert.deepEqual(parseExperimentalV2Command({kind:"COMMAND_SUMMON",
  summonId:"pet",order:"ACT"}),{kind:"COMMAND_SUMMON",summonId:"pet",order:"ACT"});
 assert.equal(parseExperimentalV2Command({kind:"ATTACK",
  attackType:"BLUNT",attackSource:"FIST_RIGHT",
  trajectory:[{x:0,y:0},{x:1,y:1}],targetSummonId:"pet"}).targetSummonId,"pet");
 const shot={kind:"ATTACK",attackType:"BLUNT",attackSource:"FIST_RIGHT",
  rangedPhysical:true,trajectory:[{x:0,y:0},{x:1,y:1}],targetSummonId:"pet"};
 assert.deepEqual(parseExperimentalV2Command(shot),shot);
 assert.throws(()=>parseExperimentalV2Command({...shot,targetConstructionId:"mirror"}),/V2|autorizada/);
});


test("V1 skill catalog stays visible, but only authenticated clock skills can be executed",()=>{
 const snapshot=newCombatState(fighter("A",0),fighter("B",.5));
 const response={mode:"EXPERIMENTAL_V2",viewerSide:"PLAYER",state:snapshot,
  timeline:{tick:0,round:1,waitingFor:["PLAYER"],
   pa:{PLAYER:{used:0,limit:3},NPC:{used:0,limit:3}},running:[]}};
 const got=projectTimelineToV1({...response,
  skills:[{id:7,name:"Golpe del juicio"},{id:9,name:"Pasiva de apoyo"}]});
 assert.deepEqual(got.supportedSkillIds,[7,9]);
 const post=projectTimelineToV1(response);
 assert.equal(post.supportedSkillIds,undefined,
  "a POST has no skill roster; the V1 client retains the previously authenticated GET catalog");
 const loadout=source("app/combat/[id]/CombatSkillLoadout.tsx");
 assert.match(loadout,/const unsupportedInTimeline=temporal&&temporalSupportedSkillIds\?\.includes\(skill\.id\)!==true/);
 assert.match(loadout,/const blocked=unsupportedInTimeline\|\|/);
 assert.match(loadout,/Pendiente de integración al reloj/);
 assert.match(loadout,/disabled=\{unsupportedInTimeline\}/);
 const page=source("app/combat/[id]/CombatEncounter.tsx");
 assert.match(page,/supportedSkillIds:nextView\.supportedSkillIds\?\?v\?\.supportedSkillIds/);
 assert.match(page,/temporalSupportedSkillIds=\{view\?\.supportedSkillIds\}/);
});
