import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors'; import helmet from 'helmet'; import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs'; import jwt from 'jsonwebtoken'; import { z, ZodError } from 'zod';
import { PrismaClient, Prisma, StockMovementType } from '@prisma/client';

const prisma = new PrismaClient();
const SECRET = process.env.JWT_SECRET!;
if (!SECRET) throw new Error('JWT_SECRET manquant');
type Tx = Prisma.TransactionClient;
type Auth = { id: number; role: string; perms: string[]; all: boolean; branches: number[] };
class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }
const round = (n: number) => Math.round(n * 100) / 100;
const h = (fn: (req: any, res: Response) => Promise<any>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

// ── Sécurité : JWT, permissions, succursale ──
const authn = (req: any, _r: any, next: any) => {
  try { req.auth = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), SECRET); next(); }
  catch { next(new HttpError(401, 'Non authentifié')); }
};
const can = (p: string) => (req: any, _r: any, next: any) =>
  req.auth.perms.includes(p) ? next() : next(new HttpError(403, 'Permission refusée : ' + p));
const inBranch = (req: any, _r: any, next: any) => {
  const id = Number(req.headers['x-branch-id']);
  if (!id || !(req.auth.all || req.auth.branches.includes(id))) return next(new HttpError(403, 'Succursale non autorisée'));
  req.branchId = id; next();
};
const audit = (db: Tx | PrismaClient, userId: number, branchId: number | null, action: string, entity: string, entityId: any, details?: any) =>
  db.auditLog.create({ data: { userId, branchId, action, entity, entityId: String(entityId), details } });

// ── Mouvement de stock : source de vérité + cache StockLevel (même transaction) ──
async function move(tx: Tx, a: { branchId: number; productId: number; batchId?: number | null; type: StockMovementType; qty: number; userId: number; reason?: string; refType?: string; refId?: number }) {
  const batchId = a.batchId ?? 0;
  await tx.stockLevel.upsert({
    where: { branchId_productId_batchId: { branchId: a.branchId, productId: a.productId, batchId } },
    create: { branchId: a.branchId, productId: a.productId, batchId, quantity: a.qty },
    update: { quantity: { increment: a.qty } },
  });
  await tx.stockMovement.create({ data: { branchId: a.branchId, productId: a.productId, batchId: a.batchId ?? undefined, type: a.type, quantity: a.qty, reason: a.reason, refType: a.refType, refId: a.refId, userId: a.userId } });
}

const app = express();
app.use(helmet(), cors(), express.json());
app.use('/api/auth', rateLimit({ windowMs: 60_000, max: 20 }));

app.post('/api/auth/login', h(async (req, res) => {
  const { username, password } = z.object({ username: z.string(), password: z.string() }).parse(req.body);
  const u = await prisma.user.findUnique({ where: { username }, include: { role: { include: { permissions: { include: { permission: true } } } }, branches: { include: { branch: true } } } });
  if (!u || !u.isActive || !(await bcrypt.compare(password, u.passwordHash))) throw new HttpError(401, 'Identifiants invalides');
  const perms = u.role.permissions.map(rp => rp.permission.code);
  const branches = u.allBranches ? await prisma.branch.findMany({ where: { isActive: true } }) : u.branches.map(b => b.branch);
  const auth: Auth = { id: u.id, role: u.role.name, perms, all: u.allBranches, branches: branches.map(b => b.id) };
  await prisma.user.update({ where: { id: u.id }, data: { lastLoginAt: new Date() } });
  await audit(prisma, u.id, null, 'LOGIN', 'User', u.id);
  res.json({ token: jwt.sign(auth, SECRET, { expiresIn: '8h' }), user: { name: u.fullName, role: u.role.name, perms }, branches: branches.map(b => ({ id: b.id, code: b.code, name: b.name })) });
}));

