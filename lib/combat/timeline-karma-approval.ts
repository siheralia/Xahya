/**
 * Approval of a V1 karma boost for a scheduled action.
 * This is a pure, server-only computation. Neither the browser nor the
 * timeline decides stat deltas. The real wallet is debited only after the
 * event completes, inside the same locked CombatSession transaction.
 */
import {validateKarmaBoostAllocation} from "./karma-boost.ts";
import {getEffectiveCombatCharacterStats} from "../stats/effective.ts";
import {calculateConfiguredDerivedStats} from "../stats/engine.ts";
import {readStatisticsCatalog,CORE_BASIC_STAT_KEYS} from "../stats/dynamic.ts";
import {readMechanics} from "../stats/mechanics.ts";

export type ApprovedTemporalKarma={
 requestId:string;allocation:Record<string,number>;
 cost:number;deltas:Record<string,number>;
};
export async function approveTemporalKarma(
 characterId:number,requestId:string,rawAllocation:Record<string,number>,
 tx:unknown,prior:Record<string,number>={},
):Promise<ApprovedTemporalKarma>{
 if(!Number.isSafeInteger(characterId)||characterId<1||
   !/^[a-zA-Z0-9:_-]{12,100}$/.test(requestId))
   throw new Error("Solicitud temporal de karma inválida.");
 const catalog=await readStatisticsCatalog(tx as never);
 const allowed=new Set([...CORE_BASIC_STAT_KEYS].filter(key=>
   !catalog.some(entry=>entry.key===key&&entry.active===false)));
 for(const entry of catalog)
   if(entry.kind==="basic"&&entry.active!==false)allowed.add(entry.key);
 const {allocation,cost}=validateKarmaBoostAllocation(rawAllocation,allowed);
 const calculated=await getEffectiveCombatCharacterStats(characterId,tx as never);
 if(!calculated)throw new Error("No hay estadísticas para aumentar.");
 const beforeBase={...calculated.effectiveStats};
 for(const [key,value] of Object.entries(prior)){
   if(!allowed.has(key)||!Number.isSafeInteger(value)||value<0)
     throw new Error("Historial de karma inválido.");
   beforeBase[key]=(beforeBase[key]??0)+value;
 }
 const afterBase={...beforeBase};
 for(const [key,value] of Object.entries(allocation))
   afterBase[key]=(afterBase[key]??0)+value;
 const [before,after,settings]=await Promise.all([
   calculateConfiguredDerivedStats(beforeBase as never,tx as never),
   calculateConfiguredDerivedStats(afterBase as never,tx as never),
   readMechanics(tx as never),
 ]);
 const scale=(key:string)=>{
   const factor=calculated.derivedStatMultipliers[key]??1;
   return Number.isFinite(factor)?factor:1;
 };
 const deltas:Record<string,number>={};
 for(const key of ["strength","agility","constitution","luck"]){
   const delta=(afterBase[key]??0)-(beforeBase[key]??0);
   if(delta)deltas[key]=delta;
 }
 for(const key of ["physicalAttack","magicAttack","physicalDefense",
   "magicDefense","precision","dodge","critical","race","maxHp"]){
   const delta=(Number(after[key]??0)-Number(before[key]??0))*scale(key);
   if(!Number.isFinite(delta))throw new Error("Delta de karma inválido: "+key);
   if(delta)deltas[key]=delta;
 }
 const mana=(Number(after.maxMana??0)-Number(before.maxMana??0))*scale("maxMana");
 if(!Number.isFinite(mana))throw new Error("Maná derivado inválido.");
 if(mana)deltas.manaMax=mana;
 const speedKey=settings.combatSpeed;
 const oldSpeed=beforeBase[speedKey]??before[speedKey];
 const newSpeed=afterBase[speedKey]??after[speedKey];
 if(Number.isFinite(oldSpeed)&&Number.isFinite(newSpeed)&&newSpeed!==oldSpeed)
   deltas.speedValue=(newSpeed-oldSpeed)*
     (speedKey in beforeBase?1:scale(speedKey));
 for(const [key,value] of Object.entries(deltas))
   if(!Number.isFinite(value))
     throw new Error("Delta no finito de karma: "+key);
 return {requestId,allocation,cost,deltas};
}
