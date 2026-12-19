import {extraPaymentContext,validateExtraTrade} from '../lib/island-extra.js';
import {islandReceiptUsed} from '../lib/island-payment-references.js';
import TB from '../lib/engine.js';
import {islandPaymentContext, matchIslandRental, validateDownTrade} from '../lib/island-payments.js';
import {classifyTrade} from '../lib/trades.js';
import {role} from '../lib/operations.js';

export async function getIslandPaymentProof(server, state, actor, input) {
  TB.need(role(state,actor) === 'owner','Only the island owner can verify this payment.');
  const extra=input.op==='verifyExtraPayment';
  const context=extra?extraPaymentContext(state,input):islandPaymentContext(state,input);
  TB.need(context.property.owner === actor,'Only the island owner can verify this payment.');
  if(context.existing||extra&&context.intent?.status==='verified') return null;
  if(extra)TB.need(context.intent?.status==='pending','Choose a pending extra payment.');
  await server.rateLimit('island-payments:'+actor,6);
  await server.ownKey(input.key,actor);
  if (input.kind === 'down'||extra) {
    const id = String(input.tradeId ?? '').trim();
    TB.need(/^[1-9]\d{0,15}$/.test(id),'Enter the completed Torn trade ID.');
    const {trade} = await server.torn(input.key,'user/'+id+'/trade');
    const receipt=classifyTrade(trade,actor);
    return extra?validateExtraTrade(trade,context,receipt):validateDownTrade(trade,context,receipt);
  }
  const from = Math.floor(Date.parse(context.earliest)/1000);
  const logs = [];
  let cursor;
  for (let page=0; page<3; page++) {
    const query = new URLSearchParams({log:context.period?'5937,5943':'5937',from:String(from),limit:'100'});
    if (cursor) query.set('nanostamp',cursor);
    const {log,_metadata} = await server.torn(input.key,'user/log?'+query);
    TB.need(Array.isArray(log),'Torn did not return usable owner rental logs. Use owner review if needed.');
    logs.push(...log);
    if (!_metadata?.links?.prev && log.length < 100) return matchIslandRental(logs,context,Date.now(),reference=>islandReceiptUsed(state,reference));
    const nextCursor = String(_metadata?.nanostamp||'');
    TB.need(/^\d{1,25}$/.test(nextCursor) && nextCursor!==cursor,'The rental log could not be checked completely. Use owner review.');
    cursor = nextCursor;
  }
  throw Error('There are too many rental logs to verify this receipt automatically. Use owner review.');
}