// ── Produits ──
app.get('/api/products', authn, inBranch, can('product.read'), h(async (req, res) => {
  const q = String(req.query.q || '').trim(); const cat = Number(req.query.categoryId) || 0;
  const list = await prisma.product.findMany({
    where: { isActive: true, ...(cat ? { categoryId: cat } : {}), ...(q ? { OR: [{ barcode: q }, { sku: q }, { name: { contains: q } }] } : {}) }, orderBy: { name: 'asc' }, take: 200,
    include: { branchProducts: { where: { branchId: req.branchId } }, stockLevels: { where: { branchId: req.branchId } } },
  });
  res.json(list.map(p => ({ id: p.id, categoryId: p.categoryId, sku: p.sku, barcode: p.barcode, name: p.name, unit: p.unit, blocked: p.isBlocked,
    price: Number(p.branchProducts[0]?.salePrice ?? p.salePrice), stock: p.stockLevels.reduce((s, l) => s + Number(l.quantity), 0) })));
}));
const productSchema = z.object({ sku: z.string().min(1), barcode: z.string().optional(), name: z.string().min(1), categoryId: z.number().int(), unit: z.string().optional(), purchasePrice: z.number().min(0), salePrice: z.number().positive(), taxRate: z.number().min(0).optional(), tracksExpiry: z.boolean().optional() });
app.post('/api/products', authn, can('product.write'), h(async (req, res) => {
  const p = await prisma.product.create({ data: productSchema.parse(req.body) });
  await audit(prisma, req.auth.id, null, 'PRODUCT_CREATE', 'Product', p.id);
  res.status(201).json(p);
}));
app.patch('/api/products/:id/price', authn, can('price.update'), h(async (req, res) => {
  const { salePrice } = z.object({ salePrice: z.number().positive() }).parse(req.body);
  const old = await prisma.product.findUniqueOrThrow({ where: { id: Number(req.params.id) } });
  const p = await prisma.product.update({ where: { id: old.id }, data: { salePrice } });
  await audit(prisma, req.auth.id, null, 'PRICE_CHANGE', 'Product', p.id, { from: Number(old.salePrice), to: salePrice });
  res.json(p);
}));

// ── Stock : ajustement justifié ──
app.post('/api/stock/adjust', authn, inBranch, can('stock.adjust'), h(async (req, res) => {
  const b = z.object({ productId: z.number().int(), batchId: z.number().int().optional(), qty: z.number().refine(n => n !== 0), reason: z.string().min(3) }).parse(req.body);
  await prisma.$transaction(async tx => {
    const lvl = await tx.stockLevel.findUnique({ where: { branchId_productId_batchId: { branchId: req.branchId, productId: b.productId, batchId: b.batchId ?? 0 } } });
    if (Number(lvl?.quantity ?? 0) + b.qty < 0) throw new HttpError(422, 'Le stock ne peut pas devenir négatif');
    await move(tx, { branchId: req.branchId, productId: b.productId, batchId: b.batchId, type: 'ADJUSTMENT', qty: b.qty, userId: req.auth.id, reason: b.reason });
    await audit(tx, req.auth.id, req.branchId, 'STOCK_ADJUST', 'Product', b.productId, b);
  });
  res.json({ ok: true });
}));

