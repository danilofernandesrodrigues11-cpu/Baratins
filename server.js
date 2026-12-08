const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const db = require('./db');
require('dotenv').config();

const app = express();
const PORT = Number(process.env.PORT || 3000);
const SECRET = process.env.JWT_SECRET || 'DEV-ONLY-change-this-secret-before-use';
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: false }));
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

const money = n => Math.round(Number(n || 0) * 100);
const cents = n => Number(n || 0) / 100;
const audit = (userId, action, details = '') =>
  db.prepare('INSERT INTO audit_log(user_id,action,details) VALUES(?,?,?)').run(userId || null, action, String(details));
const hasFiscal = () => !!db.prepare("SELECT id FROM users WHERE role='FISCAL' LIMIT 1").get();

function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  try {
    if (!token) throw new Error('Token ausente');
    const payload = jwt.verify(token, SECRET);
    const user = db.prepare('SELECT id,username,full_name,role,active FROM users WHERE id=?').get(payload.id);
    if (!user || !user.active) return res.status(401).json({ error: 'Usuário inativo.' });
    req.user = user; next();
  } catch { return res.status(401).json({ error: 'Sessão inválida ou expirada.' }); }
}
const fiscal = (req, res, next) => req.user?.role === 'FISCAL' ? next() : res.status(403).json({ error: 'Acesso exclusivo do fiscal.' });
const fail = (res, err, code=400) => res.status(code).json({ error: err.message || 'Erro na operação.' });

