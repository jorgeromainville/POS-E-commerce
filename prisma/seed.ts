import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  CashSessionStatus,
  InventoryMovementType,
  PrismaClient,
  Role,
} from '../src/generated/prisma/client.js';
import bcrypt from 'bcryptjs';

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL ?? '',
});
const prisma = new PrismaClient({ adapter });

interface SeedUser {
  email: string;
  password: string;
  fullName: string;
  role: Role;
  phone: string;
}

interface SeedCategory {
  name: string;
  slug: string;
  description: string;
}

interface SeedProduct {
  sku: string;
  barcode: string;
  name: string;
  slug: string;
  description: string;
  price: number;
  cost: number;
  taxRate: number;
  stock: number;
  minStock: number;
  unit: string;
  categorySlug: string;
}

const users: SeedUser[] = [
  {
    email: 'admin@pos.local',
    password: 'Admin123!',
    fullName: 'Administrador General',
    role: Role.ADMIN,
    phone: '+593 99 000 0001',
  },
  {
    email: 'cajero@pos.local',
    password: 'Cajero123!',
    fullName: 'Cajero Principal',
    role: Role.CASHIER,
    phone: '+593 99 000 0002',
  },
  {
    email: 'cliente@pos.local',
    password: 'Cliente123!',
    fullName: 'Cliente de Prueba',
    role: Role.CUSTOMER,
    phone: '+593 99 000 0003',
  },
];

const categories: SeedCategory[] = [
  {
    name: 'Camisetas',
    slug: 'camisetas',
    description: 'Camisetas y tops para uso diario',
  },
  {
    name: 'Sudaderas',
    slug: 'sudaderas',
    description: 'Sudaderas y hoodies con y sin cierre',
  },
  {
    name: 'Gorras',
    slug: 'gorras',
    description: 'Gorras deportivas y de uso casual',
  },
  {
    name: 'Accesorios',
    slug: 'accesorios',
    description: 'Mochilas, botellas y complementos',
  },
];

const products: SeedProduct[] = [
  {
    sku: 'CAM-001',
    barcode: '7501000000011',
    name: 'Camiseta básica negra',
    slug: 'camiseta-basica-negra',
    description: 'Camiseta de algodón peinado, corte regular',
    price: 15.99,
    cost: 8.5,
    taxRate: 15,
    stock: 40,
    minStock: 10,
    unit: 'UNIT',
    categorySlug: 'camisetas',
  },
  {
    sku: 'CAM-002',
    barcode: '7501000000028',
    name: 'Camiseta oversize blanca',
    slug: 'camiseta-oversize-blanca',
    description: 'Camiseta de algodón con corte oversize',
    price: 18.99,
    cost: 9.5,
    taxRate: 15,
    stock: 35,
    minStock: 10,
    unit: 'UNIT',
    categorySlug: 'camisetas',
  },
  {
    sku: 'SUD-001',
    barcode: '7501000000035',
    name: 'Sudadera hoodie gris',
    slug: 'sudadera-hoodie-gris',
    description: 'Sudadera con capucha y bolsillo canguro',
    price: 34.99,
    cost: 18,
    taxRate: 15,
    stock: 25,
    minStock: 8,
    unit: 'UNIT',
    categorySlug: 'sudaderas',
  },
  {
    sku: 'SUD-002',
    barcode: '7501000000042',
    name: 'Sudadera con cierre azul',
    slug: 'sudadera-con-cierre-azul',
    description: 'Sudadera con cierre frontal y cuello alto',
    price: 39.99,
    cost: 21,
    taxRate: 15,
    stock: 20,
    minStock: 8,
    unit: 'UNIT',
    categorySlug: 'sudaderas',
  },
  {
    sku: 'GOR-001',
    barcode: '7501000000059',
    name: 'Gorra trucker negra',
    slug: 'gorra-trucker-negra',
    description: 'Gorra con panel frontal y cierre ajustable',
    price: 12.99,
    cost: 6,
    taxRate: 15,
    stock: 30,
    minStock: 10,
    unit: 'UNIT',
    categorySlug: 'gorras',
  },
  {
    sku: 'GOR-002',
    barcode: '7501000000066',
    name: 'Gorra de béisbol blanca',
    slug: 'gorra-de-beisbol-blanca',
    description: 'Gorra de algodón con bordado frontal',
    price: 14.99,
    cost: 7,
    taxRate: 15,
    stock: 6,
    minStock: 10,
    unit: 'UNIT',
    categorySlug: 'gorras',
  },
  {
    sku: 'ACC-001',
    barcode: '7501000000073',
    name: 'Mochila urbana',
    slug: 'mochila-urbana',
    description: 'Mochila de 20 litros con compartimento para portátil',
    price: 29.99,
    cost: 16,
    taxRate: 15,
    stock: 15,
    minStock: 5,
    unit: 'UNIT',
    categorySlug: 'accesorios',
  },
  {
    sku: 'ACC-002',
    barcode: '7501000000080',
    name: 'Botella térmica 750 ml',
    slug: 'botella-termica-750-ml',
    description: 'Botella de acero inoxidable con tapa hermética',
    price: 21.99,
    cost: 11,
    taxRate: 15,
    stock: 45,
    minStock: 10,
    unit: 'UNIT',
    categorySlug: 'accesorios',
  },
];