// ── Fournisseurs et réception d'achat ──
app.post('/api/suppliers', authn, can('supplier.write'), h(async (req, res) => {
  const d = z.object({ name: z.string().min(1), phone: z.string().optional(), email: z.string().optional(), paymentTerms: z.string().optional() }).parse(req.body);
  res.status(201).json(await prisma.supplier.create({ data: d }));
}));
app.get('/api/suppliers', authn, can('supplier.write'), h(async (_req, res) => res.json(await prisma.supplier.findMany({ where: { isActive: true } }))));
app.post('/api/purchases/receive', authn, inBranch, can('purchase.write'), h(async (req, res) => {
  const b = z.object({ supplierId: z.number().int(), invoiceRef: z.string().optional(), items: z.array(z.object({ productId: z.number().int(), qty: z.number().positive(), unitCost: z.number().min(0), lotNumber: z.string().optional(), expiryDate: z.string().optional() })).min(1) }).parse(req.body);
  const out = await prisma.$transaction(async tx => {
    const total = round(b.items.reduce((s, i) => s + i.qty * i.unitCost, 0));
    const pu = await tx.purchase.create({ data: { reference: `ACH-${Date.now().toString(36).toUpperCase()}`, branchId: req.branchId, supplierId: b.supplierId, status: 'RECEIVED', totalAmount: total, invoiceRef: b.invoiceRef, createdById: req.auth.id,
      items: { create: b.items.map(i => ({ productId: i.productId, orderedQty: i.qty, receivedQty: i.qty, unitCost: i.unitCost, lotNumber: i.lotNumber, expiryDate: i.expiryDate ? new Date(i.expiryDate) : undefined })) } } });
    for (const i of b.items) {
      const batch = i.lotNumber ? await tx.batch.upsert({ where: { productId_lotNumber: { productId: i.productId, lotNumber: i.lotNumber } }, create: { productId: i.productId, lotNumber: i.lotNumber, expiryDate: i.expiryDate ? new Date(i.expiryDate) : undefined }, update: {} }) : null;
      await move(tx, { branchId: req.branchId, productId: i.productId, batchId: batch?.id, type: 'PURCHASE_RECEIPT', qty: i.qty, userId: req.auth.id, refType: 'Purchase', refId: pu.id });
      await tx.product.update({ where: { id: i.productId }, data: { purchasePrice: i.unitCost } });
    }
    return pu;
  });
  res.status(201).json(out);
}));

// ── Caisse : ouverture / clôture avec écart ──
const openSession = (branchId: number, cashierId: number) => prisma.cashSession.findFirst({ where: { branchId, cashierId, status: 'OPEN' } });
app.get('/api/cash/current', authn, inBranch, can('cash.manage'), h(async (req, res) => res.json(await openSession(req.branchId, req.auth.id))));
app.post('/api/cash/open', authn, inBranch, can('cash.manage'), h(async (req, res) => {
  const b = z.object({ openingAmount: z.number().min(0), registerCode: z.string().default('C1') }).parse(req.body);
  if (await openSession(req.branchId, req.auth.id)) throw new HttpError(409, 'Une caisse est déjà ouverte');
  res.status(201).json(await prisma.cashSession.create({ data: { branchId: req.branchId, cashierId: req.auth.id, ...b } }));
}));
app.post('/api/cash/close', authn, inBranch, can('cash.manage'), h(async (req, res) => {
  const { countedAmount } = z.object({ countedAmount: z.number().min(0) }).parse(req.body);
  const s = await openSession(req.branchId, req.auth.id);
  if (!s) throw new HttpError(409, 'Aucune caisse ouverte');
  const agg = await prisma.payment.aggregate({ _sum: { amount: true }, where: { method: 'CASH', sale: { cashSessionId: s.id, status: { not: 'CANCELLED' } } } });
  const expected = round(Number(s.openingAmount) + Number(agg._sum.amount ?? 0));
  const u = await prisma.cashSession.update({ where: { id: s.id }, data: { status: 'CLOSED', closedAt: new Date(), expectedAmount: expected, countedAmount, difference: round(countedAmount - expected) } });
  await audit(prisma, req.auth.id, req.branchId, 'CASH_CLOSE', 'CashSession', s.id, { expected, countedAmount });
  res.json(u);
}));