app.get('/api/setup/status', (req,res) => res.json({ initialized: hasFiscal() }));
app.post('/api/setup', async (req,res) => {
  if (hasFiscal()) return res.status(409).json({error:'Sistema já configurado.'});
  const { username, fullName, password } = req.body;
  if (!username || !fullName || !password || password.length < 8) return res.status(400).json({error:'Informe usuário, nome e senha com pelo menos 8 caracteres.'});
  try {
    const hash = await bcrypt.hash(password, 12);
    const info = db.prepare("INSERT INTO users(username,full_name,password_hash,role) VALUES(?,?,?,'FISCAL')").run(username.trim(), fullName.trim(), hash);
    audit(info.lastInsertRowid, 'SETUP_FISCAL', 'Conta principal criada');
    res.json({ok:true});
  } catch(e) { fail(res,e); }
});
app.post('/api/login', async (req,res) => {
  const { username, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE username=?').get(username || '');
  if (!user || !user.active || !(await bcrypt.compare(password || '', user.password_hash))) {
    audit(user?.id, 'LOGIN_NEGADO', `Usuário: ${username || ''}`);
    return res.status(401).json({error:'Usuário ou senha inválidos.'});
  }
  const token = jwt.sign({id:user.id}, SECRET, {expiresIn:'10h'});
  audit(user.id, 'LOGIN', 'Acesso realizado');
  res.json({token,user:{id:user.id,username:user.username,fullName:user.full_name,role:user.role}});
});
app.get('/api/me', auth, (req,res) => res.json({user:req.user}));
app.post('/api/logout', auth, (req,res) => { audit(req.user.id,'LOGOUT'); res.json({ok:true}); });

app.get('/api/dashboard', auth, fiscal, (req,res) => {
  const today = db.prepare("SELECT COALESCE(SUM(total_cents),0) total, COUNT(*) qty FROM sales WHERE status='COMPLETED' AND date(created_at)=date('now','localtime')").get();
  const month = db.prepare("SELECT COALESCE(SUM(total_cents),0) total, COUNT(*) qty FROM sales WHERE status='COMPLETED' AND strftime('%Y-%m',created_at)=strftime('%Y-%m','now','localtime')").get();
  const low = db.prepare('SELECT id,name,stock,min_stock FROM products WHERE active=1 AND stock<=min_stock ORDER BY stock ASC LIMIT 10').all();
  const open = db.prepare("SELECT c.id,u.full_name,c.opened_at FROM cash_sessions c JOIN users u ON u.id=c.operator_id WHERE c.status='OPEN'").all();
  res.json({today:{total:cents(today.total),qty:today.qty},month:{total:cents(month.total),qty:month.qty},lowStock:low,openCash:open});
});

app.get('/api/products', auth, (req,res) => {
  const q = `%${String(req.query.q || '').trim()}%`;
  const rows = db.prepare("SELECT * FROM products WHERE active=1 AND (name LIKE ? OR barcode LIKE ? OR internal_code LIKE ?) ORDER BY name LIMIT 100").all(q,q,q);
  res.json(rows.map(p=>({...p,cost:cents(p.cost_cents),price:cents(p.price_cents)})));
});
app.post('/api/products', auth, fiscal, (req,res) => {
  const p=req.body;
  if (!p.name || !(Number(p.price)>=0)) return res.status(400).json({error:'Nome e preço válido são obrigatórios.'});
  try {
    const r=db.prepare(`INSERT INTO products(barcode,internal_code,name,category,unit,cost_cents,price_cents,stock,min_stock,ncm,cest)
    VALUES(@barcode,@internal_code,@name,@category,@unit,@cost,@price,@stock,@min_stock,@ncm,@cest)`).run({
      barcode:p.barcode||null,internal_code:p.internalCode||null,name:p.name.trim(),category:p.category||'',unit:p.unit||'UN',
      cost:money(p.cost),price:money(p.price),stock:Number(p.stock||0),min_stock:Number(p.minStock||0),ncm:p.ncm||'',cest:p.cest||''
    });
    audit(req.user.id,'PRODUTO_CADASTRADO',`ID ${r.lastInsertRowid} - ${p.name}`);
    res.json({id:r.lastInsertRowid});
  } catch(e){fail(res,e);}
});
app.put('/api/products/:id', auth, fiscal, (req,res) => {
  const p=req.body;
  try {
    db.prepare(`UPDATE products SET barcode=?,internal_code=?,name=?,category=?,unit=?,cost_cents=?,price_cents=?,stock=?,min_stock=?,ncm=?,cest=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(
      p.barcode||null,p.internalCode||null,p.name,p.category||'',p.unit||'UN',money(p.cost),money(p.price),Number(p.stock||0),Number(p.minStock||0),p.ncm||'',p.cest||'',req.params.id);
    audit(req.user.id,'PRODUTO_ALTERADO',`ID ${req.params.id}`);
    res.json({ok:true});
  } catch(e){fail(res,e);}
});
app.delete('/api/products/:id', auth, fiscal, (req,res) => {
  db.prepare('UPDATE products SET active=0,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(req.params.id);
  audit(req.user.id,'PRODUTO_DESATIVADO',`ID ${req.params.id}`);
  res.json({ok:true});
});

app.get('/api/staff', auth, fiscal, (req,res) => res.json(db.prepare("SELECT id,username,full_name,active,created_at FROM users WHERE role='FUNCIONARIO' ORDER BY full_name").all()));
app.post('/api/staff', auth, fiscal, async (req,res) => {
  const {username,fullName,password}=req.body;
  if(!username||!fullName||!password||password.length<8) return res.status(400).json({error:'Preencha os campos; senha mínima de 8 caracteres.'});
  try {
    const hash=await bcrypt.hash(password,12);
    const r=db.prepare("INSERT INTO users(username,full_name,password_hash,role) VALUES(?,?,?,'FUNCIONARIO')").run(username,fullName,hash);
    audit(req.user.id,'FUNCIONARIO_CRIADO',`${username}`);
    res.json({id:r.lastInsertRowid});
  } catch(e){fail(res,e);}
});
app.patch('/api/staff/:id/status', auth, fiscal, (req,res) => {
  db.prepare("UPDATE users SET active=? WHERE id=? AND role='FUNCIONARIO'").run(req.body.active?1:0,req.params.id);
  audit(req.user.id,'STATUS_FUNCIONARIO',`ID ${req.params.id}; ativo=${!!req.body.active}`);
  res.json({ok:true});
});

app.post('/api/cash/open', auth, (req,res) => {
  const existing=db.prepare("SELECT id FROM cash_sessions WHERE operator_id=? AND status='OPEN'").get(req.user.id);
  if(existing) return res.status(409).json({error:'Você já possui um caixa aberto.'});
  const r=db.prepare('INSERT INTO cash_sessions(operator_id,opening_cents) VALUES(?,?)').run(req.user.id,money(req.body.opening||0));
  audit(req.user.id,'CAIXA_ABERTO',`Caixa ${r.lastInsertRowid}`);
  res.json({id:r.lastInsertRowid});
});
app.get('/api/cash/current', auth, (req,res) => {
  const row=db.prepare("SELECT * FROM cash_sessions WHERE operator_id=? AND status='OPEN'").get(req.user.id);
  res.json(row||null);
});
app.post('/api/cash/movement', auth, async (req,res) => {
  const {kind,amount,reason,fiscalUsername,fiscalPassword}=req.body;
  const cash=db.prepare("SELECT * FROM cash_sessions WHERE operator_id=? AND status='OPEN'").get(req.user.id);
  if(!cash) return res.status(400).json({error:'Abra o caixa primeiro.'});
  if(!['SANGRIA','SUPRIMENTO'].includes(kind)||Number(amount)<=0||!reason) return res.status(400).json({error:'Movimento inválido.'});
  const f=db.prepare("SELECT * FROM users WHERE username=? AND role='FISCAL' AND active=1").get(fiscalUsername||'');
  if(!f || !(await bcrypt.compare(fiscalPassword||'',f.password_hash))) return res.status(403).json({error:'Autorização do fiscal negada.'});
  db.prepare('INSERT INTO cash_movements(cash_id,user_id,kind,amount_cents,reason) VALUES(?,?,?,?,?)').run(cash.id,req.user.id,kind,money(amount),reason);
  db.prepare('INSERT INTO authorizations(requester_id,fiscal_id,operation,reason,approved) VALUES(?,?,?,?,1)').run(req.user.id,f.id,kind,reason);
  audit(req.user.id,kind,`Caixa ${cash.id}; R$ ${amount}; fiscal ${f.username}`);
  res.json({ok:true});
});
app.post('/api/cash/close', auth, (req,res) => {
  const cash=db.prepare("SELECT * FROM cash_sessions WHERE operator_id=? AND status='OPEN'").get(req.user.id);
  if(!cash) return res.status(400).json({error:'Nenhum caixa aberto.'});
  const sales=db.prepare("SELECT COALESCE(SUM(p.amount_cents),0) total FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.cash_id=? AND p.method='DINHEIRO' AND s.status='COMPLETED'").get(cash.id).total;
  const moves=db.prepare("SELECT COALESCE(SUM(CASE WHEN kind='SUPRIMENTO' THEN amount_cents ELSE -amount_cents END),0) total FROM cash_movements WHERE cash_id=?").get(cash.id).total;
  const expected=cash.opening_cents+sales+moves, counted=money(req.body.counted);
  db.prepare("UPDATE cash_sessions SET closing_cents=?,expected_cents=?,difference_cents=?,status='CLOSED' WHERE id=?").run(counted,expected,counted-expected,cash.id);
  audit(req.user.id,'CAIXA_FECHADO',`Caixa ${cash.id}; esperado ${expected}; contado ${counted}`);
  res.json({expected:cents(expected),counted:cents(counted),difference:cents(counted-expected)});
});

app.post('/api/sales', auth, (req,res) => {
  const {items,payments}=req.body;
  if(!Array.isArray(items)||!items.length||!Array.isArray(payments)||!payments.length) return res.status(400).json({error:'Venda sem itens ou pagamentos.'});
  const cash=db.prepare("SELECT * FROM cash_sessions WHERE operator_id=? AND status='OPEN'").get(req.user.id);
  if(!cash) return res.status(400).json({error:'É necessário abrir o caixa.'});
  const tx=db.transaction(()=>{
    let total=0; const normalized=[];
    for(const item of items){
      const p=db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(Number(item.productId));
      const qty=Number(item.quantity);
      if(!p||!Number.isFinite(qty)||qty<=0||p.stock<qty) throw new Error(`Produto indisponível ou estoque insuficiente: ${p?.name||item.productId}`);
      const line=Math.round(p.price_cents*qty); total+=line; normalized.push({p,qty,line});
    }
    const paid=payments.reduce((s,p)=>s+money(p.amount),0);
    if(paid<total) throw new Error('Valor pago insuficiente.');
    const summary=payments.map(p=>`${p.method}: R$ ${Number(p.amount).toFixed(2)}`).join(' | ');
    const sale=db.prepare("INSERT INTO sales(cash_id,operator_id,total_cents,payment_summary) VALUES(?,?,?,?)").run(cash.id,req.user.id,total,summary);
    for(const x of normalized){
      db.prepare('INSERT INTO sale_items(sale_id,product_id,product_name,barcode,quantity,unit_price_cents,total_cents) VALUES(?,?,?,?,?,?,?)')
        .run(sale.lastInsertRowid,x.p.id,x.p.name,x.p.barcode,x.qty,x.p.price_cents,x.line);
      db.prepare('UPDATE products SET stock=stock-?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(x.qty,x.p.id);
    }
    for(const p of payments) db.prepare('INSERT INTO payments(sale_id,method,amount_cents) VALUES(?,?,?)').run(sale.lastInsertRowid,p.method,money(p.amount));
    audit(req.user.id,'VENDA_FINALIZADA',`Venda ${sale.lastInsertRowid}; total ${total}`);
    return {id:sale.lastInsertRowid,total:cents(total),change:cents(paid-total)};
  });
  try { res.json(tx()); } catch(e){fail(res,e); }
});
app.get('/api/sales', auth, (req,res) => {
  const own=req.user.role==='FUNCIONARIO';
  const rows=own
    ? db.prepare('SELECT s.*,u.full_name operator FROM sales s JOIN users u ON u.id=s.operator_id WHERE s.operator_id=? ORDER BY s.id DESC LIMIT 300').all(req.user.id)
    : db.prepare('SELECT s.*,u.full_name operator FROM sales s JOIN users u ON u.id=s.operator_id ORDER BY s.id DESC LIMIT 500').all();
  res.json(rows.map(s=>({...s,total:cents(s.total_cents)})));
});
app.get('/api/sales/:id', auth, (req,res) => {
  const sale=db.prepare('SELECT s.*,u.full_name operator FROM sales s JOIN users u ON u.id=s.operator_id WHERE s.id=?').get(req.params.id);
  if(!sale || (req.user.role==='FUNCIONARIO'&&sale.operator_id!==req.user.id)) return res.status(404).json({error:'Venda não encontrada.'});
  const items=db.prepare('SELECT * FROM sale_items WHERE sale_id=?').all(sale.id);
  const payments=db.prepare('SELECT method,amount_cents FROM payments WHERE sale_id=?').all(sale.id).map(p=>({...p,amount:cents(p.amount_cents)}));
  res.json({sale:{...sale,total:cents(sale.total_cents)},items:items.map(i=>({...i,unitPrice:cents(i.unit_price_cents),total:cents(i.total_cents)})),payments});
});
app.get('/api/sales/:id/pdf', auth, (req,res) => {
  const sale=db.prepare('SELECT s.*,u.full_name operator FROM sales s JOIN users u ON u.id=s.operator_id WHERE s.id=?').get(req.params.id);
  if(!sale || (req.user.role==='FUNCIONARIO'&&sale.operator_id!==req.user.id)) return res.status(404).end();
  const items=db.prepare('SELECT * FROM sale_items WHERE sale_id=?').all(sale.id);
  res.setHeader('Content-Type','application/pdf'); res.setHeader('Content-Disposition',`inline; filename=venda-${sale.id}.pdf`);
  const doc=new PDFDocument({size:'A6',margin:24}); doc.pipe(res);
  doc.fontSize(13).text('COMPROVANTE DE VENDA',{align:'center'}).moveDown(.5);
  doc.fontSize(9).text(`Venda: ${sale.id}`).text(`Data: ${sale.created_at}`).text(`Operador: ${sale.operator}`).moveDown();
  items.forEach(i=>doc.text(`${i.quantity} x ${i.product_name}  R$ ${cents(i.total_cents).toFixed(2)}`));
  doc.moveDown().fontSize(11).text(`TOTAL: R$ ${cents(sale.total_cents).toFixed(2)}`,{align:'right'});
  doc.fontSize(8).moveDown().text('Comprovante não fiscal. Documento fiscal depende de integração autorizada.',{align:'center'});
  doc.end();
});

app.get('/api/audit', auth, fiscal, (req,res)=>res.json(db.prepare('SELECT a.*,u.username,u.full_name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 500').all()));
app.get('/api/authorizations', auth, fiscal, (req,res)=>res.json(db.prepare(`SELECT a.*,r.username requester,f.username fiscal FROM authorizations a JOIN users r ON r.id=a.requester_id JOIN users f ON f.id=a.fiscal_id ORDER BY a.id DESC LIMIT 300`).all()));
app.get('/api/backup', auth, fiscal, (req,res)=>{
  const file=path.resolve(process.env.DATABASE_FILE||'./data/supermercado.sqlite');
  db.pragma('wal_checkpoint(FULL)');
  res.download(file,'backup-supermercado.sqlite');
});
app.get('/api/reports/summary', auth, fiscal, (req,res)=>{
  const products=db.prepare('SELECT COUNT(*) count,COALESCE(SUM(stock*price_cents),0) inventory FROM products WHERE active=1').get();
  const sales=db.prepare("SELECT COALESCE(SUM(total_cents),0) total,COUNT(*) qty FROM sales WHERE status='COMPLETED'").get();
  res.json({products:products.count,inventoryValue:cents(products.inventory),sales:cents(sales.total),saleCount:sales.qty});
});

app.get('*',(req,res)=>res.sendFile(path.join(__dirname,'..','public','index.html')));
app.listen(PORT,()=>console.log(`Supermercado ERP disponível em http://localhost:${PORT}`));
