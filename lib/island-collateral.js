import TB from './engine.js';
import {findLoanRecord} from './funding-lifecycle.js';
import {liquidationHolders} from './collateral-custody.js';
import {islandEquity,pledgedToLoan,recoveryTotal,recoveryScope} from './island-equity.js';
import {openIslandDisputes} from './island-dispute-status.js';

const {need}=TB;
export const islandCollateralActions=new Set(['setIslandPledge','applyIslandPledge','authorizeRecoveryBorrowing']);

function collateralNote(value) {
  need(typeof value==='string'&&value.trim()&&value.length<=700,'Record the reason for this collateral decision.');
  return value.trim();
}

export function changeIslandCollateral(state,actor,role,input,now) {
  need(role==='owner','Only the owner can make island collateral changes.');
  const loan=findLoanRecord(state,input.loanId);
  need(loan&&!loan.isTest,'Choose an existing loan for this customer.');
  const reason=collateralNote(input.reason);
  if(input.op==='authorizeRecoveryBorrowing'){
    need(loan.status==='approved'&&recoveryTotal(state,loan.borrowerId)>0,'Choose an approved loan with outstanding island recovery.');
    loan.ownerRecoveryApproval={by:actor,at:now,reason,scope:recoveryScope(state,loan.borrowerId)};
    TB.log(state,'Island recovery lending exception approved',loan.id+' / '+reason);
    return 'Recovery lending exception approved';
  }
  const contract=state.islands.contracts.find(item=>item.id===input.id);
  need(contract?.terms.grandfathered===false&&contract.customer===loan.borrowerId,'Choose an island belonging to this borrower.');
  const before=contract.pledge?.amount||0;
  const amount=TB.money(input.amount,'Island collateral amount');
  need(!contract.pledge||contract.pledge.loanId===loan.id,'This island already secures another loan.');
  const current=pledgedToLoan(state,loan).reduce((total,c)=>total+c.pledge.amount,0);
  if(input.op==='applyIslandPledge'){
    need(TB.money(input.expectedPledge,'Reviewed pledge')===before,'The pledge changed. Refresh before applying collateral.');
    need(!openIslandDisputes(contract).length,'Resolve the payment dispute before applying pledged value.');
    need(amount<=Math.max(0,islandEquity(contract).refundable),'Resolve the collateral shortfall before applying pledged value.');
    need(amount>0&&amount<=Math.floor(TB.balance(loan,state.testDate).total)&&amount<=before,'Apply no more than the island value pledged to this loan.');
    need(loan.status==='active'&&liquidationHolders(state,loan).length>0,'The loan is not eligible for collateral liquidation.');
    const reference=TB.uid('PI-SETOFF');
    const payment=TB.submitPayment(state,loan.id,{reference,cash:0},amount);
    TB.acceptPayment(state,payment.id);
    const recovery=contract.recovery??={balance:0,since:now};
    if(recovery.balance===0)recovery.since=now;
    recovery.balance+=amount;
    recovery.reference=reference;
    contract.collateralEvents??=[];
    contract.collateralEvents.push({kind:'applied',loanId:loan.id,at:now,by:actor,amount,reference,reason});
    const left=before-amount;
    if(left)contract.pledge.amount=left;
    else delete contract.pledge;
    loan.islandCollateralAmount=current-amount;
    return 'Pledged value applied to the loan and recorded for recovery';
  }
  need(amount!==before,'Enter a different pledged amount.');
  const increasing=amount>before;
  const {refundable,recovery}=islandEquity(contract);
  if(increasing){
    need(!openIslandDisputes(contract).length,'Resolve the payment dispute before pledging additional value.');
    need(contract.status==='active'&&!recovery&&amount<=refundable,'Choose an active island with enough uncommitted refundable value and no recovery balance.');
    need(['active','approved'].includes(loan.status),'Choose an approved or active loan.');
  }
  if(loan.status==='approved'){
    need(!loan.tradeFlow?.reservedBy&&!loan.tradeFlow?.fundsAdded&&!loan.tradeFlow?.collateralReviewed,'Reset the current Torn trade review before changing its island collateral.');
  }
  const next=current+amount-before;
  if(!increasing&&loan.status==='active'){
    const app=state.applications.find(item=>item.id===loan.applicationId);
    need(app,'The saved loan application is needed to recalculate collateral.');
    const outstanding=TB.balance(loan,state.testDate);
    const originalNonPI=Math.max(0,(loan.collateralConfirmed?.amount||0)-(loan.collateralConfirmed?.piAmount||0));
    const otherDisposed=(state.collateral||[]).some(event=>event.loanId===loan.id&&['released','liquidated'].includes(event.event));
    const other=otherDisposed?0:originalNonPI;
    const required=TB.collateralRequired(app,Math.ceil(outstanding.principal),loan.rules);
    need(next+other>=required,'Repay or reduce the loan, or pledge replacement collateral before releasing this value.');
  }
  if(amount)contract.pledge={loanId:loan.id,amount,by:actor,at:now,reason};
  else delete contract.pledge;
  contract.collateralEvents??=[];
  contract.collateralEvents.push({kind:'pledge',loanId:loan.id,at:now,by:actor,before,amount,reason});
  loan.islandCollateralAmount=next;
  TB.log(state,'Island collateral updated',loan.id+' / property '+contract.id+' / '+amount);
  return amount?'Island collateral saved':'Island collateral released';
}
