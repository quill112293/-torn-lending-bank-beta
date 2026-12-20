import {changeIslands,projectIslands} from './islands.js';
import {liquidationHolders} from './collateral-custody.js';
import {allLoanRecords,findLoanRecord,normalizeFundingState} from './funding-lifecycle.js';
import {factionTrust} from './faction-trust.js';
import {BANK,returnBankFunds,takeBankFunds,setBankBalance} from './bank-reserve.js';
import {activeCountField,loanCounts} from './loan-counts.js';
import {preapprovalFor} from './preapproval.js';
import {requireMemberProgram,assignMemberProgram} from './member-program.js';
import {filterHistory,enrichHistory,historyIndex} from './history.js';
import {removeRecords} from './manage.js';
import {eligibility} from './eligibility.js';
import {requirePIProposal} from './pi-collateral.js';
import TB from './engine.js';
import {reference,ensureReferences,lendingFunds,canSeeCash,automaticApproval} from './application-flow.js';
import {withdrawApplication,collateralHolders,refreshCollateralReturn} from './application-withdrawal.js';
import {prepareCollateralTrade,claimCollateralTrade,recordCollateralTrade} from './collateral-trade.js';
import {ensureExpectedCollateral} from './expected-collateral.js';
import {BANK_SERVICE_STATUSES} from './bank-status.js';
import {MANUAL_FACTION_SOURCE,profileFactionConfirmed,automaticFactionFor,validManualFactionVerification,applicationFactionConfirmed,refreshFactionReviewReason} from './faction-verification.js';
export function role(s,id){return s.staff.find(p=>p.id===id&&!p.disabled)?.role||'borrower';}
function applyFactionEvidence(state,application,input,actorId,staff,verifiedProfile,previous=null){
 const explicit=Object.hasOwn(input,'manualFactionVerified');
 if(explicit)TB.need(typeof input.manualFactionVerified==='boolean','Choose whether you manually verified faction membership.');
 if(!staff)TB.need(input.manualFactionVerified!==true,'Only bank staff can manually verify faction membership.');
 if(explicit&&staff)TB.need(['owner','vault','staff'].includes(role(state,actorId)),'Only bank staff can manually verify faction membership.');
 const profile=state.borrowers[application.borrowerId]?.memberProgramReview;
 const useProfile=application.lane==='faction'&&profileFactionConfirmed(profile,application.borrowerId);
 const supplied=verifiedProfile?.factionVerification?.automatic;
 const automatic=automaticFactionFor(state,previous||application,supplied);
 if(!staff){
  // Older trusted service callers may supply only the original membership boolean.
  // Their legacy value is preserved without manufacturing a provenance record.
  if(automatic||useProfile)application.factionVerification={version:1,...(automatic?{automatic:TB.clone(automatic)}:{})};
  else return;
 }else{
  if(!explicit&&!useProfile&&previous?.factionVerification?.version!==1)return;
  let manual=validManualFactionVerification(previous?.factionVerification?.manual,application)?TB.clone(previous.factionVerification.manual):null;
  if(explicit){
   TB.need(application.lane==='faction'||input.manualFactionVerified===false,'Manual faction verification applies only to faction applications.');
   const confirmed=input.manualFactionVerified===true;
   if((manual&&manual.confirmed!==confirmed)||(!manual&&confirmed))manual={applicationId:application.id,borrowerId:application.borrowerId,confirmed,by:actorId,at:new Date().toISOString(),source:MANUAL_FACTION_SOURCE};
  }
  application.factionVerification={version:1,...(automatic?{automatic:TB.clone(automatic)}:{}),...(manual?{manual}:{})};
 }
 if(useProfile)application.factionVerification.profile=TB.clone(profile);
 application.factionMember=applicationFactionConfirmed(application);
 refreshFactionReviewReason(application);
}
export function applyAction(input,id,action,payload,now=TB.today(),verifiedProfile=null){
 const s=normalizeFundingState(TB.clone(input));ensureExpectedCollateral(s);ensureReferences(s);s.actorId=id;s.testDate=now;s.extensionRequests??=[];s.paymentIntents??=[];s.collateral??=[];s.receipts??=[];
 const r=role(s,id),staff=r!=='borrower';
 const requireStaff=()=>TB.need(staff,'Staff permission is required.');
 const requireOwner=()=>TB.need(r==='owner','Only the owner can do this.');
 const loan=lid=>{const l=findLoanRecord(s,lid);TB.need(l&&(staff||l.borrowerId===id),'Loan is not accessible.');return l;};
 const a={...payload};if(staff&&action!=='islands')TB.refreshStrikes(s);
 if(action==='islands'){changeIslands(s,id,r,a,new Date().toISOString(),verifiedProfile?.islandPayment,verifiedProfile?.islandHandover);return s;}
 switch(action){
 case 'clearHistory':{requireOwner();TB.need(['filtered','all'].includes(a.mode),'Choose selected or all history.');TB.need(a.confirm===(a.mode==='all'?'CLEAR ALL HISTORY':'CLEAR HISTORY'),'Type the exact history confirmation.');const filters=a.filters||{};TB.need(!filters.from||!filters.to||filters.from<=filters.to,'The end date must be after the start date.');const matches=a.mode==='all'?s.audit:filterHistory(s,filters);TB.need(matches.length,'No matching history entries remain.');const ids=new Set(matches.map(e=>e.id));s.audit=s.audit.filter(e=>!ids.has(e.id));TB.log(s,'History cleared',ids.size+' entries / '+(a.mode==='all'?'all history':filters.userId?'user '+TB.text(filters.userId,20):'selected filters'));if(filters.userId)s.audit.at(-1).subjectIds=[TB.text(filters.userId,20)];break;}
 case 'adjustLoanCounts': {
  requireStaff();
  const target=TB.ident(a.id);
  const member=s.borrowers[target];
  TB.need(member,'Select an existing bank member.');
  const reason=TB.text(a.reason,500);
  TB.need(reason,'Enter a reason for the loan count adjustment.');
  const isTest=member.testParticipant===true;
  const counts=loanCounts(s,target,isTest);
  const before={completed:member.completed??0,active:counts.active};
  TB.need(Number.isSafeInteger(a.completed)&&a.completed>=0,'Enter a non-negative whole number of completed loans.');
  TB.need(Number.isSafeInteger(a.active)&&a.active>=counts.recordedActive,'Active loans cannot be fewer than the recorded active loans.');
  member.completed=a.completed;
  if(member.memberProgram==='faction')member.trust=factionTrust({...member,trust:null},s.rules);
  member[activeCountField(isTest)]=a.active-counts.recordedActive;
  TB.log(s,'Loan counts adjusted',target+' / completed '+before.completed+' → '+a.completed+' / active '+before.active+' → '+a.active+' / '+reason);
  s.audit.at(-1).subjectIds=[target];
  s.audit.at(-1).loanCountChanges={before,after:{completed:a.completed,active:a.active},isTest};
  break;
 }
 case 'saveMyProfile': {
  const details={};
  for(const [key,max] of [['preferredName',60],['discord',80],['notes',500]]){
   TB.need(a[key]==null||typeof a[key]==='string','Enter profile details as text.');
   details[key]=TB.text(a[key],max);
  }
  TB.person(s,id).profileDetails=details;
  break;
 }
 case 'memberProgram':{requireStaff();assignMemberProgram(s,a.id,a.lane,a.reason,a.mode);break;}
 case 'userStatus':{requireOwner();const target=TB.ident(a.id),p=TB.person(s,target),before={testParticipant:!!p.testParticipant,piRto:!!p.piRto,oilEligible:!!p.oilEligible,assignedTiers:TB.clone(p.assignedTiers||{})};TB.need(TB.text(a.reason),'Record why these statuses apply.');const tiers={};for(const lane of ['faction','external']){const v=a.assignedTiers?.[lane];if(v!==null&&v!==undefined&&v!==''){TB.need(Number.isInteger(v)&&v>=0&&v<s.rules[lane].length,'Choose a valid '+lane+' level.');tiers[lane]=v;}}TB.need(tiers.external!==4||a.piRto===true,'VIP-PI requires Private Island status.');p.assignedTiers=tiers;p.piRto=a.piRto===true;p.oilEligible=a.oilEligible===true;p.testParticipant=a.testParticipant===true;p.statusNote=TB.text(a.reason,500);p.statusUpdated={by:id,at:new Date().toISOString()};TB.log(s,'User statuses updated',target+' / '+p.statusNote);s.audit.at(-1).statusChanges={before,after:{testParticipant:p.testParticipant,piRto:p.piRto,oilEligible:p.oilEligible,assignedTiers:TB.clone(p.assignedTiers)}};break;}
 case 'testParticipant':{requireOwner();const target=TB.ident(a.id);TB.need(TB.text(a.reason),'Record a reason for changing test status.');TB.person(s,target).testParticipant=!!a.enabled;TB.log(s,'Test participant status',target+' / '+(a.enabled?'TEST':'LIVE')+' / '+TB.text(a.reason,300));break;}
 case 'markTestRecord':{requireOwner();const app=s.applications.find(x=>x.id===a.id);TB.need(app,'Select an application.');TB.need(app.status==='pending','Only unapproved applications can be relabelled.');TB.need(TB.text(a.reason),'Record why this is a test.');app.isTest=true;TB.log(s,'Application marked TEST',app.reference+' / '+TB.text(a.reason,300));break;}
 case 'removeRecords':{requireOwner();TB.need(a.confirm==='REMOVE '+a.id,'Type the exact removal confirmation.');TB.need(TB.text(a.reason),'Record a removal reason.');removeRecords(s,a.kind,a.id,a.reason);break;}
 case 'resetBank':{requireOwner();TB.need(!s.islands||a.resetIslands===true,'Confirm the island records reset.');TB.need(a.confirm==='1234','Enter the correct 4-digit reset passcode.');const clean=TB.newState();clean.revision=s.revision;clean.processedRequests=s.processedRequests||[];clean.actorId=id;clean.testDate=now;clean.lastDueReview=now;clean.extensionRequests=[];clean.paymentIntents=[];clean.collateral=[];clean.receipts=[];TB.log(clean,'Bank records reset','Owner confirmed a fresh bank.');return clean;}
 case 'startApplication': {TB.need(s.bankOnline,'The bank is offline. New applications are paused.');s.applicationDrafts??=[];const kind=a.kind==='exception'?'exception':'standard';const isTest=TB.person(s,id).testParticipant===true||r==='owner'&&a.isTest===true;if(!s.applicationDrafts.some(d=>d.borrowerId===id&&!!d.isTest===isTest&&(d.kind||'standard')===kind)){s.applicationDrafts.push({isTest,kind,id:TB.uid('APP'),reference:reference(),borrowerId:id,created:new Date().toISOString()});}break;}
 case 'applicationNote': {const app=s.applications.find(x=>x.id===a.id);TB.need(app&&(staff||app.borrowerId===id),'Application is not accessible.');const note=TB.text(a.note,1000);TB.need(note,'Enter a note.');app.notes??=[];app.notes.push({id:TB.uid('NOTE'),by:id,at:new Date().toISOString(),text:note});TB.log(s,'Application note added',app.reference);break;}
 case 'withdrawApplication':withdrawApplication(s,id,a.id);break;
 case 'prepareCollateralTrade':prepareCollateralTrade(s,id,a);break;
 case 'claimCollateralTrade':claimCollateralTrade(s,id,a);break;
 case 'recordCollateralTrade':recordCollateralTrade(s,id,a);break;
 case 'allocation': {requireOwner();const p=s.staff.find(p=>p.id===a.id&&!p.disabled);TB.need(p,'Select active staff.');p.lendingAllocation=TB.money(a.amount);TB.log(s,'Public lending allocation updated',p.id);break;}
 case 'apply': {TB.need(s.bankOnline,'The bank is offline. New applications are paused.');a.lane=requireMemberProgram(s,staff?a.borrowerId:id,a.lane);if(!staff){const e=eligibility(s,id,a.lane==='faction'?'faction':'external');TB.need(e.allowed[Number(a.tier)]===true&&Number(a.tier)===e.assignedTier,'Your recorded loan history does not qualify for this level. Ask the lender to review your eligibility.');a.completed=e.completed;a.piRto=e.piRto;}const kind=a.kind==='exception'?'exception':'standard';const draft=(s.applicationDrafts||[]).find(d=>d.borrowerId===id&&d.id===a.id);TB.need(!draft||(draft.kind||'standard')===kind,'Open a new application for this request type.');
 const app=TB.normalizeApp({...a,borrowerId:staff?a.borrowerId:id,...(!staff?{created:new Date().toISOString()}:{})},null,s.rules);requirePIProposal(s,app);app.kind=kind;app.isTest=TB.person(s,app.borrowerId).testParticipant===true||r==='owner'&&a.isTest===true;app.reference=draft?.reference||reference();app.notes=[];app.originalRequested=app.requested;
 if(!staff){TB.need(verifiedProfile&&Number.isFinite(verifiedProfile.networth)&&verifiedProfile.networth>0,'Refresh your verified net worth in Connections before applying.');app.preapproval=preapprovalFor(s,id,verifiedProfile);TB.need(app.requested>0,'Enter the requested amount.');TB.need(kind==='exception'?app.requested>app.preapproval.maximum:app.requested<=app.preapproval.maximum,kind==='exception'?'Enter an amount above your prequalified limit.':'Use the separate application to request more than your limit.');app.itemPricesNeedReview=verifiedProfile.itemPricesNeedReview===true;app.networth=verifiedProfile.networth;app.evidence='Torn API net worth · '+verifiedProfile.checkedAt;app.factionMember=verifiedProfile.factionMember===true;const e=eligibility(s,id,app.lane);app.oilEligible=e.oilEligible;app.ownerAssignedTier=e.manual;TB.person(s,id).verifiedNetworth={amount:verifiedProfile.networth,checkedAt:verifiedProfile.checkedAt};app.open=loanCounts(s,id,app.isTest).open;}
 applyFactionEvidence(s,app,a,id,staff,verifiedProfile);TB.need(!s.applications.some(x=>x.id===app.id),'Application already exists.');s.applications.push(app);TB.person(s,app.borrowerId);TB.log(s,'Application submitted',app.reference);automaticApproval(s,app,!staff&&!!verifiedProfile,a.acceptPreapproval===true);s.applicationDrafts=(s.applicationDrafts||[]).filter(d=>d.id!==app.id);break;}
 case 'editApplication': {requireStaff();const old=s.applications.find(x=>x.id===a.id);TB.need(old?.status==='pending','Only pending applications can be revised.');const lane=requireMemberProgram(s,old.borrowerId,a.application?.lane);const app=TB.normalizeApp({...a.application,lane,id:old.id,borrowerId:old.borrowerId,created:old.created},old,s.rules);requirePIProposal(s,app);applyFactionEvidence(s,app,a.application,id,staff,verifiedProfile,old);old.revisions??=[];old.revisions.push({at:new Date().toISOString(),by:id,application:TB.clone({...old,revisions:undefined})});if(app.note!==old.note){old.notes??=[];old.notes.push({id:TB.uid('NOTE'),by:id,at:new Date().toISOString(),text:app.note});app.note=old.note;}if(!app.paymentBased){delete old.paymentBased;delete old.paymentCount;delete old.finalPayment;}Object.assign(old,app);refreshFactionReviewReason(old);old.preapproval??={...TB.preapproval(old,s.rules),at:new Date().toISOString()};TB.log(s,'Application evidence reviewed',old.id);break;}
 case 'approveCollateralShortfall':throw Error('Update your script and review the shortfall in Confirm loan funds added on the linked Torn trade.');
 case 'approve':{requireStaff();TB.need(!Object.hasOwn(a,'collateralMinimum'),'Approve the application with its original terms. Review any shortfall in Confirm loan funds added on the linked Torn trade.');TB.need(s.bankOnline,'The bank is offline. New lending is paused.');const app=s.applications.find(x=>x.id===a.id);if(app?.status==='pending'){requireMemberProgram(s,app.borrowerId,app.lane);requirePIProposal(s,app);}const l=TB.approve(s,a.id,a.amount,a.reason,a.checks);l.reference=app.reference;l.collateralRequired=TB.collateralRequired(app,l.principal,s.rules);l.collateralConfirmed=false;break;}
 case 'deny':requireStaff();TB.deny(s,a.id,a.reason);break;
 case 'confirmTerms':case 'fund':case 'piCollateral':throw Error('Use the strict trade-page menu to verify collateral, confirm terms and funds, and verify the completed transfer. Separate verification and disbursement are disabled.');
 case 'investmentEnd':{
  const l=loan(a.id);
  TB.need(l.status==='active'&&l.product==='bank'&&l.investmentDays,'Choose a funded bank investment awaiting its actual end date.');
  TB.need(id===l.borrowerId||id===l.issuer||r==='owner','Only this borrower, receiving lender or owner can record the investment end.');
  TB.need(!l.investmentEnd,'The actual investment end date is already recorded.');
  const end=TB.day(a.end);
  TB.need(end>=TB.day(l.fundedOn||l.start)&&end<=TB.day(now)+l.investmentDays,'Use the end date shown by Torn for an investment started after funding, on or before today.');
  l.investmentEnd={date:a.end,recordedOn:now,by:id,planned:l.maturity};
  l.maturity=a.end;
  if(l.maturity<now)s.lastDueReview=null;
  TB.log(s,'Investment end recorded',l.id+' / '+a.end);
  break;
 }
 case 'startDate':{requireStaff();const l=loan(a.id);TB.need(!l.tradeFlow?.reservedBy,'Loan funds are committed to a trade. Remove the funds and reset its review before changing these terms.');TB.need(l.status==='approved','Dates cannot be changed after disbursement.');const n=TB.day(a.start);if(l.product==='bank'&&!l.investmentDays)TB.need(a.start<l.maturity&&TB.day(l.maturity)-n<=90,'The start must be within the 90 days before the investment ends.');TB.shiftLoanStart(l,a.start);delete l.borrowerConfirmed;TB.log(s,'Unfunded start date changed',l.id+' / terms require reconfirmation');break;}

 case 'paymentIntent':{const l=loan(a.id);TB.need(l.status==='active','Loan is not active.');const amount=TB.money(a.amount);TB.need(amount>0,'Enter the expected cash payment.');TB.need(s.staff.some(p=>p.id===a.recipient&&!p.disabled),'Select an active recipient.');s.paymentIntents.push({id:TB.uid('INTENT'),loanId:l.id,borrowerId:l.borrowerId,recipient:a.recipient,amount,tradeId:TB.text(a.tradeId,20),created:now,status:'pending'});TB.log(s,'Payment expected',l.id+' / '+amount);break;}
 case 'payment':{requireStaff();const l=loan(a.id);let intent;
  if(a.intentId){intent=s.paymentIntents.find(p=>p.id===a.intentId);TB.need(intent?.status==='pending'&&intent.loanId===l.id&&intent.borrowerId===l.borrowerId,'Choose a pending payment request for this loan.');TB.need(intent.recipient===a.recipient,'Use the receiving lender named on the payment request.');}
  const p=TB.submitPayment(s,a.id,a);if(intent){p.intentId=intent.id;intent.paymentId=p.id;intent.status='review';}break;}

 case 'assignReceipt':{requireStaff();const receipt=s.receipts.find(x=>x.id===a.id);TB.need(receipt?.status==='review'&&!receipt.paymentId,'Choose an unassigned receipt.');const l=loan(a.loanId);TB.need(l.borrowerId===receipt.borrower,'The loan must belong to the trade sender.');TB.need(!receipt.outgoing,'A two-way cash trade requires separate manual reconciliation.');const p=TB.submitPayment(s,l.id,{cash:receipt.cash,hasItems:receipt.hasItems,itemReference:0,itemDescription:JSON.stringify(receipt.items),reference:receipt.reference,recipient:receipt.recipient,date:receipt.date});p.source='Verified Torn API trade / manual assignment';receipt.paymentId=p.id;receipt.reason='Assigned for lender review';TB.log(s,'Trade assigned to loan',receipt.reference+' / '+l.id);break;}

 case 'collateral':{
  requireStaff();const l=loan(a.id),reference=TB.text(a.reference,a.event==='liquidated'?150:200),description=TB.text(a.description,1000);
  TB.need(['released','liquidated'].includes(a.event),'New collateral is recorded only after completed-transfer verification in the trade-page menu.');
  TB.need(reference&&description,'Record the assets and completed receipt reference.');
  TB.need(s.staff.some(p=>p.id===a.holder),'Select the actual holder.');
  const entry={id:TB.uid('COL'),loanId:l.id,borrowerId:l.borrowerId,event:a.event,holder:a.holder,description,reference,date:now,by:id};
  if(a.event==='released'){
   TB.need(l.status==='repaid'||l.status==='withdrawn','Collateral release requires a fully repaid loan or a withdrawn request.');
   if(l.status==='withdrawn'||s.collateral.some(c=>c.loanId===l.id&&c.wholeHolding)){
    const holders=collateralHolders(s,l);
    TB.need(holders.includes(a.holder)||holders.includes(''),'There is no outstanding collateral recorded with this holder.');
   }
  }else{
   TB.need(l.status!=='withdrawn','Collateral for a withdrawn request must be returned to the borrower.');
   const holders=liquidationHolders(s,l);
   TB.need(holders.includes(a.holder)||holders.includes(''),'Liquidation requires outstanding collateral at the seven-day final-payment cutoff.');
   TB.need(!s.collateral.some(c=>c.reference===reference),'This collateral receipt has already been recorded.');
   const proceeds=TB.money(a.proceeds,'Cash proceeds applied to this loan');
   TB.need(proceeds<=Math.ceil(TB.balance(l,now).total),'Enter only the portion of the proceeds owed on this loan.');
   if(proceeds){
    const payment=TB.submitPayment(s,l.id,{date:now,cash:proceeds,reference,recipient:a.holder});
    payment.source='Collateral liquidation proceeds';entry.paymentId=payment.id;
   }
   entry.wholeHolding=a.wholeHolding===true;entry.proceeds=proceeds;
  }
  s.collateral.push(entry);refreshCollateralReturn(s,l);
  if(l.status==='withdrawn'&&a.event==='released'&&!l.collateralReturnRequired)l.collateralReturned={by:id,at:new Date().toISOString(),date:now,reference};
  TB.log(s,'Collateral custody recorded',l.id+' / '+a.event);
  break;
 }
 case 'acceptPayment':{requireStaff();TB.acceptPayment(s,a.id);const p=s.pendingPayments.find(p=>p.id===a.id),intent=s.paymentIntents.find(i=>i.paymentId===a.id||i.id===p?.intentId);if(intent)intent.status='received';break;}
 case 'rejectPayment':{requireStaff();const p=s.pendingPayments.find(p=>p.id===a.id);TB.need(p?.status==='pending','Payment is not pending.');TB.need(TB.text(a.reason),'Enter a reason.');p.status='rejected';p.reason=TB.text(a.reason,500);const intent=s.paymentIntents.find(i=>i.paymentId===p.id||i.id===p.intentId);if(intent){intent.status='pending';delete intent.paymentId;}TB.log(s,'Payment review rejected',p.id+' / '+p.reason);break;}
 case 'itemValuation':{requireStaff();const p=s.pendingPayments.find(p=>p.id===a.id);TB.need(p?.status==='pending'&&p.hasItems,'Select an item payment awaiting review.');p.itemReference=TB.money(a.referenceValue);p.itemDescription=TB.text(a.description,500);p.valuationSource=TB.text(a.source,300);TB.need(p.valuationSource,'Record the price source and time.');TB.log(s,'Item payment valued',p.id);break;}
 case 'requestExtension':{const l=loan(a.id);TB.need(l.status==='active','Loan is not active.');TB.need(!l.investmentDays||l.investmentEnd,'Enter the actual investment end date before requesting an extension.');TB.day(a.until);TB.need(TB.text(a.reason),'Enter a reason.');s.extensionRequests.push({id:TB.uid('REQ'),loanId:l.id,borrowerId:l.borrowerId,originalDue:a.originalDue,until:a.until,reason:TB.text(a.reason,500),status:'pending',created:now});TB.log(s,'Extension requested',l.id);break;}
 case 'extension':requireStaff();loan(a.id);TB.extend(s,a.id,a.originalDue,a.until,a.reason);break;
 case 'extensionDecision':{requireStaff();const e=s.extensionRequests.find(e=>e.id===a.id);TB.need(e?.status==='pending','Request is not pending.');if(a.approve)TB.extend(s,e.loanId,e.originalDue,e.until,a.reason||e.reason);e.status=a.approve?'approved':'denied';e.reviewedBy=id;e.reviewReason=TB.text(a.reason,500);TB.log(s,'Extension decision',e.id+' / '+e.status);break;}
 case 'addStaff':requireOwner();TB.addStaff(s,a);break;
 case 'teamRole':{requireOwner();const p=s.staff.find(p=>p.id===a.id);TB.need(p&&p.role!=='owner','Owner role cannot be changed.');TB.need(['staff','vault','disabled'].includes(a.role),'Invalid role.');TB.need(!s.staff.some(x=>x.parent===p.id&&!x.disabled),'Reassign this person’s staff before changing their role.');TB.need(!s.transfers.some(t=>t.status==='pending'&&(t.from===p.id||t.to===p.id)),'Complete pending transfers first.');if(a.role==='disabled')TB.need(TB.cash(s,p.id)===0,'Return all bank cash before disabling this member.');if(a.role==='staff'){TB.need(TB.cash(s,p.id)<=s.rules.staffCap,'Reduce cash held before changing to staff.');TB.need(s.staff.some(x=>x.id===a.parent&&x.role==='vault'&&!x.disabled),'Select an active vault lender.');}if(a.role==='vault')TB.need(TB.cash(s,p.id)<=s.rules.vaultCap,'Reduce cash held before changing to vault lender.');p.disabled=a.role==='disabled';if(p.disabled&&s.islands)delete s.islands.access[p.id];if(!p.disabled){p.role=a.role;p.parent=a.role==='staff'?a.parent:'3542697';}p.available=false;TB.log(s,'Team role changed',p.id+' / '+a.role);break;}
 case 'availability':requireStaff();if(!a.available)returnBankFunds(s,{amount:TB.cash(s,id),endShift:true,reference:'End shift — returned to bank reserve'});TB.actor(s).available=!!a.available;TB.actor(s).statusChangedAt=new Date().toISOString();TB.log(s,'Availability changed',a.available?'Available':'Unavailable');break;
 case 'bankStatus':{
  TB.requireRole(s,['owner','vault']);
  const status=a.status??(typeof a.online==='boolean'?(a.online?'online':'offline'):null);
  TB.need(typeof status==='string'&&Object.hasOwn(BANK_SERVICE_STATUSES,status),'Choose Online, Awaiting restock or Offline.');
  s.bankOnline=status!=='offline';s.bankRestocking=status==='restocking';
  TB.log(s,'Bank service status',BANK_SERVICE_STATUSES[status].controlLabel);break;
 }
 case 'topup':requireOwner();TB.topup(s,a.amount,a.reference);break;
 case 'transfer':requireStaff();if(a.to===BANK)returnBankFunds(s,{amount:a.amount,endShift:!!a.endShift,reference:a.reference||'Transfer to bank reserve'});else TB.requestTransfer(s,a.to,a.amount,!!a.endShift);break;
 case 'takeBankFunds':takeBankFunds(s,a);break;
 case 'setBankBalance':setBankBalance(s,a);break;
 case 'confirmTransfer':requireStaff();TB.confirmTransfer(s,a.id,a.reference);break;
 case 'cancelTransfer':{requireStaff();const t=s.transfers.find(t=>t.id===a.id);TB.need(t?.status==='pending'&&(t.from===id||r==='owner'),'Only sender or owner can cancel a pending transfer.');t.status='cancelled';TB.log(s,'Transfer cancelled',t.id);break;}
 case 'ban':requireStaff();TB.ban(s,a.borrowerId,a.reason);break;
 case 'lift':requireOwner();TB.lift(s,a.borrowerId,a.flagId,a.reason);break;
 case 'rules':requireOwner();s.rules=TB.validateRules(a.rules);s.rules.version=input.rules.version+1;TB.log(s,'Program rules updated','New applications use revision '+s.rules.version+'. Existing loans retain their agreed rules.');break;
 case 'loanPolicy':{requireOwner();const l=loan(a.id);TB.need(!l.tradeFlow?.reservedBy,'Loan funds are committed to a trade. Remove the funds and reset its review before changing these terms.');TB.need(a.mode==='maturity','Final-payment late interest begins the day after the agreed maturity.');TB.need(TB.text(a.reason),'Record why this policy applies to this loan.');l.rules.maturityLateMode=a.mode;TB.log(s,'Loan maturity policy confirmed',l.id+' / '+a.mode+' / '+a.reason);break;}
 case 'refresh':requireStaff();break;
 default:throw Error('Unknown action.');
 }
 if(staff)TB.refreshStrikes(s);
 return s;
}
export function project(s,id,asof=TB.today()){const r=role(s,id);const x=normalizeFundingState(TB.clone(s));x.rules=TB.withLoanLimits(x.rules);const historyLinks=historyIndex(s);x.audit=x.audit.map(e=>enrichHistory(s,e,historyLinks));delete x.removedReferences;ensureExpectedCollateral(x);ensureReferences(x);if(r!=='owner')delete x.recordArchives;x.availableLendingFunds=lendingFunds(s);x.bankReserveBalance=TB.cash(s,'bank');const viewer=s.staff.find(p=>p.id===id&&!p.disabled);for(const p of x.staff){if(!canSeeCash(viewer,p))delete p.verifiedCash;}x.applicationDrafts=(x.applicationDrafts||[]).filter(d=>d.borrowerId===id);x.actorId=id;x.testDate=asof;if(r==='borrower'){x.applications=x.applications.filter(a=>a.borrowerId===id);x.loans=x.loans.filter(l=>l.borrowerId===id);x.fundingRequests=x.fundingRequests.filter(request=>request.borrowerId===id);const ids=new Set(allLoanRecords(x).map(l=>l.id));x.pendingPayments=x.pendingPayments.filter(p=>ids.has(p.loanId));x.extensionRequests=(x.extensionRequests||[]).filter(p=>p.borrowerId===id);x.paymentIntents=(x.paymentIntents||[]).filter(p=>p.borrowerId===id);x.borrowers={[id]:x.borrowers[id]||{strikes:[],flags:[]}};x.ledger=[];x.transfers=[];x.audit=[];x.imports=[];x.receipts=[];x.collateral=(x.collateral||[]).filter(c=>ids.has(c.loanId));delete x.processedRequests;x.staff=x.staff.filter(p=>!p.disabled).map(p=>({id:p.id,name:p.name,role:p.role,available:p.available,statusChangedAt:p.statusChangedAt,lendingAllocation:p.lendingAllocation||0}));}projectIslands(x,id,r);return {state:x,role:r};}
