import { useEffect, useState } from 'react';
type Api = (path: string, method?: string, body?: any) => Promise<any>;
const fmt = (n: any) => Number(n).toFixed(2);
const today = () => new Date().toISOString().slice(0, 10);
const VIEWS = [['pos', 'Caisse', 'sale.create'], ['dash', 'Tableau de bord', 'report.read'], ['prod', 'Produits', 'product.write'], ['stock', 'Stock', 'stock.read'], ['sales', 'Ventes', 'report.read'], ['buy', 'Achats', 'purchase.write'], ['exp', 'Dépenses', 'finance.write'], ['users', 'Utilisateurs', 'user.manage']] as const;
const fail = (e: Error) => alert(e.message);
const ICON: Record<string, string> = { pos: '🧾', dash: '📊', prod: '📦', stock: '🏷️', sales: '💳', buy: '🚚', exp: '💸', users: '👥' };

export default function App() {
  const [auth, setAuth] = useState<any>(null); const [branchId, setBranchId] = useState(0);
  const [view, setView] = useState(''); const [msg, setMsg] = useState('');
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('theme', theme); }, [theme]);
  const api: Api = async (path, method = 'GET', body) => {
    const r = await fetch('/api' + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (auth?.token || ''), 'x-branch-id': String(branchId) }, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Erreur'); return d;
  };
  const login = async (e: any) => { e.preventDefault(); const f = new FormData(e.target);
    try { const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: f.get('u'), password: f.get('p') }) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error);
      setAuth(d); setBranchId(d.branches[0]?.id || 0); setView(VIEWS.find(v => d.user.perms.includes(v[2]))?.[0] || ''); setMsg('');
    } catch (err: any) { setMsg(err.message); } };

  if (!auth) return <form onSubmit={login} className="card login">
    <h2>Connexion</h2><input name="u" placeholder="Utilisateur" /><input name="p" type="password" placeholder="Mot de passe" /><button>Entrer</button>{msg && <div className="msg">{msg}</div>}</form>;

  const allowed = VIEWS.filter(v => auth.user.perms.includes(v[2]));
  return <div className="app">
    <aside className="side"><div className="brand">🛒 Supermarché</div>
      <select value={branchId} onChange={e => setBranchId(Number(e.target.value))}>{auth.branches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
      <nav>{allowed.map(v => <button key={v[0]} className={view === v[0] ? 'on' : ''} onClick={() => setView(v[0])}>{ICON[v[0]]} {v[1]}</button>)}</nav>
      <div className="who"><b>{auth.user.name}</b><span>{auth.user.role}</span><button className="alt" onClick={() => setTheme(t => t === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? '☀️ Mode clair' : '🌙 Mode sombre'}</button><button onClick={() => setAuth(null)}>Déconnexion</button></div></aside>
    <section className="content"><h1>{allowed.find(v => v[0] === view)?.[1]}</h1>
    <div key={branchId + view}>
      {view === 'pos' && <Pos api={api} />}{view === 'dash' && <Dash api={api} />}{view === 'prod' && <Products api={api} />}{view === 'stock' && <Stock api={api} />}{view === 'sales' && <Sales api={api} perms={auth.user.perms} />}{view === 'buy' && <Purchases api={api} />}{view === 'exp' && <Expenses api={api} />}{view === 'users' && <Users api={api} />}
    </div></section></div>;
}

function Dash({ api }: { api: Api }) {
  const [d, setD] = useState<any>(null); const [from, setFrom] = useState(new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10)); const [to, setTo] = useState(today());
  const load = () => api(`/dashboard?from=${from}&to=${to}`).then(r => setD({ ...r, from, to })).catch(fail);
  useEffect(() => { load(); }, []);
  return <div>
    <div className="card" style={{ marginBottom: 16 }}>Du <input type="date" value={from} onChange={e => setFrom(e.target.value)} /> au <input type="date" value={to} onChange={e => setTo(e.target.value)} /> <button onClick={load}>Afficher</button></div>
    {d && <><div className="card">
      <div className="kpi">Chiffre d'affaires<b>{fmt(d.revenue)}</b></div><div className="kpi">Ventes<b>{d.salesCount}</b></div>
      <div className="kpi">Dépenses<b>{fmt(d.expenses)}</b></div><div className="kpi">Marge estimée<b>{fmt(d.estimatedMargin)}</b></div></div>
      <div className="card" style={{ marginTop: 16 }}><h3>Ventes par jour</h3><Chart from={d.from} to={d.to} rows={d.salesByDay || []} /></div>
      <div className="card" style={{ marginTop: 16 }}><h3>Stock faible ou en rupture</h3>
        {d.lowStock.length ? <table><tbody>{d.lowStock.map((r: any) => <tr key={r.id}><td>{r.name}</td><td>{fmt(r.qty)} / seuil {fmt(r.minStock)}</td></tr>)}</tbody></table> : <p>Aucune alerte (définissez des seuils dans l'écran Stock).</p>}</div>
      <div className="card" style={{ marginTop: 16 }}><h3>Produits les plus vendus</h3>{d.topProducts?.length ? <table><tbody>{d.topProducts.map((r: any, i: number) => <tr key={i}><td>{r.name}</td><td>{fmt(r.qty)} vendus</td><td>{fmt(r.revenue)}</td></tr>)}</tbody></table> : <p>Aucune vente sur la période.</p>}</div>
      <div className="card" style={{ marginTop: 16 }}><h3>Péremption sous 30 jours</h3>
        {d.expiringSoon.length ? <table><tbody>{d.expiringSoon.map((r: any, i: number) => <tr key={i}><td>{r.name}</td><td>Lot {r.lotNumber}</td><td>{String(r.expiryDate).slice(0, 10)}</td><td>{fmt(r.quantity)}</td></tr>)}</tbody></table> : <p>Aucun produit concerné.</p>}</div></>}
  </div>;
}

function Products({ api }: { api: Api }) {
  const [rows, setRows] = useState<any[]>([]); const [cats, setCats] = useState<any[]>([]); const [f, setF] = useState<any>({});
  const load = () => { api('/stock').then(setRows).catch(fail); api('/categories').then(setCats).catch(fail); };
  useEffect(load, []);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const newCat = () => { const name = prompt('Nom de la catégorie'); if (name) api('/categories', 'POST', { name }).then(load).catch(fail); };
  const create = () => api('/products', 'POST', { sku: f.sku, barcode: f.barcode || undefined, name: f.name, categoryId: Number(f.cat || cats[0]?.id), purchasePrice: Number(f.cost || 0), salePrice: Number(f.price) }).then(() => { setF({}); load(); }).catch(fail);
  const price = (r: any) => { const v = prompt(`Nouveau prix de vente — ${r.name}`, r.salePrice); if (v) api(`/products/${r.id}/price`, 'PATCH', { salePrice: Number(v) }).then(load).catch(fail); };
  return <div>
    <div className="card" style={{ marginBottom: 16 }}><h3>Nouveau produit</h3>
      <input placeholder="SKU" value={f.sku || ''} onChange={set('sku')} /> <input placeholder="Code-barres" value={f.barcode || ''} onChange={set('barcode')} /> <input placeholder="Nom" value={f.name || ''} onChange={set('name')} />{' '}
      <select value={f.cat || ''} onChange={set('cat')}>{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>{' '}
      <input style={{ width: 90 }} placeholder="Prix achat" value={f.cost || ''} onChange={set('cost')} /> <input style={{ width: 90 }} placeholder="Prix vente" value={f.price || ''} onChange={set('price')} /> <button onClick={create}>Créer</button> <button className="alt" onClick={newCat}>+ Catégorie</button></div>
    <div className="card"><table><thead><tr><th>SKU</th><th>Nom</th><th>Catégorie</th><th>Achat</th><th>Vente</th><th></th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.id}><td>{r.sku}</td><td>{r.name}</td><td>{r.category}</td><td>{fmt(r.purchasePrice)}</td><td>{fmt(r.salePrice)}</td><td><button className="alt" onClick={() => price(r)}>Changer le prix</button></td></tr>)}</tbody></table></div></div>;
}