// ── Vente : une seule transaction, verrou de stock, FEFO, blocage des périmés ──
const saleSchema = z.object({
  customerId: z.number().int().optional(),
  items: z.array(z.object({ productId: z.number().int(), quantity: z.number().positive(), discount: z.number().min(0).optional() })).min(1),
  payments: z.array(z.object({ method: z.enum(['CASH', 'MOBILE_MONEY', 'CARD']), amount: z.number().positive(), tendered: z.number().optional(), externalRef: z.string().optional() })).min(1),
});
app.post('/api/sales', authn, inBranch, can('sale.create'), h(async (req, res) => {
  const b = saleSchema.parse(req.body); const { branchId } = req; const uid = req.auth.id;
  const out = await prisma.$transaction(async tx => {
    const session = await tx.cashSession.findFirst({ where: { branchId, cashierId: uid, status: 'OPEN' } });
    if (!session) throw new HttpError(409, 'Ouvrez une caisse avant de vendre');
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    let subtotal = 0, discountTotal = 0, taxTotal = 0; const lines: any[] = [];
    for (const it of b.items) {
      const p = await tx.product.findUnique({ where: { id: it.productId }, include: { branchProducts: { where: { branchId } } } });
      if (!p || !p.isActive || p.isBlocked || p.branchProducts[0]?.isAvailable === false) throw new HttpError(422, `Produit indisponible (#${it.productId})`);
      if ((it.discount ?? 0) > 0 && !req.auth.perms.includes('sale.discount')) throw new HttpError(403, 'Remise non autorisée');
      const price = Number(p.branchProducts[0]?.salePrice ?? p.salePrice), cost = Number(p.purchasePrice), tax = Number(p.taxRate);
      // lots non périmés, le plus proche de la péremption d'abord, lignes verrouillées
      const rows = await tx.$queryRaw<{ batchId: number; quantity: any }[]>`
        SELECT s."batchId", s.quantity FROM "StockLevel" s LEFT JOIN "Batch" b ON b.id = s."batchId"
        WHERE s."branchId" = ${branchId} AND s."productId" = ${p.id} AND s.quantity > 0 AND (b."expiryDate" IS NULL OR b."expiryDate" >= CURRENT_DATE)
        ORDER BY b."expiryDate" ASC NULLS LAST FOR UPDATE OF s`;
      let need = it.quantity, disc = it.discount ?? 0;
      for (const r of rows) {
        if (need <= 1e-9) break;
        const take = Math.min(need, Number(r.quantity)); need -= take;
        const gross = round(take * price), d = Math.min(disc, gross); disc -= d;
        const lt = round(gross - d);
        lines.push({ productId: p.id, batchId: r.batchId || null, quantity: take, unitPrice: price, unitCost: cost, discount: d, lineTotal: lt });
        subtotal += gross; discountTotal += d; taxTotal += lt * tax / (100 + tax); // prix TTC
      }
      if (need > 1e-9) throw new HttpError(409, `Stock insuffisant : ${p.name}`);
    }
    const total = round(subtotal - discountTotal);
    if (Math.abs(round(b.payments.reduce((s, p) => s + p.amount, 0)) - total) > 0.01) throw new HttpError(422, `Les paiements doivent totaliser ${total}`);
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const reference = `${branch.code}-${day}-${Date.now().toString(36).toUpperCase()}`;
    let change = 0;
    const sale = await tx.sale.create({ data: { reference, branchId, cashSessionId: session.id, cashierId: uid, customerId: b.customerId,
      subtotal: round(subtotal), discountTotal: round(discountTotal), taxTotal: round(taxTotal), total,
      items: { create: lines },
      payments: { create: b.payments.map((p, i) => {
        const tendered = p.method === 'CASH' ? Math.max(p.tendered ?? p.amount, p.amount) : undefined;
        if (tendered) change += tendered - p.amount;
        return { reference: `${reference}-P${i + 1}`, method: p.method, amount: p.amount, tendered, change: tendered ? round(tendered - p.amount) : undefined, externalRef: p.externalRef };
      }) } } });
    for (const l of lines) await move(tx, { branchId, productId: l.productId, batchId: l.batchId, type: 'SALE', qty: -l.quantity, userId: uid, refType: 'Sale', refId: sale.id });
    return { id: sale.id, reference, total, change: round(change) };
  });
  res.status(201).json(out);
}));

app.post('/api/sales/:id/cancel', authn, inBranch, can('sale.cancel'), h(async (req, res) => {
  const { reason } = z.object({ reason: z.string().min(3) }).parse(req.body);
  await prisma.$transaction(async tx => {
    const s = await tx.sale.findFirst({ where: { id: Number(req.params.id), branchId: req.branchId }, include: { items: true } });
    if (!s) throw new HttpError(404, 'Vente introuvable');
    if (s.status !== 'COMPLETED') throw new HttpError(409, 'Vente non annulable');
    for (const i of s.items) await move(tx, { branchId: req.branchId, productId: i.productId, batchId: i.batchId, type: 'RETURN_IN', qty: Number(i.quantity), userId: req.auth.id, reason, refType: 'Sale', refId: s.id });
    await tx.sale.update({ where: { id: s.id }, data: { status: 'CANCELLED' } });
    await audit(tx, req.auth.id, req.branchId, 'SALE_CANCEL', 'Sale', s.id, { reason });
  });
  res.json({ ok: true });
}));

