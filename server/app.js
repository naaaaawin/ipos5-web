import express from 'express';
import cors from 'cors';
import { pool } from './db.js';
const app = express();
app.use(cors({ origin: (origin, cb) => { const allowed = (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',').map(s=>s.trim()); if (!origin || allowed.includes('*') || allowed.includes(origin)) return cb(null, true); cb(new Error('Origin not allowed by CORS')); } }));
app.use(express.json());
const asyncRoute = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
app.get('/api/health', asyncRoute(async (_req,res) => { await pool.query('SELECT 1'); res.json({ok:true,database:'connected'}); }));
app.get('/api/settings', asyncRoute(async (_req,res)=>{ const [[row]]=await pool.query('SELECT company_name,hpp_method,currency FROM company_settings WHERE id=1'); res.json(row||{company_name:'Toko Utama',hpp_method:'MOVING_AVERAGE',currency:'IDR'}); }));
app.put('/api/settings', asyncRoute(async (req,res)=>{ const {company_name='Toko Utama',hpp_method='MOVING_AVERAGE'}=req.body; if(!['MOVING_AVERAGE','FIFO'].includes(hpp_method)) return res.status(400).json({error:'Metode HPP tidak valid'}); await pool.query('INSERT INTO company_settings(id,company_name,hpp_method) VALUES(1,?,?) ON DUPLICATE KEY UPDATE company_name=VALUES(company_name),hpp_method=VALUES(hpp_method)',[company_name,hpp_method]); res.json({message:'Pengaturan perusahaan disimpan',company_name,hpp_method}); }));
app.get('/api/dashboard', asyncRoute(async (_req,res) => {
 const [[sales]] = await pool.query("SELECT COALESCE(SUM(total),0) today_sales, COUNT(*) today_transactions FROM sales WHERE DATE(created_at)=CURDATE() AND status='PAID'");
 const [[products]] = await pool.query('SELECT COUNT(*) total_products, SUM(stock <= min_stock) low_stock FROM products WHERE is_active=1');
 const [recent] = await pool.query('SELECT id, invoice_no, customer_name, total, payment_method, created_at FROM sales ORDER BY id DESC LIMIT 8');
 res.json({sales,products,recent});
}));
app.get('/api/products', asyncRoute(async (_req,res)=>{ const [rows]=await pool.query('SELECT p.*, c.name category_name FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.is_active=1 ORDER BY p.name'); res.json(rows); }));
app.post('/api/products', asyncRoute(async (req,res)=>{
 const {sku,name,category_id,unit='pcs',buy_price=0,sell_price,stock=0,min_stock=0,barcode=null}=req.body;
 if(!sku||!name||sell_price===undefined) return res.status(400).json({error:'SKU, nama barang, dan harga jual wajib diisi'});
 const [r]=await pool.query('INSERT INTO products (sku,name,category_id,unit,buy_price,average_cost,sell_price,stock,min_stock,barcode) VALUES (?,?,?,?,?,?,?,?,?,?)',[sku,name,category_id||null,unit,buy_price,buy_price,sell_price,stock,min_stock,barcode]);
 if(Number(stock)>0) await pool.query('INSERT INTO inventory_cost_layers(product_id,source_type,qty_in,qty_remaining,unit_cost) VALUES(?,?,?,?,?)',[r.insertId,'OPENING',stock,stock,buy_price]);
 res.status(201).json({id:r.insertId,message:'Barang berhasil ditambahkan'});
}));
app.put('/api/products/:id', asyncRoute(async (req,res)=>{
 const {sku,name,category_id,unit,buy_price=0,sell_price,stock=0,min_stock=0,barcode=null}=req.body;
 await pool.query('UPDATE products SET sku=?,name=?,category_id=?,unit=?,buy_price=?,sell_price=?,stock=?,min_stock=?,barcode=? WHERE id=?',[sku,name,category_id||null,unit,buy_price,sell_price,stock,min_stock,barcode,req.params.id]); res.json({message:'Barang diperbarui'});
}));
app.delete('/api/products/:id', asyncRoute(async (req,res)=>{ await pool.query('UPDATE products SET is_active=0 WHERE id=?',[req.params.id]); res.json({message:'Barang dinonaktifkan'}); }));
app.get('/api/categories', asyncRoute(async (_req,res)=>{const [r]=await pool.query('SELECT * FROM categories ORDER BY name');res.json(r);}));
app.get('/api/sales', asyncRoute(async (_req,res)=>{const [r]=await pool.query('SELECT * FROM sales ORDER BY id DESC LIMIT 100');res.json(r);}));
app.post('/api/inventory/receive', asyncRoute(async (req,res)=>{
 const {product_id,qty,unit_cost,reference='PENERIMAAN'}=req.body; const q=Number(qty),cost=Number(unit_cost); if(!product_id||!Number.isFinite(q)||!(q>0)||!Number.isFinite(cost)||cost<0) return res.status(400).json({error:'Barang, jumlah, dan biaya per unit wajib valid'}); const c=await pool.getConnection(); try{await c.beginTransaction(); const [[p]]=await c.query('SELECT id,stock,average_cost FROM products WHERE id=? AND is_active=1 FOR UPDATE',[product_id]); if(!p) throw new Error('Barang tidak ditemukan'); const oldQty=Number(p.stock),oldCost=Number(p.average_cost),newAvg=oldQty>0?((oldQty*oldCost+q*cost)/(oldQty+q)):cost; await c.query('UPDATE products SET stock=stock+?,buy_price=?,average_cost=? WHERE id=?',[q,cost,newAvg,product_id]); await c.query("INSERT INTO inventory_cost_layers(product_id,source_type,qty_in,qty_remaining,unit_cost) VALUES(?,'PURCHASE',?,?,?)",[product_id,q,q,cost]); await c.query("INSERT INTO stock_movements(product_id,ref_type,ref_id,qty_change,unit_cost,note) VALUES(?,'RECEIVE',0,?,?,?)",[product_id,q,cost,reference]); await c.commit(); res.json({message:'Penerimaan stok berhasil',average_cost:Number(newAvg.toFixed(2))});}catch(e){await c.rollback();throw e;}finally{c.release();}
}));
app.post('/api/sales', asyncRoute(async (req,res)=>{
 const {items,customer_name='Umum',payment_method='CASH',paid}=req.body; if(!Array.isArray(items)||!items.length) return res.status(400).json({error:'Keranjang masih kosong'}); const conn=await pool.getConnection();
 try { await conn.beginTransaction(); const [[setting]]=await conn.query("SELECT hpp_method FROM company_settings WHERE id=1"); const method=setting?.hpp_method||'MOVING_AVERAGE'; let subtotal=0,totalCogs=0; const normalized=[];
  for(const item of items){ const [rows]=await conn.query('SELECT id,name,sell_price,stock,average_cost,buy_price FROM products WHERE id=? AND is_active=1 FOR UPDATE',[item.product_id]); if(!rows.length) throw new Error('Barang tidak ditemukan'); const p=rows[0],qty=Number(item.qty); if(!(qty>0)||!Number.isFinite(qty)) throw new Error('Jumlah barang tidak valid'); if(Number(p.stock)<qty) throw new Error(`Stok ${p.name} tidak mencukupi`); const line=Number(p.sell_price)*qty; let cogs=0;
   if(method==='FIFO'){ let remaining=qty; const [layers]=await conn.query('SELECT id,qty_remaining,unit_cost FROM inventory_cost_layers WHERE product_id=? AND qty_remaining>0 ORDER BY created_at,id FOR UPDATE',[p.id]); for(const layer of layers){if(remaining<=0)break; const take=Math.min(remaining,Number(layer.qty_remaining)); cogs+=take*Number(layer.unit_cost); remaining-=take; await conn.query('UPDATE inventory_cost_layers SET qty_remaining=qty_remaining-? WHERE id=?',[take,layer.id]);} if(remaining>0.000001) throw new Error(`Lapisan biaya FIFO ${p.name} tidak mencukupi. Lakukan saldo awal/penerimaan stok.`); } else { cogs=qty*(Number(p.average_cost)||Number(p.buy_price)); let remaining=qty; const [layers]=await conn.query('SELECT id,qty_remaining FROM inventory_cost_layers WHERE product_id=? AND qty_remaining>0 ORDER BY created_at,id FOR UPDATE',[p.id]); for(const layer of layers){if(remaining<=0)break; const take=Math.min(remaining,Number(layer.qty_remaining)); remaining-=take; await conn.query('UPDATE inventory_cost_layers SET qty_remaining=qty_remaining-? WHERE id=?',[take,layer.id]);} if(remaining>0.000001) throw new Error(`Lapisan stok ${p.name} tidak mencukupi. Periksa saldo awal persediaan.`); }
   subtotal+=line; totalCogs+=cogs; normalized.push({p,qty,line,cogs,unitCost:cogs/qty}); }
  const total=subtotal; if(Number(paid)<total) throw new Error('Pembayaran kurang dari total transaksi'); const invoice='INV-'+Date.now(); const [sale]=await conn.query('INSERT INTO sales(invoice_no,customer_name,subtotal,discount,total,total_cogs,paid,change_amount,payment_method,status) VALUES(?,?,?,?,?,?,?,?,?,?)',[invoice,customer_name,subtotal,0,total,totalCogs,paid,Number(paid)-total,payment_method,'PAID']);
  for(const x of normalized){ await conn.query('INSERT INTO sale_items(sale_id,product_id,product_name,qty,price,unit_cost,cogs_total,subtotal) VALUES(?,?,?,?,?,?,?,?)',[sale.insertId,x.p.id,x.p.name,x.qty,x.p.sell_price,x.unitCost,x.cogs,x.line]); await conn.query('UPDATE products SET stock=stock-? WHERE id=?',[x.qty,x.p.id]); await conn.query('INSERT INTO stock_movements(product_id,ref_type,ref_id,qty_change,unit_cost,note) VALUES(?,?,?,?,?,?)',[x.p.id,'SALE',sale.insertId,-x.qty,x.unitCost,invoice]); }
  await conn.commit(); res.status(201).json({id:sale.insertId,invoice_no:invoice,subtotal,total,total_cogs:totalCogs,gross_profit:total-totalCogs,hpp_method:method,paid,change:Number(paid)-total,message:'Transaksi berhasil disimpan'});
 } catch(e){await conn.rollback(); throw e;} finally{conn.release();}
}));
app.get('/api/reports/profit', asyncRoute(async (req,res)=>{ const from=req.query.from||new Date().toISOString().slice(0,10); const to=req.query.to||from; const [[r]]=await pool.query("SELECT COALESCE(SUM(total),0) revenue,COALESCE(SUM(total_cogs),0) cogs,COALESCE(SUM(total-total_cogs),0) gross_profit,COUNT(*) transactions FROM sales WHERE status='PAID' AND DATE(created_at) BETWEEN ? AND ?",[from,to]); res.json({from,to,...r}); }));
app.use((err,_req,res,_next)=>{console.error(err);res.status(400).json({error:err.message||'Terjadi kesalahan server'});});
export default app;