function Stock({ api }: { api: Api }) {
  const [rows, setRows] = useState<any[]>([]);
  const load = () => api('/stock').then(setRows).catch(fail); useEffect(() => { load(); }, []);
  const adjust = (r: any) => { const q = prompt(`Ajustement pour ${r.name} (ex : -3 ou 10)`); if (!q) return; const reason = prompt('Motif (obligatoire)'); if (!reason) return;
    api('/stock/adjust', 'POST', { productId: r.id, qty: Number(q), reason }).then(load).catch(fail); };
  const min = (r: any) => { const v = prompt(`Seuil d'alerte pour ${r.name}`, r.minStock); if (v !== null) api('/stock/min', 'PUT', { productId: r.id, minStock: Number(v) }).then(load).catch(fail); };
  return <div><div className="card"><table><thead><tr><th>Produit</th><th>Stock</th><th>Seuil</th><th></th></tr></thead>
    <tbody>{rows.map(r => <tr key={r.id} className={r.minStock > 0 && r.stock <= r.minStock ? 'low' : ''}><td>{r.name}</td><td>{fmt(r.stock)}</td><td>{fmt(r.minStock)}</td>
      <td><button onClick={() => adjust(r)}>Ajuster</button> <button className="alt" onClick={() => min(r)}>Seuil</button></td></tr>)}</tbody></table></div></div>;
}