// ── Dépenses et tableau de bord ──
app.post('/api/expenses', authn, inBranch, can('finance.write'), h(async (req, res) => {
  const d = z.object({ category: z.string().min(1), description: z.string().optional(), amount: z.number().positive(), method: z.enum(['CASH', 'MOBILE_MONEY', 'CARD']).default('CASH') }).parse(req.body);
  res.status(201).json(await prisma.expense.create({ data: { ...d, branchId: req.branchId, createdById: req.auth.id } }));
}));
app.get('/api/dashboard', authn, inBranch, can('report.read'), h(async (req, res) => {
  const from = new Date(String(req.query.from || new Date().toISOString().slice(0, 10)));
  const to = new Date(String(req.query.to || new Date().toISOString().slice(0, 10))); to.setHours(23, 59, 59, 999);
  const b = req.branchId;
  const [sales, exp, margin, low, expiring, top, byDay] = await Promise.all([
    prisma.sale.aggregate({ _sum: { total: true }, _count: true, where: { branchId: b, status: 'COMPLETED', createdAt: { gte: from, lte: to } } }),
    prisma.expense.aggregate({ _sum: { amount: true }, where: { branchId: b, incurredAt: { gte: from, lte: to } } }),
    prisma.$queryRaw<{ m: any }[]>`SELECT COALESCE(SUM(si."lineTotal" - si."unitCost" * si.quantity), 0) AS m FROM "SaleItem" si JOIN "Sale" s ON s.id = si."saleId" WHERE s."branchId" = ${b} AND s.status = 'COMPLETED' AND s."createdAt" BETWEEN ${from} AND ${to}`,
    prisma.$queryRaw`SELECT p.id, p.name, COALESCE(SUM(s.quantity), 0) AS qty, bp."minStock" FROM "BranchProduct" bp JOIN "Product" p ON p.id = bp."productId" LEFT JOIN "StockLevel" s ON s."productId" = bp."productId" AND s."branchId" = bp."branchId" WHERE bp."branchId" = ${b} AND bp."minStock" > 0 GROUP BY p.id, p.name, bp."minStock" HAVING COALESCE(SUM(s.quantity), 0) <= bp."minStock"`,
    prisma.$queryRaw`SELECT p.name, b."lotNumber", b."expiryDate", s.quantity FROM "StockLevel" s JOIN "Batch" b ON b.id = s."batchId" JOIN "Product" p ON p.id = s."productId" WHERE s."branchId" = ${b} AND s.quantity > 0 AND b."expiryDate" <= CURRENT_DATE + INTERVAL '30 days' ORDER BY b."expiryDate"`,
    prisma.$queryRaw`SELECT p.name, SUM(si.quantity) AS qty, SUM(si."lineTotal") AS revenue FROM "SaleItem" si JOIN "Sale" s ON s.id = si."saleId" JOIN "Product" p ON p.id = si."productId" WHERE s."branchId" = ${b} AND s.status = 'COMPLETED' AND s."createdAt" BETWEEN ${from} AND ${to} GROUP BY p.name ORDER BY qty DESC LIMIT 5`,
    prisma.$queryRaw`SELECT to_char(s."createdAt", 'YYYY-MM-DD') AS day, SUM(s.total) AS total FROM "Sale" s WHERE s."branchId" = ${b} AND s.status = 'COMPLETED' AND s."createdAt" BETWEEN ${from} AND ${to} GROUP BY day ORDER BY day`,
  ]);
  res.json({ revenue: Number(sales._sum.total ?? 0), salesCount: sales._count, expenses: Number(exp._sum.amount ?? 0), estimatedMargin: Number(margin[0].m), lowStock: low, expiringSoon: expiring, topProducts: top, salesByDay: byDay });
}));

