import React from 'react';
import {PaymentPreview} from './IslandApplications';

const cash = amount => '$' + amount.toLocaleString('en-US');
const tornTime = iso => iso.slice(0,19).replace('T',' ') + ' UTC';
const labels = {down:'Down payment', firstRental:'First rental payment'};

function submit(event, callback) {
  event.preventDefault();
  return callback(Object.fromEntries(new FormData(event.currentTarget)));
}

export default function IslandPayments({agreement,role,busy,send,verify,demo}) {
  const {id,customer,sellerId,terms,signature,nextDueAt,status,tasks} = agreement;
  const payments = agreement.payments || [];
  const reports = agreement.paymentReports || [];
  const owner = role === 'owner';
  const borrower = role === 'borrower';
  const mayReport = borrower || tasks?.includes('payments');
  const downDue = terms.downRequired - terms.down;
  const kind = downDue > 0 ? 'down' : 'firstRental';
  const ready = status === 'active';
  const pending = reports.find(report=>report.kind === kind && report.status === 'pending');

  return <>
    <h3>Rent-to-own agreement · Property #{id}{!borrower && <> · Customer {customer}</>}</h3>
    <p><strong>{ready?'Active · first rental verified':'Awaiting first verified payment'}</strong></p>
    <dl>
      <dt>Purchase balance remaining</dt><dd>{cash(terms.price - terms.down - terms.regular - terms.extra)}</dd>
      <dt>Down payment verified</dt><dd>{cash(terms.down)}</dd>
      <dt>Rental payments verified</dt><dd>{cash(terms.regular)}</dd>
      {nextDueAt && <><dt>Next payment due</dt><dd>{tornTime(nextDueAt)}</dd></>}
    </dl>
    {ready ? <p>Permanent VIP-PI eligibility earned. Your usual lending rules apply to each loan application.</p> : <div className="stack">
      <h4>{labels[kind]} due · {cash(kind==='down'?downDue:terms.installment)}</h4>
      {borrower && kind==='down' && <p>Send a cash-only Torn trade to the island owner with the exact description <strong>{terms.reference}</strong>. {sellerId && <a href={'https://www.torn.com/trade.php#step=start&userID='+sellerId} target="_blank" rel="noreferrer">Open a trade in Torn</a>}</p>}
      {borrower && kind==='firstRental' && <p>Accept the rent-to-own offer in Torn once the owner makes it available. Check that property #{id} is offered for {terms.days} days at {cash(terms.installment)}. <a href="https://www.torn.com/properties.php" target="_blank" rel="noreferrer">Open Torn Properties</a></p>}
      {pending && <p role="status">Payment report awaiting owner review.</p>}
      {mayReport && !pending && <form className="stack" onSubmit={event=>submit(event,fields=>send({op:'reportPayment',id,kind,evidence:fields.evidence}))}>
        <label className="field">Torn trade ID or rental receipt details<textarea required name="evidence" maxLength={700}/></label>
        <button className="secondary" disabled={busy}>Report payment for verification</button>
      </form>}
      {owner && <>
        <p>{kind==='down' ? <>Required Torn trade description <strong>{terms.reference}</strong></> : <>Match property #{id}, customer {customer}, {cash(terms.installment)} and {terms.days} days against the owner’s rental log.</>}</p>
        {!demo && <form className="stack" key={kind} onSubmit={event=>submit(event,fields=>{
          const form=event.currentTarget;
          const input=form.elements.namedItem('key');
          if (input?.tagName==='INPUT') input.value='';
          return verify({op:'verifyInitialPayment',id,kind,tradeId:fields.tradeId,key:fields.key});
        })}>
          {kind==='down' && <label className="field">Completed Torn trade ID <input required name="tradeId" inputMode="numeric" pattern="[1-9][0-9]{0,15}"/></label>}
          {kind==='firstRental' && <label className="field">Full-access Torn key for this check (optional if saved)
            <input name="key" type="password" autoComplete="off" minLength={16} maxLength={16}/>
          </label>}
          <button className="primary" disabled={busy}>{kind==='down'?'Verify down payment in Torn':'Verify first rental in Torn'}</button>
        </form>}
        {kind==='firstRental' && <details>
          <summary>Record a manually verified rental</summary>
          <form className="stack" onSubmit={event=>submit(event,fields=>send({
            op:'recordRentalManually',id,kind,...fields,checked:fields.checked==='on'
          }))}>
            <p>Use the Torn rental log ID if available. Review the receipt before confirming.</p>
            <label className="field">Receipt reference<input required name="reference" maxLength={100} pattern="[A-Za-z0-9_\-]+"/></label>
            <label className="field">Completion time in Torn (UTC)<input required name="completedAt" type="datetime-local" step="1"/></label>
            <label className="field">Verified cash received<input required name="amount" type="number" min="1"/></label>
            <label className="field">Verified rental days<input required name="days" type="number" min="1"/></label>
            <label className="field">Evidence reviewed<textarea required name="evidence" maxLength={700}/></label>
            <label><input style={{width:'auto'}} required type="checkbox" name="checked"/> I verified the property, renter, payment, and duration in Torn.</label>
            <button className="primary" disabled={busy}>Record verified first rental</button>
          </form>
        </details>}
      </>}
    </div>}
    {reports.length > 0 && <details open={owner && !!pending}>
      <summary>Payment reports</summary>
      {reports.map(report=><div className="stack" key={report.id}>
        <p>{labels[report.kind]} · {report.status} · {tornTime(report.at)}</p>
        {report.evidence && <p>{report.evidence}</p>}{report.response && <p>{report.response}</p>}
        {owner && report.status==='pending' && <form className="stack" onSubmit={event=>submit(event,fields=>send({
          op:'returnPaymentReport',id,kind:report.kind,reportId:report.id,evidence:fields.evidence
        }))}>
          <label className="field">Reason or evidence needed<textarea required maxLength={700} name="evidence"/></label>
          <button className="secondary" disabled={busy}>Return report for more information</button>
        </form>}
      </div>)}
    </details>}
    {!!payments.length && <details>
      <summary>Verified payments ({payments.length})</summary>
      {payments.map(payment=><div key={payment.reference}>
        <p>{labels[payment.kind]} · {cash(payment.amount)} · {tornTime(payment.completedAt)}</p>
        <p>{payment.source} · {payment.reference}</p>
      </div>)}
    </details>}
    <details><summary>Signed payment plan</summary>
      <PaymentPreview terms={{...terms,down:terms.downRequired}}/>
      <p>Signed {tornTime(signature.at)} · Rent-to-own notice acknowledged</p>
    </details>
  </>;
}
