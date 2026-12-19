import TB from './engine.js';

export const islandDefaults = {
  markup:1, down:5, daily:1000000, minimum:50000000, years:5, agreements:1,
  offerHours:24, expirations:2, graceHours:24, appeals:1
};
export const islandTasks = ['payments','agreements','refunds','collateral','disputes'];
const {need}=TB;
function integer(value,min=0,max=1000000000000){
  const n=Number(value);
  need(/^\d+$/.test(String(value))&&Number.isSafeInteger(n)&&n>=min&&n<=max,'Enter a whole number between '+min+' and '+max+'.');
  return n;
}
function percent(value){
  need(/^\d+(\.\d{1,2})?$/.test(String(value))&&Number(value)<=100,'Use a percentage between 0 and 100 with up to two decimals.');
  return Number(value);
}
function required(value,max=120){
  need(typeof value==='string'&&value.trim()&&value.length<=max,'Complete all required fields within the displayed limits.');
  return value.trim();
}
function date(value){
  need(typeof value==='string'&&/^\d{4}-\d\d-\d\d$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value,'Enter a valid date.');
  return value;
}
function tasks(values){
  need(Array.isArray(values)&&values.every(v=>islandTasks.includes(v)),'Unknown staff permission.');
  return [...new Set(values)];
}
function member(s,id){
  need(/^[1-9]\d{0,9}$/.test(String(id))&&Object.hasOwn(s.borrowers,String(id)),'Choose a registered customer.');
  return String(id);
}
export function quoteIsland(cost,settings){
  const price=cost+Math.round(cost*Math.round(settings.markup*100)/10000);
  return {price,deposit:Math.round(price*Math.round(settings.down*100)/10000)};
}
function empty(){return {settings:{...islandDefaults},inventory:[],contracts:[],access:{},proposals:[],history:[]};}
function rights(grant,id){
  if(!grant||(!grant.all&&!Object.hasOwn(grant.customers,id)))return null;
  return grant.customers[id]??grant.defaults;
}
function openingRows(raw){
  if(!raw)return [];
  const lines=required(raw,12000).split(/\r?\n/);
  need(lines.length<=150,'Import up to 150 opening entries or use combined totals.');
  return lines.map((line,index)=>{
    const [at,kind,amount,reference,...rest]=line.split('|').map(x=>x.trim());
    need(!rest.length&&['down','regular','extra'].includes(kind),'Check payment type and columns on row '+(index+1)+'.');
    return {at:date(at),kind,amount:integer(amount,1),reference:required(reference,100)};
  });
}
function opening(a,contracts){
  const price=integer(a.price,1), down=integer(a.down), regular=integer(a.regular),extra=integer(a.extra);
  const rows=openingRows(a.rows);
  if(rows.length){
    const seen=new Set(contracts.flatMap(c=>(c.terms.rows||[]).map(r=>r.reference.toLowerCase())));
    const totals={down:0,regular:0,extra:0};
    for(const row of rows){
      const key=row.reference.toLowerCase();
      need(!seen.has(key),'Duplicate opening payment reference.');
      seen.add(key);
      totals[row.kind]+=row.amount;
    }
    need(totals.down===down&&totals.regular===regular&&totals.extra===extra,'Payment rows must match each opening total exactly.');
  }
  const refund=percent(a.refund), pledged=integer(a.pledged);
  const start=date(a.start),due=date(a.due);
  need(due>=start&&down+regular+extra<=price&&pledged<=down+regular+extra,'Check dates, pledged value and opening payments against the signed terms.');
  need(['all','down-extra','custom'].includes(a.basis),'Choose the signed refund formula.');
  need(a.confirm===true,'Confirm the original terms and totals.');
  return {rows,price,down,regular,extra,refund,pledged,start,due,basis:a.basis,
    installment:integer(a.installment,1),days:integer(a.days,1,36500),
    original:required(a.original,2000),pledgeRef:pledged?required(a.pledgeRef):'',
    reference:required(a.reference,80),grandfathered:true};
}
export function changeIslands(s,actor,role,a){
  const owner=role==='owner', db=s.islands??=empty(), now=new Date().toISOString();
  const grant=db.access[actor];
  need(owner||(['staff','vault'].includes(role)&&grant&&a.op==='propose'),'Private Island owner approval required.');
  let detail;
  switch(a.op){
    case 'settings':{
      const v=a.settings;
      db.settings={markup:percent(v.markup),down:percent(v.down),daily:integer(v.daily,1),
        minimum:integer(v.minimum,1),years:integer(v.years,1,100),agreements:integer(v.agreements,1,100),
        offerHours:integer(v.offerHours,1,8760),expirations:integer(v.expirations,1,100),
        graceHours:integer(v.graceHours,1,8760),appeals:integer(v.appeals,0,100)};
      detail=JSON.stringify(db.settings);break;
    }
    case 'register':{
      const id=String(integer(a.id,1,9999999999));
      need(!db.inventory.some(p=>p.id===id),'That property is already registered.');
      need(a.owned===true,'Confirm this is your own island.');
      db.inventory.push({id,name:required(a.name,60),cost:integer(a.cost,1),status:'private',owner:actor});
      detail='Property '+id;break;
    }
    case 'listing':{
      const p=db.inventory.find(i=>i.id===a.id);
      need(p&&p.status!=='assigned'&&['private','listed'].includes(a.status),'This property cannot be listed.');
      p.status=a.status;detail=p.id+' • '+p.status;break;
    }
    case 'import':{
      const p=db.inventory.find(i=>i.id===a.id);
      need(p&&p.status==='private'&&!db.contracts.some(c=>c.id===p.id),'Select an unassigned, private property.');
      const customer=member(s,a.customer),terms=opening(a,db.contracts);
      need(!db.contracts.some(c=>c.terms.reference.toLowerCase()===terms.reference.toLowerCase()),'Agreement already imported.');
      db.contracts.push({id:p.id,customer,terms,at:now,by:actor});
      p.status='assigned';detail=p.id+' • '+customer+' • '+terms.reference;break;
    }
    case 'access':{
      const id=String(a.staff);
      need(s.staff.some(p=>p.id===id&&!p.disabled&&['vault','staff'].includes(p.role)),'Select active staff.');
      if(a.enabled===true){
        const customers={};
        for(const [key,value] of Object.entries(a.customers||{}))customers[member(s,key)]=value===null?null:tasks(value);
        db.access[id]={all:a.all===true,defaults:tasks(a.defaults),customers};
      }else delete db.access[id];
      detail=id+' • '+(db.access[id]?JSON.stringify(db.access[id]):'removed');break;
    }
    case 'propose':{
      const c=db.contracts.find(i=>i.id===a.id);
      need(c&&rights(grant,c.customer)?.includes(a.task),'This task is outside your permission.');
      db.proposals.push({id:TB.uid('PI'),contract:c.id,by:actor,task:a.task,note:required(a.note,700),at:now,status:'pending'});
      detail=c.id+' • '+a.task;break;
    }
    case 'review':{
      const item=db.proposals.find(p=>p.id===a.id&&p.status==='pending');
      need(item&&['endorsed','returned','rejected'].includes(a.status),'Select a pending request and a valid decision.');
      if(a.status==='endorsed'){
        const c=db.contracts.find(i=>i.id===item.contract);
        need(c&&s.staff.some(p=>p.id===item.by&&!p.disabled&&['staff','vault'].includes(p.role))&&rights(db.access[item.by],c.customer)?.includes(item.task),'Staff access changed. Return or reject this request.');
      }
      Object.assign(item,{status:a.status,response:required(a.note,500),reviewed:now,reviewer:actor});
      detail=item.id+' • '+a.status;break;
    }
    default:throw Error('Unknown island operation.');
  }
  // Keep customer references out of the shared bank history.
  db.history.push({at:now,actor,op:a.op,detail});
}
export function projectIslands(x,id,role){
  const db=x.islands??empty();
  if(role==='owner'){x.islands=db;return;}
  delete x.islands;
  if(role==='borrower'){
    x.islands={inventory:db.inventory.filter(p=>p.status==='listed').map(p=>({id:p.id,name:p.name,...quoteIsland(p.cost,db.settings)})),
      contracts:db.contracts.filter(c=>c.customer===id).map(c=>{
        const {price,down,regular,extra,start,due,days,installment,refund,basis}=c.terms;
        return {id:c.id,customer:id,terms:{price,down,regular,extra,start,due,days,installment,refund,basis,grandfathered:true}};
      })};
    return;
  }
  const grant=db.access[id];
  if(!grant)return;
  const contracts=db.contracts.filter(c=>rights(grant,c.customer)).map(c=>({...c,tasks:rights(grant,c.customer)}));
  x.islands={contracts,proposals:db.proposals.filter(p=>p.by===id&&contracts.some(c=>c.id===p.contract))};
}