function Pos({ api }: { api: Api }) {
  const [session, setSession] = useState<any>(null); const [q, setQ] = useState(''); const [found, setFound] = useState<any[]>([]);
  const [cart, setCart] = useState<{ p: any; qty: number }[]>([]); const [tendered, setTendered] = useState(''); const [msg, setMsg] = useState('');
  const safe = (fn: () => Promise<any>) => fn().catch((e: Error) => setMsg(e.message));
  const [all, setAll] = useState<any[]>([]); const [cats, setCats] = useState<any[]>([]); const [cat, setCat] = useState(0);
  const loadAll = () => api('/products?categoryId=' + cat).then(setAll).catch(() => {});
  useEffect(() => { safe(async () => setSession(await api('/cash/current'))); api('/categories').then(setCats).catch(() => {}); }, []);
  useEffect(() => { loadAll(); }, [cat]);
  const add = (p: any) => { if (p.stock <= 0 || p.blocked) return setMsg(`${p.name} indisponible`);
    setCart(c => c.find(l => l.p.id === p.id) ? c.map(l => l.p.id === p.id ? { ...l, qty: l.qty + 1 } : l) : [...c, { p, qty: 1 }]); };
  const search = () => safe(async () => { const r = await api('/products?q=' + encodeURIComponent(q)); if (r.length === 1) { add(r[0]); setFound([]); } else setFound(r); setQ(''); });
  const total = cart.reduce((s, l) => s + l.p.price * l.qty, 0);
  const [method, setMethod] = useState('CASH'); const [ref, setRef] = useState(''); const [lastId, setLastId] = useState(0);
  const pay = () => safe(async () => { const amount = Math.round(total * 100) / 100;
    const pm = method === 'CASH' ? { method, amount, tendered: Number(tendered || total) } : { method, amount, externalRef: ref || undefined };
    const s = await api('/sales', 'POST', { items: cart.map(l => ({ productId: l.p.id, quantity: l.qty })), payments: [pm] });
    setMsg(`Vente ${s.reference} enregistrée. Monnaie à rendre : ${fmt(s.change)}`); setCart([]); setTendered(''); setRef(''); setLastId(s.id); printReceipt(api, s.id).catch(() => {}); loadAll(); });
  const openCash = () => { const a = prompt('Fond de caisse ?', '0'); if (a !== null) safe(async () => setSession(await api('/cash/open', 'POST', { openingAmount: Number(a) }))); };
  const closeCash = () => { const a = prompt('Montant compté en caisse ?'); if (a !== null) safe(async () => { const s = await api('/cash/close', 'POST', { countedAmount: Number(a) }); setSession(null); setMsg(`Caisse clôturée. Écart : ${s.difference}`); }); };
  return <main>
    <div className="card" style={{ gridColumn: '1/-1' }}>Caisse : {session ? 'ouverte' : 'fermée'} {session ? <button className="alt" onClick={closeCash}>Clôturer la caisse</button> : <button onClick={openCash}>Ouvrir la caisse</button>}</div>
    <div className="card"><input autoFocus style={{ width: '100%', fontSize: 17 }} placeholder="Scanner un code-barres ou chercher un produit…" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === 'Enter' && search()} />
      <div className="chips"><button className={'chip' + (cat === 0 ? ' on' : '')} onClick={() => { setCat(0); setFound([]); }}>Tous</button>{cats.map(c => <button key={c.id} className={'chip' + (cat === c.id ? ' on' : '')} onClick={() => { setCat(c.id); setFound([]); }}>{c.name}</button>)}</div>
      <div className="tiles">{(found.length ? found : all).map(p => <button key={p.id} className={'tile' + (p.stock <= 0 ? ' out' : '')} onClick={() => { add(p); setFound([]); }}><b>{p.name}</b><span>{fmt(p.price)}</span><small>Stock {p.stock}</small></button>)}</div></div>
    <div className="card"><h3>Panier</h3>
      {cart.map(l => <div className="row" key={l.p.id}><span>{l.p.name}</span>
        <input type="number" min={1} style={{ width: 60 }} value={l.qty} onChange={e => setCart(c => c.map(x => x.p.id === l.p.id ? { ...x, qty: Math.max(1, Number(e.target.value)) } : x))} />
        <span>{fmt(l.p.price * l.qty)}</span><button className="alt" onClick={() => setCart(c => c.filter(x => x.p.id !== l.p.id))}>✕</button></div>)}
      <div className="total">Total : {fmt(total)}</div>
      <select value={method} onChange={e => setMethod(e.target.value)}><option value="CASH">Espèces</option><option value="MOBILE_MONEY">Mobile Money</option><option value="CARD">Carte</option></select>{' '}
      {method === 'CASH' ? <input placeholder="Espèces reçues" value={tendered} onChange={e => setTendered(e.target.value)} /> : <input placeholder="Référence transaction" value={ref} onChange={e => setRef(e.target.value)} />}{' '}
      <button disabled={!cart.length || !session} onClick={pay}>Valider le paiement</button>
      {!session && <div className="msg">Ouvrez la caisse pour vendre.</div>}{lastId > 0 && <button className="alt" onClick={() => printReceipt(api, lastId).catch(fail)}>Réimprimer le reçu</button>}{msg && <div className="msg">{msg}</div>}</div>
  </main>;
}

