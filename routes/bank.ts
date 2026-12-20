import {getIslandPaymentProof} from '../server/island-payment-proof.js';
import {islandHandoverContext} from '../lib/island-handover.js';
import {refundVerificationContext,validateRefundTrade} from '../lib/island-refunds.js';
import {classifyTrade} from '../lib/trades.js';
import {findLoanRecord,allLoanRecords} from '../lib/funding-lifecycle.js';
import {tradeLoanEligible} from '../lib/collateral-trade.js';
import {createServer} from '../server/context.js';
import {applyAction,role} from '../lib/operations.js';
import {marketQuote} from './market.ts';
import {verifyClaimedTradeDescription} from '../lib/loan-trade.js';
import TB from '../lib/engine.js';
import {automaticFactionVerification,automaticFactionFor,recordAutomaticFactionVerification} from '../lib/faction-verification.js';
// Prepare/claim, API verification and recording share one revision-checked save.
// A failed match leaves the original trade attempt available for its borrower.
function linkExistingTrade(state,actor,input,ongoing){
 const loan=findLoanRecord(state,input.loanId),intent=loan?.collateralTrade;
 TB.need(tradeLoanEligible(state,loan,actor)&&intent&&intent.intentId===input.intentId&&intent.reference===input.reference&&intent.reference===loan.reference&&
  ['prepared','claimed'].includes(intent.status)&&!intent.uiTradeId&&!loan.tradeFlow&&!intent.cancellationRequired&&!intent.reportedAfterFunding&&!intent.fundsReturnReconciled,'Open the current unlinked trade setup for your approved application.');
 TB.need(state.staff.some(p=>p.id===intent.recipientId&&!p.disabled&&['owner','vault','staff'].includes(p.role)),'The receiving lender is unavailable for this trade.');
 const loanId=loan.id,recipientId=intent.recipientId;
 let next=state,intentId=intent.intentId;
 if(intent.status==='prepared'){
  next=applyAction(next,actor,'prepareCollateralTrade',{loanId,recipientId});
  intentId=findLoanRecord(next,loanId).collateralTrade.intentId;
  next=applyAction(next,actor,'claimCollateralTrade',{loanId,intentId});
 }
 const observation={loanId,intentId,reference:loan.reference,uiTradeId:input.uiTradeId};
 const apiId=verifyClaimedTradeDescription(next,actor,observation,ongoing);
 // Torn uses separate IDs for the browser and API. A reused description across
 // open trades cannot uniquely identify the page the borrower observed.
 TB.need(ongoing.filter(trade=>trade?.completed_at===null&&trade.description===loan.reference).length===1,'Multiple ongoing trades use this loan reference. Check the open trades before linking.');
 for(const records of [next,...(next.recordArchives||[]).map(entry=>entry.records||{})]){
  TB.need(!allLoanRecords(records).some(other=>other.id!==loanId&&[other.collateralTrade?.verifiedApiTradeId,other.tradeFlow?.apiTradeId].some(id=>String(id)===apiId)),'This Torn trade is linked to another application.');
 }
 next=applyAction(next,actor,'recordCollateralTrade',observation);
 findLoanRecord(next,loanId).collateralTrade.verifiedApiTradeId=apiId;
 return next;
}
export function route(env){
const server=createServer(env);
const {body,identity,loadState,saveState,response,view,reviewDueToday,rateLimit,ownKey,torn,database}=server;
async function cachedFaction(state,targetId,profile=null,application=null){
 if(!profile){const target=await database().prepare('SELECT profile FROM identities WHERE torn_id=?').bind(targetId).first();profile=target?JSON.parse(target.profile):{};}
 const owner=targetId==='3542697'?{profile:JSON.stringify(profile)}:await database().prepare('SELECT profile FROM identities WHERE torn_id=?').bind('3542697').first();
 const ownerProfile=owner?JSON.parse(owner.profile):{};
 const saved=automaticFactionFor(state,application||{borrowerId:targetId},automaticFactionVerification(targetId,profile,ownerProfile));
 // A newer target check can carry an older owner comparison. Retain its actual
 // profile-check time, then compare those target facts with today's owner cache.
 return automaticFactionVerification(targetId,saved?{id:targetId,faction_id:saved.factionId,checkedAt:saved.checkedAt}:profile,ownerProfile);
}
async function withOwnFaction(state,u){
 const automatic=await cachedFaction(state,u.torn_id,u.profile);
 if(state.borrowers?.[u.torn_id]?.memberProgramMode==='auto')recordAutomaticFactionVerification(state,automatic);
 return {...u,profile:{...u.profile,factionVerification:{version:1,automatic}}};
}

async function GET(req:Request){try{const u=await identity(req);const s=await reviewDueToday();return response(view(s,await withOwnFaction(s,u)));}catch(e:any){return response({error:e.message},e.status||400);}}
async function POST(req:Request){try{const u=await identity(req),a=await body(req);await rateLimit(u.platformId+':actions',60);const s=await loadState();if(typeof a.requestId!=='string'||a.requestId.length>80)throw Error('Request identifier missing.');if(s.processedRequests?.includes(u.torn_id+':'+a.requestId))return response(view(s,await withOwnFaction(s,u)));if(a.revision!==s.revision)return response({error:'The bank changed. Refresh before saving your decision.'},409);if(a.action==='apply'&&role(s,u.torn_id)==='borrower'){a.payload.borrowerId=u.torn_id;a.payload.name=u.name;}
 let verifiedTradeId,ongoingTrades;
 const linkExisting=a.action==='linkExistingTrade';
 if(linkExisting||a.action==='recordCollateralTrade'&&a.payload?.verifyDescription===true){
  if(linkExisting)TB.need(findLoanRecord(s,a.payload?.loanId)?.borrowerId===u.torn_id,'Only the borrower can link this trade.');
  const {key}=a.payload;
  await ownKey(key,u.torn_id);
  const {trades}=await torn(key,'user/trades?cat=ongoing&timestamp='+Date.now());
  if(linkExisting)ongoingTrades=trades;
  else verifiedTradeId=verifyClaimedTradeDescription(s,u.torn_id,a.payload,trades);
 }
 let verified=null;
 if(a.action==='islands'&&a.payload?.op==='reviewDispute'&&role(s,u.torn_id)==='owner'){
  const property=s.islands?.inventory.find(item=>item.id===a.payload.id&&item.owner===u.torn_id);
  const dispute=property&&s.islands.contracts.find(item=>item.id===property.id)?.disputes?.find(item=>item.id===a.payload.disputeId);
  if(dispute?.status!=='open'&&dispute?.decisions.some(item=>item.round===a.payload.round))return response(view(s,await withOwnFaction(s,u)));
 }
 if(a.action==='islands'&&['verifyInitialPayment','verifyExtraPayment'].includes(a.payload?.op)){
  verified={islandPayment:await getIslandPaymentProof(server,s,u.torn_id,a.payload)};
  delete a.payload.key;
 }
 if(a.action==='islands'&&a.payload?.op==='verifyHandover'){
  const {contract,existing}=islandHandoverContext(s,u.torn_id,role(s,u.torn_id),a.payload.id,new Date().toISOString());
  if(existing)return response(view(s,await withOwnFaction(s,u)));
  const {key}=a.payload;
  delete a.payload.key;
  await rateLimit('island-handover:'+u.torn_id,6);
  await ownKey(key,u.torn_id);
  const {property}=await torn(key,'property/'+contract.id+'/property?timestamp='+Date.now());
  TB.need(String(property?.id)===contract.id,'Torn returned a different island. Check the agreement’s property ID.');
  TB.need(String(property.owner?.id)===contract.customer,'Torn does not list this agreement’s customer as the island owner.');
  TB.need(property.rented_by==null,'Torn still reports an active rental on this island.');
  verified={islandHandover:{propertyId:contract.id,customer:contract.customer,source:'Torn property lookup'}};
 }
 if(a.action==='islands'&&a.payload?.op==='verifyRefund'){
  const context=refundVerificationContext(s,u.torn_id,role(s,u.torn_id),a.payload);
  const {refund}=context;
  const lookupId=String(a.payload.tradeId??'').trim();
  TB.need(/^[1-9]\d{0,15}$/.test(lookupId),'Enter the completed Torn trade ID.');
  if(refund.status==='paid'&&[refund.receipt.tradeId,refund.receipt.lookupId].includes(lookupId))return response(view(s,await withOwnFaction(s,u)));
  const {key}=a.payload;
  delete a.payload.key;
  await rateLimit('island-refunds:'+u.torn_id,6);
  await ownKey(key,u.torn_id);
  const {trade}=await torn(key,'user/'+lookupId+'/trade');
  const proof=validateRefundTrade(trade,context,classifyTrade(trade,u.torn_id),lookupId,new Date().toISOString());
  if(!proof)return response(view(s,await withOwnFaction(s,u)));
  verified={islandRefund:proof};
 }
 if(a.action==='apply'&&role(s,u.torn_id)==='borrower'){
 const p=u.profile;const fresh=Date.now()-Date.parse(p.checkedAt)<24*60*60*1000;
 if(!fresh||!Number.isFinite(p.networth))throw Error('Refresh your verified net worth in Connections before applying.');
 verified={...p};
 a.payload.networth=p.networth;
 if(Array.isArray(a.payload.items)){
  const prices=new Map(),lookup={};
  a.payload.items=await Promise.all(a.payload.items.slice(0,30).map(async item=>{
   const id=item?.itemId;
   if(Number.isSafeInteger(id)&&id>0&&id<=999999&&!prices.has(id)&&prices.size<10){
    prices.set(id,marketQuote(id,req.url,{lookup}).catch(()=>null));
   }
   const quote=await prices.get(id);
   if(quote)return {...item,name:quote.name,reference:quote.reference,source:quote.source,checked:quote.checkedAt};
   verified.itemPricesNeedReview=true;
   return {...item,reference:0,source:'Market price needs staff review',checked:''};
  }));
 }
 }
 const currentUser=await identity(req),current=await loadState();
 TB.need(currentUser.torn_id===u.torn_id,'The connected Torn account changed. Refresh before continuing.');
 if(current.revision!==s.revision)return response({error:'The bank changed. Refresh before saving your decision.'},409);
 if(a.action==='apply'&&role(current,currentUser.torn_id)==='borrower'){
  const automatic=await cachedFaction(current,currentUser.torn_id,currentUser.profile);
  verified={...verified,factionMember:automatic.matched===true,factionVerification:{version:1,automatic}};
 }
 if(role(current,currentUser.torn_id)!=='borrower'&&['apply','editApplication'].includes(a.action)){
  const application=a.action==='editApplication'?current.applications.find(application=>application.id===a.payload?.id):null;
  const target=application?.borrowerId||(a.action==='apply'?TB.ident(a.payload?.borrowerId):null);
  if(target)verified={factionVerification:{version:1,automatic:await cachedFaction(current,target,null,application)}};
 }
 if(a.action==='memberProgram'&&a.payload?.mode==='auto'&&role(current,currentUser.torn_id)!=='borrower'){
  const target=TB.ident(a.payload.id);
  const automatic=await cachedFaction(current,target);
  TB.person(current,target);recordAutomaticFactionVerification(current,automatic);
 }
 if(verified?.factionVerification?.automatic){
  const check=verified.factionVerification.automatic;
  if(current.borrowers?.[check.borrowerId]?.memberProgramMode==='auto')recordAutomaticFactionVerification(current,check);
 }
 const next=linkExisting?linkExistingTrade(current,currentUser.torn_id,a.payload,ongoingTrades):applyAction(current,currentUser.torn_id,a.action,a.payload,TB.today(),verified);
 const savedApplication=a.action==='apply'?next.applications.at(-1):a.action==='editApplication'?next.applications.find(application=>application.id===a.payload?.id):null;
 if(savedApplication?.factionVerification?.version===1&&savedApplication.factionVerification.automatic)recordAutomaticFactionVerification(next,savedApplication.factionVerification.automatic);
 if(verifiedTradeId)findLoanRecord(next,a.payload.loanId).collateralTrade.verifiedApiTradeId=verifiedTradeId;
 next.processedRequests??=[];next.processedRequests.push(u.torn_id+':'+a.requestId);await saveState(next,current.revision);return response(view(next,await withOwnFaction(next,currentUser)));}catch(e:any){return response({error:TB.text(e.message,500)},e.status||400);}}
return { GET, POST };
}
