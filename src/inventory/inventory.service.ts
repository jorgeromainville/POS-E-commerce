import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  InventoryMovementType,
  Prisma,
  Role,
} from '../generated/prisma/client.js';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdjustInventoryDto } from './dto/adjust-inventory.dto.js';
import { QueryInventoryMovementsDto } from './dto/query-inventory-movements.dto.js';
import { ReserveStockDto } from './dto/reserve-stock.dto.js';

const MOVEMENT_INCLUDE = {
  product: {
    select: { id: true, sku: true, name: true },
  },
  user: {
    select: { id: true, fullName: true },
  },
  sale: {
    select: { id: true, code: true },
  },
} satisfies Prisma.InventoryMovementInclude;

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: QueryInventoryMovementsDto) {
    const where: Prisma.InventoryMovementWhereInput = {};

    if (query.productId) {
      where.productId = query.productId;
    }
    if (query.type) {
      where.type = query.type;
    }
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.inventoryMovement.findMany({
        where,
        include: MOVEMENT_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.inventoryMovement.count({ where }),
    ]);

    return {
      items,
      meta: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async getKardex(productId: string, query: QueryInventoryMovementsDto) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, sku: true, name: true, stock: true, reservedStock: true },
    });

    if (!product) {
      throw new NotFoundException('Producto no encontrado');
    }

    const where: Prisma.InventoryMovementWhereInput = {
      productId,
      ...(query.type ? { type: query.type } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    const [movements, total] = await this.prisma.$transaction([
      this.prisma.inventoryMovement.findMany({
        where,
        include: MOVEMENT_INCLUDE,
        orderBy: { createdAt: 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.inventoryMovement.count({ where }),
    ]);

    return {
      product,
      movements,
      meta: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async adjust(
    productId: string,
    dto: AdjustInventoryDto,
    user: AuthenticatedUser,
  ) {
    if (user.role !== Role.ADMIN) {
      throw new ForbiddenException('Solo administradores pueden ajustar inventario');
    }

    const idempotencyKey = dto.idempotencyKey?.trim();

    if (idempotencyKey) {
      const existing = await this.prisma.inventoryMovement.findFirst({
        where: { reference: idempotencyKey },
      });

      if (existing) {
        return this.prisma.inventoryMovement.findUniqueOrThrow({
          where: { id: existing.id },
          include: MOVEMENT_INCLUDE,
        });
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({
        where: { id: productId, isActive: true },
        select: { id: true, stock: true, cost: true },
      });

      if (!product) {
        throw new NotFoundException('Producto no encontrado o inactivo');
      }

      const stockBefore = product.stock;
      const quantity = dto.quantity;
      const newStock = stockBefore + quantity;

      if (newStock < 0) {
        throw new BadRequestException('El stock no puede ser negativo');
      }

      const unitCost = dto.unitCost ?? Number(product.cost);

      const updatedProduct = await tx.product.update({
        where: { id: productId },
        data: {
          stock: newStock,
          cost: unitCost,
        },
      });

      const movement = await tx.inventoryMovement.create({
        data: {
          productId,
          userId: user.id,
          type: dto.type,
          quantity,
          stockBefore,
          stockAfter: newStock,
          unitCost,
          reference: idempotencyKey ?? null,
          note: dto.note?.trim(),
        },
        include: MOVEMENT_INCLUDE,
      });

      return { product: updatedProduct, movement };
    });
  }

  async reserve(dto: ReserveStockDto, user: AuthenticatedUser) {
    const idempotencyKey = dto.idempotencyKey?.trim();

    if (idempotencyKey) {
      const existing = await this.prisma.inventoryMovement.findFirst({
        where: { reference: idempotencyKey, type: InventoryMovementType.RESERVATION },
      });

      if (existing) {
        return this.prisma.inventoryMovement.findUniqueOrThrow({
          where: { id: existing.id },
          include: MOVEMENT_INCLUDE,
        });
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ reserved_stock: number; stock: number }>>`
        UPDATE "products"
        SET "reserved_stock" = "reserved_stock" + ${dto.quantity}
        WHERE "id" = ${dto.productId}
          AND "is_active" = true
          AND "stock" - "reserved_stock" >= ${dto.quantity}
        RETURNING "reserved_stock", "stock"
      `;

      if (rows.length === 0) {
        throw new BadRequestException('Stock disponible insuficiente para reservar');
      }

      const product = await tx.product.findUniqueOrThrow({
        where: { id: dto.productId },
        select: { id: true, stock: true, reservedStock: true, cost: true },
      });

      const movement = await tx.inventoryMovement.create({
        data: {
          productId: dto.productId,
          userId: user.id,
          type: InventoryMovementType.RESERVATION,
          quantity: dto.quantity,
          stockBefore: product.stock,
          stockAfter: product.stock,
          unitCost: product.cost,
          reference: idempotencyKey ?? null,
          note: 'Reserva de stock',
        },
        include: MOVEMENT_INCLUDE,
      });

      return { product, movement };
    });
  }

  async release(
    productId: string,
    quantity: number,
    user: AuthenticatedUser,
    idempotencyKey?: string,
  ) {
    if (idempotencyKey?.trim()) {
      const existing = await this.prisma.inventoryMovement.findFirst({
        where: { reference: idempotencyKey.trim(), type: InventoryMovementType.RELEASE },
      });

      if (existing) {
        return this.prisma.inventoryMovement.findUniqueOrThrow({
          where: { id: existing.id },
          include: MOVEMENT_INCLUDE,
        });
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ reserved_stock: number; stock: number }>>`
        UPDATE "products"
        SET "reserved_stock" = "reserved_stock" - ${quantity}
        WHERE "id" = ${productId}
          AND "reserved_stock" >= ${quantity}
        RETURNING "reserved_stock", "stock"
      `;

      if (rows.length === 0) {
        throw new BadRequestException('No hay stock reservado suficiente para liberar');
      }

      const product = await tx.product.findUniqueOrThrow({
        where: { id: productId },
        select: { id: true, stock: true, reservedStock: true, cost: true },
      });

      const movement = await tx.inventoryMovement.create({
        data: {
          productId,
          userId: user.id,
          type: InventoryMovementType.RELEASE,
          quantity: -quantity,
          stockBefore: product.stock,
          stockAfter: product.stock,
          unitCost: product.cost,
          reference: idempotencyKey?.trim() ?? null,
          note: 'Liberación de reserva',
        },
        include: MOVEMENT_INCLUDE,
      });

      return { product, movement };
    });
  }

  async getLowStock() {
    return this.prisma.$queryRaw`
      SELECT id, sku, name, stock, min_stock as "minStock",
             (SELECT name FROM categories WHERE id = products.category_id) as category_name
      FROM products
      WHERE is_active = true
        AND stock <= min_stock
      ORDER BY stock ASC
    `;
  }
}