const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
async function printReceipt(api: Api, id: number) {
  const r = await api('/sales/' + id);
  const rows = r.items.map((i: any) => `<tr><td>${esc(i.name)}<br>${i.qty} × ${fmt(i.unitPrice)}</td><td align="right">${fmt(i.lineTotal)}</td></tr>`).join('');
  const pays = r.payments.map((p: any) => `<div>${esc(p.method)} : ${fmt(p.amount)}${p.change ? ` (rendu ${fmt(p.change)})` : ''}</div>`).join('');
  const html = `<html><body style="font:12px monospace;width:72mm;margin:0"><div style="text-align:center"><b>${esc(r.branch.name)}</b><br>${esc(r.branch.address)}</div><div>${new Date(r.date).toLocaleString('fr-FR')}<br>${esc(r.reference)}<br>Caissier : ${esc(r.cashier)}${r.status !== 'COMPLETED' ? `<br><b>*** ${esc(r.status)} ***</b>` : ''}</div><hr><table width="100%">${rows}</table><hr><div>Remises : ${fmt(r.discountTotal)}<br>Taxes incluses : ${fmt(r.taxTotal)}</div><div style="font-size:16px"><b>TOTAL : ${fmt(r.total)}</b></div>${pays}<hr><div style="text-align:center">Merci de votre visite</div></body></html>`;
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:0;height:0;border:0'; document.body.appendChild(f);
  const d = f.contentDocument!; d.open(); d.write(html); d.close(); f.contentWindow!.focus(); f.contentWindow!.print(); setTimeout(() => f.remove(), 3000);
}

