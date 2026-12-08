import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CashMovementType,
  CashSessionStatus,
  DeliveryType,
  InventoryMovementType,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  Role,
  SaleChannel,
  SaleStatus,
} from '../generated/prisma/client.js';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateSaleDto } from './dto/create-sale.dto.js';
import { QuerySalesDto } from './dto/query-sales.dto.js';

const SALE_INCLUDE = {
  items: true,
  payments: true,
  customer: {
    select: { id: true, fullName: true, email: true },
  },
  cashier: {
    select: { id: true, fullName: true, email: true },
  },
  cashSession: {
    select: { id: true, terminalId: true, status: true },
  },
} satisfies Prisma.SaleInclude;

interface SaleLine {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  taxRate: number;
  discount: number;
  lineTotal: number;
  taxAmount: number;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function buildSaleCode(): string {
  const stamp = Date.now().toString(36).toUpperCase();
  return `POS-${stamp}-${randomInt(100, 1000)}`;
}

@Injectable()
export class SalesService {
  constructor(private readonly prisma: PrismaService) {}

  async createPos(dto: CreateSaleDto, user: AuthenticatedUser) {
    const idempotencyKey = dto.idempotencyKey?.trim();

    if (idempotencyKey) {
      const existing = await this.prisma.sale.findUnique({
        where: { idempotencyKey },
        include: SALE_INCLUDE,
      });

      if (existing) {
        return existing;
      }
    }

    const terminalId = dto.terminalId?.trim() || 'POS-01';

    try {
      return await this.prisma.$transaction(async (tx) => {
        const cashSession = await tx.cashSession.findFirst({
          where: { terminalId, status: CashSessionStatus.OPEN },
        });

        if (!cashSession) {
          throw new BadRequestException(
            `No hay una caja abierta en el terminal ${terminalId}`,
          );
        }

        if (user.role !== Role.ADMIN && cashSession.userId !== user.id) {
          throw new ForbiddenException(
            'La caja abierta pertenece a otro usuario',
          );
        }

        if (dto.customerId) {
          const customer = await tx.user.findFirst({
            where: {
              id: dto.customerId,
              isActive: true,
              role: Role.CUSTOMER,
            },
            select: { id: true },
          });

          if (!customer) {
            throw new BadRequestException(
              'El cliente no existe o está inactivo',
            );
          }
        }

        const seenProducts = new Set<string>();
        const lines: SaleLine[] = [];

        for (const item of dto.items) {
          if (seenProducts.has(item.productId)) {
            throw new BadRequestException(
              'No se puede repetir el mismo producto en una venta',
            );
          }
          seenProducts.add(item.productId);

          const product = await tx.product.findFirst({
            where: { id: item.productId, isActive: true },
            select: {
              id: true,
              sku: true,
              name: true,
              price: true,
              cost: true,
              taxRate: true,
            },
          });

          if (!product) {
            throw new BadRequestException(
              `El producto ${item.productId} no existe o está inactivo`,
            );
          }

          const unitPrice = Number(product.price);
          const discount = round2(item.discount ?? 0);
          const gross = round2(unitPrice * item.quantity);

          if (discount > gross) {
            throw new BadRequestException(
              `El descuento supera el importe de ${product.name}`,
            );
          }

          const lineTotal = round2(gross - discount);
          const taxRate = Number(product.taxRate);
          const taxAmount = round2(
            lineTotal - lineTotal / (1 + taxRate / 100),
          );

          lines.push({
            productId: product.id,
            sku: product.sku,
            name: product.name,
            quantity: item.quantity,
            unitPrice,
            unitCost: Number(product.cost),
            taxRate,
            discount,
            lineTotal,
            taxAmount,
          });
        }

        const subtotal = round2(
          lines.reduce((total, line) => total + line.lineTotal, 0),
        );
        const discountTotal = round2(
          lines.reduce((total, line) => total + line.discount, 0),
        );
        const taxTotal = round2(
          lines.reduce((total, line) => total + line.taxAmount, 0),
        );
        const total = subtotal;

        const amountReceived = round2(dto.amountReceived ?? total);
        let changeGiven: number | null = null;

        if (dto.paymentMethod === PaymentMethod.CASH) {
          if (dto.amountReceived === undefined) {
            throw new BadRequestException(
              'Debes indicar el efectivo recibido para el pago en caja',
            );
          }
          if (amountReceived < total) {
            throw new BadRequestException(
              'El efectivo recibido es menor al total de la venta',
            );
          }
          changeGiven = round2(amountReceived - total);
        }

        const code = buildSaleCode();

        const sale = await tx.sale.create({
          data: {
            code,
            channel: SaleChannel.POS,
            status: SaleStatus.COMPLETED,
            customerId: dto.customerId ?? null,
            cashierId: user.id,
            cashSessionId: cashSession.id,
            subtotal,
            taxTotal,
            discountTotal,
            shippingCost: 0,
            total,
            paymentMethod: dto.paymentMethod,
            amountReceived,
            changeGiven,
            deliveryType: DeliveryType.PICKUP,
            notes: dto.notes?.trim(),
            idempotencyKey: idempotencyKey ?? null,
          },
        });

        for (const line of lines) {
          const rows = await tx.$queryRaw<Array<{ stock: number }>>`
            UPDATE "products"
            SET "stock" = "stock" - ${line.quantity}
            WHERE "id" = ${line.productId}
              AND "is_active" = true
              AND "stock" >= ${line.quantity}
            RETURNING "stock"
          `;

          if (rows.length === 0) {
            throw new BadRequestException(
              `Stock insuficiente para ${line.name}`,
            );
          }

          const stockAfter = rows[0].stock;
          const stockBefore = stockAfter + line.quantity;

          await tx.saleItem.create({
            data: {
              saleId: sale.id,
              productId: line.productId,
              productName: line.name,
              sku: line.sku,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              unitCost: line.unitCost,
              taxRate: line.taxRate,
              discount: line.discount,
              lineTotal: line.lineTotal,
            },
          });

          await tx.inventoryMovement.create({
            data: {
              productId: line.productId,
              userId: user.id,
              saleId: sale.id,
              type: InventoryMovementType.SALE,
              quantity: -line.quantity,
              stockBefore,
              stockAfter,
              unitCost: line.unitCost,
              reference: code,
              note: 'Venta POS',
            },
          });
        }

        await tx.payment.create({
          data: {
            saleId: sale.id,
            method: dto.paymentMethod,
            status: PaymentStatus.APPROVED,
            amount: total,
            paidAt: new Date(),
          },
        });

        if (dto.paymentMethod === PaymentMethod.CASH) {
          await tx.cashMovement.create({
            data: {
              cashSessionId: cashSession.id,
              userId: user.id,
              saleId: sale.id,
              type: CashMovementType.SALE,
              amount: total,
              description: `Venta ${code}`,
            },
          });
        }

        return tx.sale.findUniqueOrThrow({
          where: { id: sale.id },
          include: SALE_INCLUDE,
        });
      });
    } catch (error) {
      if (
        idempotencyKey &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.prisma.sale.findUnique({
          where: { idempotencyKey },
          include: SALE_INCLUDE,
        });

        if (existing) {
          return existing;
        }
      }

      throw error;
    }
  }

  async findAll(query: QuerySalesDto, user: AuthenticatedUser) {
    const where: Prisma.SaleWhereInput = {};

    if (user.role === Role.CASHIER) {
      where.cashierId = user.id;
    }

    if (query.channel) {
      where.channel = query.channel;
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.sale.findMany({
        where,
        include: SALE_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.sale.count({ where }),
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

  async findOne(id: string, user: AuthenticatedUser) {
    const sale = await this.prisma.sale.findUnique({
      where: { id },
      include: SALE_INCLUDE,
    });

    if (!sale) {
      throw new NotFoundException('Venta no encontrada');
    }

    if (user.role === Role.CASHIER && sale.cashierId !== user.id) {
      throw new ForbiddenException('La venta pertenece a otro cajero');
    }

    return sale;
  }
}
