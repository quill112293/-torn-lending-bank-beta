import TB from './engine.js';
import {tradeLoanEligible} from './collateral-trade.js';

export function canApproveShortfall(state,loan){
 return !!loan&&tradeLoanEligible(state,loan,loan.borrowerId)&&!loan.tradeFlow?.fundsAdded&&!loan.tradeFlow?.collateralReviewed
  &&!loan.collateralTrade?.cancellationRequired&&!loan.collateralTrade?.reportedAfterFunding;
}

export function approveShortfall(state,loan,application,minimum,reason){
 TB.requireRole(state,['owner']);
 TB.need(canApproveShortfall(state,loan),'Only an approved application awaiting collateral or loan funds can have its collateral minimum changed.');
 const original=loan.collateralException?.original??loan.collateralRequired??TB.collateralRequired(application,loan.principal,loan.rules);
 TB.need(Number.isSafeInteger(minimum)&&minimum>=0&&minimum<original,'Enter a whole-dollar collateral minimum below the original requirement.');
 TB.need(typeof reason==='string'&&reason.trim()&&reason.length<=1000,'Record a reason for approving the collateral shortfall (up to 1,000 characters).');
 const decision={original,minimum,waived:original-minimum,by:state.actorId,at:new Date().toISOString(),reason:reason.trim()};
 loan.collateralException=decision;
 loan.collateralRequired=minimum;
 delete loan.borrowerConfirmed;
 TB.log(state,'Collateral shortfall approved',loan.reference+' / required '+original+' / approved '+minimum+' / shortfall '+decision.waived+' / '+decision.reason);
 Object.assign(state.audit.at(-1),{applicationId:application.id,loanId:loan.id,subjectIds:[loan.borrowerId],collateralException:{...decision}});
}