function Sales({ api, perms }: { api: Api; perms: string[] }) {
  const [from, setFrom] = useState(today()); const [to, setTo] = useState(today()); const [rows, setRows] = useState<any[]>([]);
  const load = () => api(`/sales?from=${from}&to=${to}`).then(setRows).catch(fail); useEffect(() => { load(); }, []);
  const cancel = (r: any) => { const reason = prompt(`Motif d'annulation de ${r.reference}`); if (reason) api(`/sales/${r.id}/cancel`, 'POST', { reason }).then(load).catch(fail); };
  const csv = () => { const t = ['Référence;Date;Caissier;Statut;Paiement;Total', ...rows.map(r => [r.reference, new Date(r.createdAt).toLocaleString('fr-FR'), r.cashier, r.status, r.methods, r.total].join(';'))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + t], { type: 'text/csv' })); a.download = `ventes_${from}_${to}.csv`; a.click(); };
  return <div><div className="card" style={{ marginBottom: 16 }}>Du <input type="date" value={from} onChange={e => setFrom(e.target.value)} /> au <input type="date" value={to} onChange={e => setTo(e.target.value)} /> <button onClick={load}>Afficher</button> <button className="alt" onClick={csv} disabled={!rows.length}>Exporter CSV</button></div>
    <div className="card"><table><thead><tr><th>Référence</th><th>Date</th><th>Caissier</th><th>Paiement</th><th>Total</th><th>Statut</th><th></th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.id}><td>{r.reference}</td><td>{new Date(r.createdAt).toLocaleString('fr-FR')}</td><td>{r.cashier}</td><td>{r.methods}</td><td>{fmt(r.total)}</td><td>{r.status}</td>
        <td>{perms.includes('sale.create') && <button className="alt" onClick={() => printReceipt(api, r.id).catch(fail)}>Reçu</button>} {r.status === 'COMPLETED' && perms.includes('sale.cancel') && <button onClick={() => cancel(r)}>Annuler</button>}</td></tr>)}</tbody></table></div></div>;
}