const settings = [
  {
    key: 'store_name',
    value: 'Tienda Demo',
    description: 'Nombre comercial de la tienda',
  },
  {
    key: 'currency',
    value: 'USD',
    description: 'Moneda usada en precios y totales',
  },
  {
    key: 'tax_rate',
    value: 15,
    description: 'Porcentaje de IVA por defecto',
  },
  {
    key: 'low_stock_threshold',
    value: 10,
    description: 'Umbral por defecto para alertas de stock bajo',
  },
];

async function seedUsers() {
  const result = new Map<string, string>();

  for (const user of users) {
    const passwordHash = await bcrypt.hash(user.password, 12);

    const record = await prisma.user.upsert({
      where: { email: user.email },
      update: {
        passwordHash,
        fullName: user.fullName,
        phone: user.phone,
        role: user.role,
        isActive: true,
      },
      create: {
        email: user.email,
        passwordHash,
        fullName: user.fullName,
        phone: user.phone,
        role: user.role,
        isActive: true,
      },
    });

    result.set(user.email, record.id);
  }

  return result;
}

async function seedCategories() {
  const result = new Map<string, string>();

  for (const category of categories) {
    const record = await prisma.category.upsert({
      where: { slug: category.slug },
      update: {
        name: category.name,
        description: category.description,
        isActive: true,
      },
      create: {
        name: category.name,
        slug: category.slug,
        description: category.description,
        isActive: true,
      },
    });

    result.set(category.slug, record.id);
  }

  return result;
}

async function seedProducts(
  categoryIds: Map<string, string>,
  adminId: string,
) {
  let created = 0;
  let updated = 0;

  for (const product of products) {
    const categoryId = categoryIds.get(product.categorySlug);

    if (!categoryId) {
      throw new Error(`Categoría no encontrada: ${product.categorySlug}`);
    }

    const existing = await prisma.product.findUnique({
      where: { sku: product.sku },
    });

    if (existing) {
      await prisma.product.update({
        where: { id: existing.id },
        data: {
          barcode: product.barcode,
          name: product.name,
          slug: product.slug,
          description: product.description,
          price: product.price,
          cost: product.cost,
          taxRate: product.taxRate,
          minStock: product.minStock,
          unit: product.unit,
          categoryId,
          isActive: true,
        },
      });
      updated += 1;
      continue;
    }

    await prisma.$transaction(async (tx) => {
      const record = await tx.product.create({
        data: {
          sku: product.sku,
          barcode: product.barcode,
          name: product.name,
          slug: product.slug,
          description: product.description,
          price: product.price,
          cost: product.cost,
          taxRate: product.taxRate,
          stock: product.stock,
          minStock: product.minStock,
          unit: product.unit,
          categoryId,
          isActive: true,
        },
      });

      await tx.inventoryMovement.create({
        data: {
          productId: record.id,
          userId: adminId,
          type: InventoryMovementType.ADJUSTMENT,
          quantity: product.stock,
          stockBefore: 0,
          stockAfter: product.stock,
          unitCost: product.cost,
          reference: 'INITIAL_STOCK',
          note: 'Carga inicial de stock del seed',
        },
      });
    });

    created += 1;
  }

  return { created, updated };
}

async function seedSettings() {
  for (const setting of settings) {
    await prisma.storeSetting.upsert({
      where: { key: setting.key },
      update: {
        value: setting.value,
        description: setting.description,
      },
      create: setting,
    });
  }

  return settings.length;
}

async function seedCashSession(cashierId: string) {
  const openSession = await prisma.cashSession.findFirst({
    where: { terminalId: 'POS-01', status: CashSessionStatus.OPEN },
  });

  if (openSession) {
    return false;
  }

  await prisma.cashSession.create({
    data: {
      userId: cashierId,
      terminalId: 'POS-01',
      status: CashSessionStatus.OPEN,
      openingAmount: 100,
      openingNotes: 'Sesión de caja abierta por el seed',
    },
  });

  return true;
}

async function main() {
  const userIds = await seedUsers();
  const categoryIds = await seedCategories();

  const adminId = userIds.get('admin@pos.local');
  const cashierId = userIds.get('cajero@pos.local');

  if (!adminId || !cashierId) {
    throw new Error('No se pudieron crear los usuarios base');
  }

  const productResult = await seedProducts(categoryIds, adminId);
  const settingsCount = await seedSettings();
  const cashSessionCreated = await seedCashSession(cashierId);

  console.log('Seed completado');
  console.log(`  Usuarios: ${userIds.size}`);
  console.log(`  Categorías: ${categoryIds.size}`);
  console.log(
    `  Productos: ${productResult.created} creados, ${productResult.updated} actualizados`,
  );
  console.log(`  Configuraciones: ${settingsCount}`);
  console.log(
    `  Sesión de caja: ${cashSessionCreated ? 'abierta' : 'ya existía'}`,
  );
  console.log('');
  console.log('Credenciales de prueba');
  console.log('  admin@pos.local / Admin123!');
  console.log('  cajero@pos.local / Cajero123!');
  console.log('  cliente@pos.local / Cliente123!');
}

main()
  .catch((error) => {
    console.error('Error al ejecutar el seed');
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
