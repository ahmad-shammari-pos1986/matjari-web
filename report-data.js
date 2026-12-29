'use strict';
const ReportData={
  stock(data,query='',category='all'){
    // Reconstruct the registered quantity, not an invented purchase history.
    // Physical stock plus lifetime net sales includes opening stock and stock corrections.
    const history=this.analyze(data,{from:'',to:''}).products;
    const movement=new Map(history.map(p=>[p.id,p]));
    const rows=InventoryData.filter(data.products,query,category).map(p=>{
      const sold=movement.get(p.id)?.sold||0;
      return {...movement.get(p.id),barcode:p.barcode||'',registered:Ledger.add(p.quantity,sold),stockValue:Ledger.add(0,Ledger.cents(p.cost)*p.quantity)};
    });
    const totals=rows.reduce((sum,p)=>({registered:Ledger.add(sum.registered,p.registered),sold:Ledger.add(sum.sold,p.sold),stock:Ledger.add(sum.stock,p.stock),stockValue:Ledger.add(sum.stockValue,p.stockValue),revenue:Ledger.add(sum.revenue,p.revenue),profit:Ledger.add(sum.profit,p.profit)}),{registered:0,sold:0,stock:0,stockValue:0,revenue:0,profit:0});
    return {rows,totals,count:rows.length};
  },
  stockCsv(snapshot,currency){
    const cell=value=>{if(typeof value==='number')return '"'+value+'"';let s=String(value??'');if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
    const values=p=>[p.registered,p.sold,p.stock,p.stockValue/100,p.revenue/100,p.profit/100];
    const matrix=[['الصنف','التصنيف','الباركود','الشراء الحالي','البيع الحالي','إجمالي القطع المسجلة','المباع الصافي - كل الأوقات','المتبقي الآن','قيمة المتبقي بسعر الشراء الحالي','صافي المبيعات - كل الأوقات','صافي الربح - كل الأوقات','العملة'],...snapshot.rows.map(p=>[p.name,p.categoryName,p.barcode,p.cost,p.price,...values(p),currency]),['المجموع','','','','',...values(snapshot.totals),currency]];
    return '\uFEFF'+matrix.map(row=>row.map(cell).join(',')).join('\r\n');
  },
  day(at){const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Baghdad',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(at));return ['year','month','day'].map(k=>p.find(x=>x.type===k).value).join('-');},
  validDay(value){return /^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;},
  period(preset,from='',to='',now=new Date()){const today=this.day(now);if(preset==='today')return {from:today,to:today};if(preset==='week'){const d=new Date(today+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+1)%7));return {from:d.toISOString().slice(0,10),to:today};}if(preset==='month')return {from:today.slice(0,7)+'-01',to:today};if(preset==='custom'){if(!this.validDay(from)||!this.validDay(to)||from>to)throw Error('اختر تاريخ بداية ونهاية صحيحين؛ البداية لا تتجاوز النهاية.');return {from,to};}return {from:'',to:''};},
  contains(t,period){const day=this.day(t.at);return (!period.from||day>=period.from)&&(!period.to||day<=period.to);},
  paymentSummary(data,monthKey,fromDay='',toDay=''){
    const payments=data.transactions.filter(t=>t.type==='debt_payment').slice().sort((a,b)=>new Date(b.at)-new Date(a.at));
    const byDay=new Map();let allCents=0,monthCents=0;
    for(const payment of payments){const day=this.day(payment.at);allCents=Ledger.add(allCents,payment.totalCents);byDay.set(day,Ledger.add(byDay.get(day)||0,payment.totalCents));if(day.startsWith(monthKey+'-'))monthCents=Ledger.add(monthCents,payment.totalCents);}
    const rangePayments=fromDay?payments.filter(payment=>{const day=this.day(payment.at);return day>=fromDay&&day<=(toDay||fromDay);}):[];
    return {allCents,monthCents,byDay,rangeCents:rangePayments.reduce((sum,payment)=>Ledger.add(sum,payment.totalCents),0),rangePayments};
  },
  matchesSaleMode(t,mode='all'){if(mode==='cash')return t.type==='cash_sale'||(['sale_void','sale_return'].includes(t.type)&&t.originalType==='cash_sale');if(mode==='credit')return ['credit_sale','debt_payment','customer_refund','cancellation_adjustment','opening_debt'].includes(t.type)||(['sale_void','sale_return'].includes(t.type)&&t.originalType==='credit_sale');return true;},
  analyze(data,period,mode='all'){const transactions=data.transactions.filter(t=>this.contains(t,period)&&this.matchesSaleMode(t,mode)).slice().sort((a,b)=>new Date(b.at)-new Date(a.at));const sales=transactions.filter(t=>['cash_sale','credit_sale'].includes(t.type)&&!t.voidedAt);let revenue=0,cost=0;const products=new Map(data.products.map(p=>[p.id,{id:p.id,name:p.name,categoryId:p.categoryId,categoryName:data.categories.find(c=>c.id===p.categoryId)?.name||'بدون تصنيف',price:p.price,cost:p.cost,stock:p.quantity,deleted:false,sold:0,revenue:0,totalCost:0,profit:0}]));for(const sale of transactions){if(!['cash_sale','credit_sale','sale_void','sale_return'].includes(sale.type))continue;const sign=['sale_void','sale_return'].includes(sale.type)?-1:1;for(const line of Ledger.effectLines(data,sale)){if(!products.has(line.productId))products.set(line.productId,{id:line.productId,name:line.name,categoryId:line.categoryId||'',categoryName:line.categoryName||'تصنيف غير محفوظ',price:null,cost:null,stock:null,deleted:true,sold:0,revenue:0,totalCost:0,profit:0});const p=products.get(line.productId);const lineCost=line.unitCostCents*line.quantity;p.sold+=sign*line.quantity;p.revenue=Ledger.add(p.revenue,sign*line.totalCents);p.totalCost=Ledger.add(p.totalCost,sign*lineCost);revenue=Ledger.add(revenue,sign*line.totalCents);cost=Ledger.add(cost,sign*lineCost);p.profit=p.revenue-p.totalCost;}}
    const balances=new Map();for(const t of data.transactions){if(period.to&&this.day(t.at)>period.to)continue;if(!t.customerId)continue;let delta=Ledger.customerDelta(t);balances.set(t.customerId,Ledger.add(balances.get(t.customerId)||0,delta));}let debt=0;for(const balance of balances.values())debt=Ledger.add(debt,Math.max(0,balance));if(mode==='cash')debt=0;return {transactions,sales,revenue,cost,profit:revenue-cost,debt,products:[...products.values()]};},
  rows(report,query='',category='all'){query=query.trim().toLocaleLowerCase();return report.products.filter(p=>(category==='all'||(category==='uncategorized'?!p.categoryId:p.categoryId===category))&&p.name.toLocaleLowerCase().includes(query));},
  csv(rows,currency){const safe=value=>{if(typeof value==='number')return '"'+value+'"';let s=String(value??'');if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};const matrix=[['المنتج','التصنيف','سعر الشراء الحالي','سعر البيع الحالي','الكمية المباعة','المخزون الحالي','إجمالي المبيعات','إجمالي التكلفة','صافي الربح','قيمة المتبقي بسعر الشراء الحالي','العملة'],...rows.map(p=>[p.name,p.categoryName,p.cost??'',p.price??'',p.sold,p.stock??'',p.revenue/100,p.totalCost/100,p.profit/100,p.stock==null||p.cost==null?'':Ledger.add(0,Ledger.cents(p.cost)*p.stock)/100,currency])];return '\uFEFF'+matrix.map(row=>row.map(safe).join(',')).join('\r\n');}
};
