import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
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
import { CartService } from '../cart/cart.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateOrderDto, QueryOrdersDto } from './dto/order.dto.js';

const ORDER_INCLUDE = {
  items: {
    include: {
      product: { select: { id: true, sku: true, name: true, imageUrl: true } },
    },
  },
  payments: true,
  customer: { select: { id: true, fullName: true, email: true, phone: true } },
} satisfies Prisma.SaleInclude;

interface OrderLine {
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

function buildOrderCode(): string {
  const stamp = Date.now().toString(36).toUpperCase();
  return `ORD-${stamp}-${randomInt(100, 1000)}`;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cartService: CartService,
  ) {}

  async createFromCart(
    dto: CreateOrderDto,
    user: AuthenticatedUser,
    sessionId?: string,
  ) {
    const idempotencyKey = dto.idempotencyKey?.trim();

    if (idempotencyKey) {
      const existing = await this.prisma.sale.findUnique({
        where: { idempotencyKey },
        include: ORDER_INCLUDE,
      });

      if (existing) {
        return existing;
      }
    }

    const cart = await this.cartService.getCart(user, sessionId);

    if (!cart.items.length) {
      throw new BadRequestException('El carrito está vacío');
    }

    if (dto.deliveryType === DeliveryType.DELIVERY && !dto.deliveryAddress?.trim()) {
      throw new BadRequestException('La dirección de entrega es obligatoria para envío a domicilio');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const lines: OrderLine[] = [];
        let subtotal = 0;
        let discountTotal = 0;
        let taxTotal = 0;

        for (const item of cart.items) {
          if (!item.product.isActive) {
            throw new BadRequestException(`El producto ${item.product.name} ya no está disponible`);
          }
          if (item.quantity > item.product.stock) {
            throw new BadRequestException(`Stock insuficiente para ${item.product.name}`);
          }

          const unitPrice = Number(item.product.price);
          const gross = round2(unitPrice * item.quantity);
          const lineTotal = gross;
          const taxRate = 0;
          const taxAmount = 0;

          lines.push({
            productId: item.product.id,
            sku: item.product.sku,
            name: item.product.name,
            quantity: item.quantity,
            unitPrice,
            unitCost: 0,
            taxRate,
            discount: 0,
            lineTotal,
            taxAmount,
          });

          subtotal = round2(subtotal + lineTotal);
          taxTotal = round2(taxTotal + taxAmount);
        }

        const shippingCost = dto.deliveryType === DeliveryType.DELIVERY ? 5.0 : 0;
        const total = round2(subtotal + taxTotal + shippingCost - discountTotal);

        const code = buildOrderCode();

        const order = await tx.sale.create({
          data: {
            code,
            channel: SaleChannel.ONLINE,
            status: SaleStatus.PENDING_PAYMENT,
            customerId: user.id,
            subtotal,
            taxTotal,
            discountTotal,
            shippingCost,
            total,
            paymentMethod: dto.paymentMethod,
            deliveryType: dto.deliveryType,
            deliveryAddress: dto.deliveryAddress?.trim() ?? null,
            contactPhone: dto.contactPhone?.trim() ?? null,
            notes: dto.notes?.trim() ?? null,
            idempotencyKey: idempotencyKey ?? null,
          },
        });

        for (const line of lines) {
          await tx.saleItem.create({
            data: {
              saleId: order.id,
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
        }

        await tx.payment.create({
          data: {
            saleId: order.id,
            method: dto.paymentMethod,
            status: PaymentStatus.PENDING,
            amount: total,
          },
        });

        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });

        if (sessionId) {
          await tx.cart.deleteMany({ where: { sessionId } });
        }

        return tx.sale.findUniqueOrThrow({
          where: { id: order.id },
          include: ORDER_INCLUDE,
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
          include: ORDER_INCLUDE,
        });
        if (existing) return existing;
      }
      throw error;
    }
  }

  async findAll(query: QueryOrdersDto, user: AuthenticatedUser) {
    const where: Prisma.SaleWhereInput = {
      channel: SaleChannel.ONLINE,
      customerId: user.role === Role.CUSTOMER ? user.id : undefined,
    };

    if (query.status) {
      where.status = query.status as SaleStatus;
    }
    if (query.deliveryType) {
      where.deliveryType = query.deliveryType as DeliveryType;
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
        include: ORDER_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.sale.count({ where }),
    ]);

    return {
      items,
      meta: { total, page: query.page, limit: query.limit, totalPages: Math.ceil(total / query.limit) },
    };
  }

  async findOne(id: string, user: AuthenticatedUser) {
    const order = await this.prisma.sale.findUnique({
      where: { id },
      include: ORDER_INCLUDE,
    });

    if (!order || order.channel !== SaleChannel.ONLINE) {
      throw new NotFoundException('Pedido no encontrado');
    }

    if (user.role === Role.CUSTOMER && order.customerId !== user.id) {
      throw new ForbiddenException('El pedido pertenece a otro cliente');
    }

    return order;
  }

  async cancel(id: string, user: AuthenticatedUser, reason?: string) {
    const order = await this.findOne(id, user);

    const cancellableStatuses: SaleStatus[] = [SaleStatus.PENDING_PAYMENT, SaleStatus.PAID];

    if (!cancellableStatuses.includes(order.status)) {
      throw new BadRequestException('El pedido no puede cancelarse en su estado actual');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.sale.update({
        where: { id },
        data: {
          status: SaleStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelReason: reason ?? 'Cancelado por el cliente',
        },
      });

      if (order.status === SaleStatus.PAID) {
        await tx.payment.updateMany({
          where: { saleId: id, status: PaymentStatus.APPROVED },
          data: { status: PaymentStatus.REFUNDED },
        });
      }

      for (const item of order.items) {
        if (item.productId) {
          await tx.inventoryMovement.create({
            data: {
              productId: item.productId,
              saleId: id,
              userId: user.id,
              type: InventoryMovementType.RETURN,
              quantity: item.quantity,
              stockBefore: 0,
              stockAfter: 0,
              unitCost: item.unitCost,
              reference: order.code,
              note: `Devolución por cancelación: ${reason ?? 'Cliente'}`,
            },
          });
        }
      }

      return tx.sale.findUniqueOrThrow({ where: { id }, include: ORDER_INCLUDE });
    });
  }
}
