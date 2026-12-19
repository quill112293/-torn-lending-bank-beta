import React, {useState} from 'react';
import {islandNotice, islandPaymentPlan} from '../lib/islands.js';

const cash = amount => '$' + amount.toLocaleString('en-US');
const statuses = {
  pending: 'Awaiting owner approval',
  approved: 'Approved · ready to sign',
  declined: 'Declined',
  expired: 'Signing window expired',
  withdrawn: 'Withdrawn',
  unavailable: 'Island no longer available',
  signed: 'Signed · awaiting first verified payment'
};

export function PaymentPreview({terms}) {
  const {price, down, installment, days, financed, regularPayments, finalPayment, finalDays, estimatedDays} = terms;
  return <dl>
    <dt>Purchase price</dt><dd>{cash(price)}</dd>
    <dt>Down payment</dt><dd>{cash(down)}</dd>
    <dt>Purchase balance after verified down payment</dt><dd>{cash(financed)}</dd>
    <dt>Estimated payoff schedule</dt>
    <dd>{regularPayments} × {cash(installment)} every {days} days
      {finalPayment > 0 && <> + {cash(finalPayment)} final payoff (about {finalDays} days at the proposed rate)</>}
    </dd>
    <dt>Estimated time at the proposed rate</dt><dd>{estimatedDays.toLocaleString('en-US')} days</dd>
  </dl>;
}

export function IslandApplicationForm({property, send, busy}) {
  const [down, setDown] = useState(String(property.deposit));
  const [installment, setInstallment] = useState('100000000');
  const [days, setDays] = useState('100');
  const plan = [down, installment, days].every(value => /^\d+$/.test(value)) &&
    Number(down) >= property.deposit && Number(days) <= 36500 &&
    islandPaymentPlan(property.price, Number(down), Number(installment), Number(days));

  return <form className="card stack" onSubmit={event => {
    event.preventDefault();
    if (plan) send({op:'apply', propertyId:property.id, price:property.price, deposit:property.deposit, down, installment, days});
  }}>
    <h2>Apply for {property.name}</h2>
    <label className="field">Down payment in Torn dollars
      <input required name="down" type="number" min={property.deposit} max={property.price-1} value={down} onChange={event=>setDown(event.target.value)}/>
    </label>
    <label className="field">Proposed payment in Torn dollars
      <input required name="installment" type="number" min="1" max={property.price-Number(down)} value={installment} onChange={event=>setInstallment(event.target.value)}/>
    </label>
    <label className="field">Days per payment
      <input required name="days" type="number" min="1" max="36500" value={days} onChange={event=>setDays(event.target.value)}/>
    </label>
    {plan && <PaymentPreview terms={{price:property.price, down:Number(down), installment:Number(installment), days:Number(days), ...plan}}/>}
    <p>Applications outside the automatic approval limits go to the owner for review.</p>
    <button className="primary" disabled={busy || !plan}>Submit application</button>
  </form>;
}

export default function IslandApplications({applications, role, busy, send}) {
  return <section className="stack">
    <h2>{role === 'borrower' ? 'Your applications' : 'Rent-to-own applications'}</h2>
    {applications.length === 0 && <p>No applications yet.</p>}
    {[...applications].reverse().map(app => <Application key={app.id} {...{app,role,busy,send}}/>)}
  </section>;
}

function Application({app, role, busy, send}) {
  const customer = role === 'borrower';
  const owner = role === 'owner';
  return <article className="card stack">
    <h3>{app.propertyName} · #{app.propertyId}</h3>
    <p><strong>{statuses[app.status]}</strong>{!customer && <> · Customer {app.customer}</>}</p>
    <PaymentPreview terms={app.terms}/>
    {app.status === 'pending' && app.reasons.length > 0 && <ul>{app.reasons.map(reason=><li key={reason}>{reason}</li>)}</ul>}
    {app.decision?.reason && <p>Owner decision: {app.decision.reason}</p>}
    {app.status === 'approved' && <p>Sign before {new Date(app.signBy).toISOString().slice(0,16).replace('T',' ')} Torn time (UTC).</p>}
    {app.status === 'approved' && customer && <form className="stack" onSubmit={event=>{
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      send({op:'sign',id:app.id,noticeVersion:islandNotice.version,acknowledge:form.get('notice')==='on'});
    }}>
      <p>Half of your down payment and eligible extra payments is refundable before applicable deductions. Scheduled rent-to-own instalments are non-refundable.</p>
      <label><input style={{width:'auto'}} name="notice" type="checkbox" required/> {islandNotice.acknowledgment}</label>
      <button className="primary" disabled={busy}>Sign rent-to-own agreement</button>
    </form>}
    {customer && ['pending','approved'].includes(app.status) &&
      <button className="secondary" disabled={busy} onClick={()=>send({op:'withdraw',id:app.id})}>Withdraw application</button>}
    {owner && app.status === 'pending' && <form className="stack" onSubmit={event=>{
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      send({op:'decideApplication',id:app.id,decision:form.get('decision'),reason:form.get('reason')});
    }}>
      <label className="field">Decision<select name="decision" required defaultValue="">
        <option value="">Choose a decision</option><option value="approve">Approve and reserve for signing</option><option value="decline">Decline</option>
      </select></label>
      <label className="field">Reason<textarea required name="reason" maxLength={500}/></label>
      <button className="primary" disabled={busy}>Save decision</button>
    </form>}
    {app.status === 'pending' && app.tasks?.includes('agreements') && <form className="stack" onSubmit={async event=>{
      event.preventDefault();
      const form = event.currentTarget;
      const note = new FormData(form).get('note');
      if (await send({op:'propose',applicationId:app.id,task:'agreements',note})) form.reset();
    }}>
      <label className="field">Recommendation<textarea required name="note" maxLength={700}/></label>
      <button className="secondary" disabled={busy}>Send for owner review</button>
    </form>}
  </article>;
}
