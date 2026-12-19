import React,{useState} from 'react';

const cash=amount=>'$'+amount.toLocaleString('en-US');

function sendForm(event,callback) {
  event.preventDefault();
  return callback(Object.fromEntries(new FormData(event.currentTarget)));
}

export default function IslandEquity({agreement,role,loans,busy,send,verify,demo}) {
  const {id,customer,sellerId,status,balances,pledge,transferAfter}=agreement;
  const [amount,setAmount]=useState('');
  const owner=role==='owner';
  const mayRequest=owner||role==='borrower';
  const activated=['active','paid_in_full'].includes(status);
  if(!activated||!balances)return null;
  const pending=agreement.extraRequests?.find(request=>request.status==='pending');
  const past=[...(agreement.extraRequests||[])].reverse();
  const selectedAmount=Number(amount);
  const loanOptions=loans.filter(loan=>loan.borrowerId===customer&&!loan.isTest&&
    (pledge?loan.id===pledge.loanId:['active','approved'].includes(loan.status)));
  const recoveryLoans=loans.filter(loan=>loan.borrowerId===customer&&loan.status==='approved'&&!loan.isTest);
  return <section className="stack">
    <h4>Refundable value and recovery</h4>
    <dl>
      <dt>Refundable value on this island</dt><dd>{cash(balances.refundable)}</dd>
      <dt>Pledged to a loan</dt><dd>{cash(balances.pledged)}{pledge&&' · '+pledge.loanId}</dd>
      <dt>Recovery owed on this island</dt><dd>{cash(balances.recovery)}</dd>
      <dt>Total recovery owed across your islands</dt><dd>{cash(balances.accountRecovery)}</dd>
    </dl>
    {status==='paid_in_full'&&<p>{balances.transferClear?'Collateral and recovery checks cleared.':'Clear this island’s recovery and collateral obligations before transfer.'}
      {transferAfter&&' Current Torn rental ends '+transferAfter.slice(0,16).replace('T',' ')+' UTC.'}</p>}
    {mayRequest&&balances.payoff>0&&!pending&&<form className="stack" onSubmit={event=>sendForm(event,fields=>send({op:'requestExtra',id,amount:fields.amount}))}>
      <h4>Extra payment or exact payoff</h4>
      <p>Exact payoff from this agreement is <strong>{cash(balances.payoff)}</strong>. Extra payments clear recovery across your islands first.</p>
      <label className="field">Extra payment in Torn dollars <input type="number" name="amount" required min="1" max={balances.payoff} value={amount} onChange={event=>setAmount(event.currentTarget.value)}/></label>
      {selectedAmount>0&&selectedAmount<=balances.payoff&&<p>Estimated allocation {cash(Math.min(selectedAmount,balances.accountRecovery))} to recovery and {cash(Math.max(0,selectedAmount-balances.accountRecovery))} to the purchase balance.</p>}
      <div className="actions">
        <button className="primary" disabled={busy}>Prepare extra payment</button>
        <button className="secondary" type="button" onClick={()=>setAmount(String(balances.payoff))}>Use exact payoff</button>
      </div>
    </form>}
    {pending&&<div className="card stack">
      <h4>Extra payment awaiting verification · {cash(pending.amount)}</h4>
      <p>Torn trade description <strong>{pending.id}</strong></p>
      {role==='borrower'&&sellerId&&<p>Send the exact cash amount in a Torn trade to the island owner. <a href={'https://www.torn.com/trade.php#step=start&userID='+sellerId} target="_blank" rel="noreferrer">Open a trade in Torn</a></p>}
      {!!pending.allocation.recovery.length&&<ul>{pending.allocation.recovery.map(share=><li key={share.id}>Property #{share.id} recovery · {cash(share.amount)}</li>)}</ul>}
      <p>Estimated purchase credit {cash(pending.allocation.purchase)}. The final split uses balances when verified.</p>
      {owner&&!demo&&<form className="stack" onSubmit={event=>sendForm(event,fields=>verify({op:'verifyExtraPayment',id,intentId:pending.id,tradeId:fields.tradeId}))}>
        <label className="field">Completed Torn trade ID <input required name="tradeId" inputMode="numeric" pattern="[1-9][0-9]{0,15}"/></label>
        <button className="primary" disabled={busy}>Verify extra payment in Torn</button>
      </form>}
      {owner&&<details>
        <summary>Cancel the payment request</summary>
        <form className="stack" onSubmit={event=>sendForm(event,fields=>send({op:'cancelExtra',id,intentId:pending.id,checked:fields.checked==='on'}))}>
          <label><input required style={{width:'auto'}} type="checkbox" name="checked"/> I confirmed the Torn trade did not complete.</label>
          <button className="secondary" disabled={busy}>Cancel extra payment request</button>
        </form>
      </details>}
    </div>}
    {past.some(request=>request.status!=='pending')&&<details>
      <summary>Extra-payment requests</summary>
      {past.map(request=><p key={request.id}>{request.id} · {cash(request.amount)} · {request.status}</p>)}
    </details>}
    {owner&&loanOptions.length>0&&<details>
      <summary>Manage island collateral</summary>
      <form key={pledge?.loanId+':'+balances.pledged} className="stack" onSubmit={event=>sendForm(event,fields=>send({op:'setIslandPledge',id,...fields}))}>
        <label className="field">Loan <select required name="loanId" defaultValue={pledge?.loanId||''}>
          <option value="">Select loan or approved request</option>
          {loanOptions.map(loan=><option key={loan.id} value={loan.id}>{loan.reference||loan.id} · {loan.status}</option>)}
        </select></label>
        <label className="field">Total value to pledge on this island <input required type="number" name="amount" min="0" max={Math.max(balances.pledged,balances.refundable)} defaultValue={balances.pledged}/></label>
        <label className="field">Reason <textarea name="reason" required maxLength={700}/></label>
        {pledge&&<p>Set the pledge to zero to request release. The bank checks the remaining loan and its collateral before saving.</p>}
        <button className="primary" disabled={busy}>Save collateral decision</button>
      </form>
      {pledge&&<form className="stack" onSubmit={event=>sendForm(event,fields=>send({
        op:'applyIslandPledge',id,loanId:pledge.loanId,expectedPledge:pledge.amount,...fields
      }))}>
        <label className="field">Pledged value to apply to the defaulted loan <input required name="amount" type="number" min="1" max={pledge.amount}/></label>
        <label className="field">Reason <textarea required name="reason" maxLength={700}/></label>
        <button className="secondary" disabled={busy}>Apply collateral and record recovery</button>
      </form>}
    </details>}
    {owner&&balances.accountRecovery>0&&recoveryLoans.length>0&&<details>
      <summary>Authorize a loan during recovery</summary>
      <form className="stack" onSubmit={event=>sendForm(event,fields=>send({op:'authorizeRecoveryBorrowing',id,...fields}))}>
        <label className="field">Approved loan <select required name="loanId" defaultValue="">
          <option value="">Select approved loan</option>
          {recoveryLoans.map(loan=><option key={loan.id} value={loan.id}>{loan.reference||loan.id}</option>)}
        </select></label>
        <label className="field">Reason <textarea required name="reason" maxLength={700}/></label>
        <button className="secondary" disabled={busy}>Authorize this loan</button>
      </form>
    </details>}
  </section>;
}
