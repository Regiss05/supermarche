import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
const prisma = new PrismaClient();
const PERMS = ['product.read','product.write','price.update','stock.read','stock.adjust','purchase.write','supplier.write','sale.create','sale.discount','sale.cancel','cash.manage','finance.write','report.read','user.manage'];
const ROLES: Record<string, string[]> = {
  ADMIN: PERMS, MANAGER: PERMS.filter(p => p !== 'user.manage'),
  CASHIER: ['product.read','sale.create','cash.manage'],
  STOCK_KEEPER: ['product.read','product.write','stock.read','stock.adjust','purchase.write','supplier.write'],
  ACCOUNTANT: ['product.read','finance.write','report.read'],
};
async function main() {
  for (const code of PERMS) await prisma.permission.upsert({ where: { code }, update: {}, create: { code } });
  for (const [name, codes] of Object.entries(ROLES)) {
    const role = await prisma.role.upsert({ where: { name }, update: {}, create: { name } });
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    for (const code of codes) {
      const p = await prisma.permission.findUniqueOrThrow({ where: { code } });
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
    }
  }
  const branch = await prisma.branch.upsert({ where: { code: 'SUC01' }, update: {}, create: { code: 'SUC01', name: 'Succursale Centre' } });
  const admin = await prisma.user.upsert({ where: { username: 'admin' }, update: {}, create: { username: 'admin', fullName: 'Administrateur', passwordHash: await bcrypt.hash('Admin@123', 12), allBranches: true, roleId: (await prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } })).id } });
  await prisma.user.upsert({ where: { username: 'caissier1' }, update: {}, create: { username: 'caissier1', fullName: 'Caissier 1', passwordHash: await bcrypt.hash('Caisse@123', 12), roleId: (await prisma.role.findUniqueOrThrow({ where: { name: 'CASHIER' } })).id, branches: { create: { branchId: branch.id } } } });
  await prisma.user.upsert({ where: { username: 'gerant1' }, update: {}, create: { username: 'gerant1', fullName: 'Gérant 1', passwordHash: await bcrypt.hash('Gerant@123', 12), roleId: (await prisma.role.findUniqueOrThrow({ where: { name: 'MANAGER' } })).id, branches: { create: { branchId: branch.id } } } });
  await prisma.user.upsert({ where: { username: 'stock1' }, update: {}, create: { username: 'stock1', fullName: 'Gestionnaire de stock 1', passwordHash: await bcrypt.hash('Stock@123', 12), roleId: (await prisma.role.findUniqueOrThrow({ where: { name: 'STOCK_KEEPER' } })).id, branches: { create: { branchId: branch.id } } } });
  await prisma.user.upsert({ where: { username: 'compta1' }, update: {}, create: { username: 'compta1', fullName: 'Comptable 1', passwordHash: await bcrypt.hash('Compta@123', 12), roleId: (await prisma.role.findUniqueOrThrow({ where: { name: 'ACCOUNTANT' } })).id, branches: { create: { branchId: branch.id } } } });
  const cat = await prisma.category.upsert({ where: { name: 'Alimentation' }, update: {}, create: { name: 'Alimentation' } });
  for (const [sku, barcode, name, cost, price] of [['RIZ1','6001','Riz 1kg',1.2,1.8],['HUI1','6002','Huile 1L',2.5,3.4],['SUC1','6003','Sucre 1kg',1.0,1.5]] as const) {
    const p = await prisma.product.upsert({ where: { sku }, update: {}, create: { sku, barcode, name, categoryId: cat.id, purchasePrice: cost, salePrice: price } });
    const key = { branchId: branch.id, productId: p.id, batchId: 0 };
    if (!(await prisma.stockLevel.findUnique({ where: { branchId_productId_batchId: key } }))) {
      await prisma.stockLevel.create({ data: { ...key, quantity: 100 } });
      await prisma.stockMovement.create({ data: { branchId: branch.id, productId: p.id, type: 'ADJUSTMENT', quantity: 100, reason: 'Stock initial (seed)', userId: admin.id } });
    }
  }
}
main().finally(() => prisma.$disconnect());