// ── Gestion : catégories, liste produits/stock, seuil d'alerte ──
app.get('/api/categories', authn, can('product.read'), h(async (_req, res) => res.json(await prisma.category.findMany({ orderBy: { name: 'asc' } }))));
app.post('/api/categories', authn, can('product.write'), h(async (req, res) => {
  const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
  res.status(201).json(await prisma.category.create({ data: { name } }));
}));
app.get('/api/stock', authn, inBranch, can('stock.read'), h(async (req, res) => {
  const list = await prisma.product.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, take: 500,
    include: { category: true, branchProducts: { where: { branchId: req.branchId } }, stockLevels: { where: { branchId: req.branchId } } } });
  res.json(list.map(p => ({ id: p.id, sku: p.sku, barcode: p.barcode, name: p.name, category: p.category.name, purchasePrice: Number(p.purchasePrice),
    salePrice: Number(p.branchProducts[0]?.salePrice ?? p.salePrice), stock: p.stockLevels.reduce((s, l) => s + Number(l.quantity), 0), minStock: Number(p.branchProducts[0]?.minStock ?? 0) })));
}));
app.put('/api/stock/min', authn, inBranch, can('stock.adjust'), h(async (req, res) => {
  const b = z.object({ productId: z.number().int(), minStock: z.number().min(0) }).parse(req.body);
  await prisma.branchProduct.upsert({ where: { branchId_productId: { branchId: req.branchId, productId: b.productId } }, create: { branchId: req.branchId, productId: b.productId, minStock: b.minStock }, update: { minStock: b.minStock } });
  res.json({ ok: true });
}));

// ── Ventes : liste et reçu ──
const range = (q: any) => { const d = new Date().toISOString().slice(0, 10); const f = new Date(String(q.from || d)); const t = new Date(String(q.to || d)); t.setHours(23, 59, 59, 999); return { gte: f, lte: t }; };
app.get('/api/sales', authn, inBranch, can('report.read'), h(async (req, res) => {
  const list = await prisma.sale.findMany({ where: { branchId: req.branchId, createdAt: range(req.query) }, orderBy: { createdAt: 'desc' }, take: 500, include: { cashier: true, payments: true } });
  res.json(list.map(s => ({ id: s.id, reference: s.reference, createdAt: s.createdAt, cashier: s.cashier.fullName, status: s.status, total: Number(s.total), methods: [...new Set(s.payments.map(p => p.method))].join('+') })));
}));
app.get('/api/sales/:id', authn, inBranch, can('sale.create'), h(async (req, res) => {
  const s = await prisma.sale.findFirst({ where: { id: Number(req.params.id), branchId: req.branchId }, include: { branch: true, cashier: true, items: { include: { product: true } }, payments: true } });
  if (!s) throw new HttpError(404, 'Vente introuvable');
  res.json({ reference: s.reference, date: s.createdAt, status: s.status, branch: { name: s.branch.name, address: s.branch.address }, cashier: s.cashier.fullName,
    items: s.items.map(i => ({ name: i.product.name, qty: Number(i.quantity), unitPrice: Number(i.unitPrice), lineTotal: Number(i.lineTotal) })),
    discountTotal: Number(s.discountTotal), taxTotal: Number(s.taxTotal), total: Number(s.total),
    payments: s.payments.map(p => ({ method: p.method, amount: Number(p.amount), change: p.change ? Number(p.change) : null })) });
}));

// ── Achats et dépenses : historiques ──
app.get('/api/purchases', authn, inBranch, can('purchase.write'), h(async (req, res) => {
  const l = await prisma.purchase.findMany({ where: { branchId: req.branchId }, orderBy: { createdAt: 'desc' }, take: 100, include: { supplier: true, items: { include: { product: true } } } });
  res.json(l.map(p => ({ id: p.id, reference: p.reference, supplier: p.supplier.name, total: Number(p.totalAmount), createdAt: p.createdAt, lines: p.items.map(i => `${i.product.name} × ${Number(i.receivedQty)}`).join(', ') })));
}));
app.get('/api/expenses', authn, inBranch, can('finance.write'), h(async (req, res) => {
  const l = await prisma.expense.findMany({ where: { branchId: req.branchId }, orderBy: { incurredAt: 'desc' }, take: 200 });
  res.json(l.map(e => ({ ...e, amount: Number(e.amount) })));
}));