function Purchases({ api }: { api: Api }) {
  const [sup, setSup] = useState<any[]>([]); const [prods, setProds] = useState<any[]>([]); const [hist, setHist] = useState<any[]>([]);
  const [supplierId, setSupplierId] = useState(0); const [invoiceRef, setInvoiceRef] = useState(''); const [lines, setLines] = useState<any[]>([]);
  const load = () => { api('/suppliers').then(s => { setSup(s); setSupplierId(x => x || s[0]?.id || 0); }).catch(fail); api('/stock').then(setProds).catch(fail); api('/purchases').then(setHist).catch(fail); };
  useEffect(load, []);
  const upd = (i: number, k: string, v: any) => setLines(l => l.map((x, j) => j === i ? { ...x, [k]: v } : x));
  const newSup = () => { const name = prompt('Nom du fournisseur'); if (name) api('/suppliers', 'POST', { name }).then(load).catch(fail); };
  const submit = () => api('/purchases/receive', 'POST', { supplierId, invoiceRef: invoiceRef || undefined, items: lines.map(l => ({ productId: Number(l.productId), qty: Number(l.qty), unitCost: Number(l.unitCost), lotNumber: l.lot || undefined, expiryDate: l.exp || undefined })) }).then(() => { setLines([]); setInvoiceRef(''); load(); }).catch(fail);
  return <div><div className="card" style={{ marginBottom: 16 }}><h3>Réception de marchandises</h3>
    <select value={supplierId} onChange={e => setSupplierId(Number(e.target.value))}>{sup.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select> <button className="alt" onClick={newSup}>+ Fournisseur</button> <input placeholder="N° facture" value={invoiceRef} onChange={e => setInvoiceRef(e.target.value)} />
    {lines.map((l, i) => <div className="row" key={i}><select value={l.productId} onChange={e => upd(i, 'productId', e.target.value)}>{prods.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <input style={{ width: 70 }} placeholder="Qté" value={l.qty} onChange={e => upd(i, 'qty', e.target.value)} /><input style={{ width: 90 }} placeholder="Coût unit." value={l.unitCost} onChange={e => upd(i, 'unitCost', e.target.value)} />
      <input style={{ width: 90 }} placeholder="Lot" value={l.lot} onChange={e => upd(i, 'lot', e.target.value)} /><input type="date" value={l.exp} onChange={e => upd(i, 'exp', e.target.value)} /><button className="alt" onClick={() => setLines(x => x.filter((_, j) => j !== i))}>✕</button></div>)}
    <p><button className="alt" onClick={() => setLines(l => [...l, { productId: prods[0]?.id, qty: '', unitCost: '', lot: '', exp: '' }])}>+ Ligne</button> <button disabled={!lines.length || !supplierId} onClick={submit}>Valider la réception</button></p></div>
    <div className="card"><h3>Historique</h3><table><tbody>{hist.map(p => <tr key={p.id}><td>{p.reference}</td><td>{p.supplier}</td><td>{p.lines}</td><td>{fmt(p.total)}</td><td>{new Date(p.createdAt).toLocaleDateString('fr-FR')}</td></tr>)}</tbody></table></div></div>;
}

function Expenses({ api }: { api: Api }) {
  const [rows, setRows] = useState<any[]>([]); const [f, setF] = useState<any>({ method: 'CASH' });
  const load = () => api('/expenses').then(setRows).catch(fail); useEffect(() => { load(); }, []);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const add = () => api('/expenses', 'POST', { category: f.category, description: f.description || undefined, amount: Number(f.amount), method: f.method }).then(() => { setF({ method: 'CASH' }); load(); }).catch(fail);
  return <div><div className="card" style={{ marginBottom: 16 }}><h3>Nouvelle dépense</h3>
    <input placeholder="Catégorie (loyer, électricité…)" value={f.category || ''} onChange={set('category')} /> <input placeholder="Description" value={f.description || ''} onChange={set('description')} /> <input style={{ width: 100 }} placeholder="Montant" value={f.amount || ''} onChange={set('amount')} />{' '}
    <select value={f.method} onChange={set('method')}><option value="CASH">Espèces</option><option value="MOBILE_MONEY">Mobile Money</option><option value="CARD">Carte</option></select> <button onClick={add}>Enregistrer</button></div>
    <div className="card"><table><tbody>{rows.map(r => <tr key={r.id}><td>{new Date(r.incurredAt).toLocaleDateString('fr-FR')}</td><td>{r.category}</td><td>{r.description}</td><td>{r.method}</td><td>{fmt(r.amount)}</td></tr>)}</tbody></table></div></div>;
}

function Users({ api }: { api: Api }) {
  const [users, setUsers] = useState<any[]>([]); const [roles, setRoles] = useState<any[]>([]); const [branches, setBranches] = useState<any[]>([]); const [audit, setAudit] = useState<any[]>([]); const [f, setF] = useState<any>({});
  const load = () => { api('/users').then(setUsers).catch(fail); api('/roles').then(setRoles).catch(fail); api('/branches').then(setBranches).catch(fail); api('/audit').then(setAudit).catch(fail); };
  useEffect(load, []);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const create = () => api('/users', 'POST', { username: f.username, fullName: f.fullName, password: f.password, roleId: Number(f.role || roles[0]?.id), branchIds: f.branch ? [Number(f.branch)] : [], allBranches: !!f.all }).then(() => { setF({}); load(); }).catch(fail);
  const toggle = (u: any) => api(`/users/${u.id}`, 'PATCH', { isActive: !u.isActive }).then(load).catch(fail);
  const reset = (u: any) => { const p = prompt(`Nouveau mot de passe pour ${u.username} (8 caractères minimum)`); if (p) api(`/users/${u.id}`, 'PATCH', { password: p }).then(() => alert('Mot de passe modifié')).catch(fail); };
  const newBranch = () => { const code = prompt('Code de la succursale (ex : SUC02)'); const name = code && prompt('Nom de la succursale'); if (code && name) api('/branches', 'POST', { code, name }).then(load).catch(fail); };
  return <div><div className="card" style={{ marginBottom: 16 }}><h3>Nouvel utilisateur</h3>
    <input placeholder="Identifiant" value={f.username || ''} onChange={set('username')} /> <input placeholder="Nom complet" value={f.fullName || ''} onChange={set('fullName')} /> <input type="password" placeholder="Mot de passe (8+)" value={f.password || ''} onChange={set('password')} />{' '}
    <select value={f.role || ''} onChange={set('role')}>{roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>{' '}
    <select value={f.branch || ''} onChange={set('branch')}><option value="">— succursale —</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>{' '}
    <label><input type="checkbox" checked={!!f.all} onChange={e => setF({ ...f, all: e.target.checked })} /> Toutes les succursales</label> <button onClick={create}>Créer</button> <button className="alt" onClick={newBranch}>+ Succursale</button></div>
    <div className="card"><table><thead><tr><th>Identifiant</th><th>Nom</th><th>Rôle</th><th>Succursales</th><th>Actif</th><th></th></tr></thead>
      <tbody>{users.map(u => <tr key={u.id}><td>{u.username}</td><td>{u.fullName}</td><td>{u.role}</td><td>{u.branches}</td><td>{u.isActive ? 'Oui' : 'Non'}</td><td><button className="alt" onClick={() => toggle(u)}>{u.isActive ? 'Désactiver' : 'Activer'}</button> <button className="alt" onClick={() => reset(u)}>Mot de passe</button></td></tr>)}</tbody></table></div>
    <div className="card" style={{ marginTop: 16 }}><h3>Journal d'audit (200 derniers)</h3><table><tbody>{audit.map(a => <tr key={a.id}><td>{new Date(a.at).toLocaleString('fr-FR')}</td><td>{a.user}</td><td>{a.action}</td><td>{a.entity}</td><td style={{ fontSize: 12 }}>{a.details ? JSON.stringify(a.details) : ''}</td></tr>)}</tbody></table></div></div>;
}


function Chart({ from, to, rows }: { from: string; to: string; rows: any[] }) {
  const map = new Map(rows.map(r => [r.day, Number(r.total)]));
  const pts: { d: string; v: number }[] = [];
  for (let t = new Date(from); t <= new Date(to) && pts.length < 400; t = new Date(+t + 864e5)) { const d = t.toISOString().slice(0, 10); pts.push({ d, v: map.get(d) || 0 }); }
  const W = 720, H = 230, P = 38, max = Math.max(1, ...pts.map(p => p.v));
  const x = (i: number) => P + (pts.length < 2 ? (W - 2 * P) / 2 : i * (W - 2 * P) / (pts.length - 1));
  const y = (v: number) => H - P - v / max * (H - 2 * P);
  const line = pts.map((p, i) => `${x(i)},${y(p.v)}`).join(' ');
  const lab = (d: string) => d.slice(8) + '/' + d.slice(5, 7);
  const ticks = [0, 1, 2, 3, 4].map(k => max * k / 4);
  if (!pts.length) return null;
  return <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }}>
    {ticks.map((v, k) => <g key={k}><line x1={P} x2={W - P} y1={y(v)} y2={y(v)} stroke="var(--line)" /><text x={P - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--mut)">{v >= 1000 ? Math.round(v / 100) / 10 + 'k' : Math.round(v)}</text></g>)}
    <polygon points={`${x(0)},${H - P} ${line} ${x(pts.length - 1)},${H - P}`} fill="var(--pri)" opacity=".14" />
    <polyline points={line} fill="none" stroke="var(--pri)" strokeWidth="3" strokeLinejoin="round" />
    {pts.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.v)} r="4" fill="var(--pri)"><title>{lab(p.d)} : {fmt(p.v)}</title></circle>)}
    {[0, Math.floor((pts.length - 1) / 2), pts.length - 1].filter((v, i, a) => a.indexOf(v) === i).map(i => <text key={i} x={x(i)} y={H - 10} textAnchor="middle" fontSize="11" fill="var(--mut)">{lab(pts[i].d)}</text>)}
  </svg>;
}