// ── Administration : utilisateurs, succursales, journal d'audit ──
app.get('/api/roles', authn, can('user.manage'), h(async (_req, res) => res.json(await prisma.role.findMany({ orderBy: { id: 'asc' } }))));
app.get('/api/branches', authn, can('user.manage'), h(async (_req, res) => res.json(await prisma.branch.findMany({ orderBy: { id: 'asc' } }))));
app.post('/api/branches', authn, can('user.manage'), h(async (req, res) => {
  const d = z.object({ code: z.string().min(2).max(20), name: z.string().min(1), address: z.string().optional() }).parse(req.body);
  const b = await prisma.branch.create({ data: d }); await audit(prisma, req.auth.id, null, 'BRANCH_CREATE', 'Branch', b.id, d); res.status(201).json(b);
}));
app.get('/api/users', authn, can('user.manage'), h(async (_req, res) => {
  const l = await prisma.user.findMany({ orderBy: { id: 'asc' }, include: { role: true, branches: { include: { branch: true } } } });
  res.json(l.map(u => ({ id: u.id, username: u.username, fullName: u.fullName, role: u.role.name, isActive: u.isActive, branches: u.allBranches ? 'Toutes' : u.branches.map(b => b.branch.code).join(', ') })));
}));
app.post('/api/users', authn, can('user.manage'), h(async (req, res) => {
  const b = z.object({ username: z.string().min(3), fullName: z.string().min(1), password: z.string().min(8), roleId: z.number().int(), branchIds: z.array(z.number().int()).default([]), allBranches: z.boolean().default(false) }).parse(req.body);
  const u = await prisma.user.create({ data: { username: b.username, fullName: b.fullName, passwordHash: await bcrypt.hash(b.password, 12), roleId: b.roleId, allBranches: b.allBranches, branches: { create: b.branchIds.map(branchId => ({ branchId })) } } });
  await audit(prisma, req.auth.id, null, 'USER_CREATE', 'User', u.id, { username: b.username, roleId: b.roleId });
  res.status(201).json({ id: u.id });
}));
app.patch('/api/users/:id', authn, can('user.manage'), h(async (req, res) => {
  const id = Number(req.params.id);
  const b = z.object({ isActive: z.boolean().optional(), password: z.string().min(8).optional(), roleId: z.number().int().optional() }).parse(req.body);
  if (id === req.auth.id && b.isActive === false) throw new HttpError(422, 'Vous ne pouvez pas désactiver votre propre compte');
  await prisma.user.update({ where: { id }, data: { isActive: b.isActive, roleId: b.roleId, ...(b.password ? { passwordHash: await bcrypt.hash(b.password, 12) } : {}) } });
  await audit(prisma, req.auth.id, null, b.password ? 'USER_PASSWORD_RESET' : 'USER_UPDATE', 'User', id, { isActive: b.isActive, roleId: b.roleId });
  res.json({ ok: true });
}));
app.get('/api/audit', authn, can('user.manage'), h(async (_req, res) => {
  const l = await prisma.auditLog.findMany({ orderBy: { id: 'desc' }, take: 200, include: { user: true } });
  res.json(l.map(a => ({ id: String(a.id), at: a.createdAt, user: a.user?.username ?? '—', action: a.action, entity: `${a.entity} ${a.entityId ?? ''}`, details: a.details })));
}));

app.use((e: any, _req: Request, res: Response, _next: NextFunction) => {
  if (e instanceof ZodError) return res.status(400).json({ error: 'Données invalides', details: e.issues });
  if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
  if (e?.code === 'P2002') return res.status(409).json({ error: 'Valeur déjà utilisée (doublon)' });
  console.error(e); res.status(500).json({ error: 'Erreur serveur' });
});
app.listen(Number(process.env.PORT || 3000), () => console.log('API prête'));
