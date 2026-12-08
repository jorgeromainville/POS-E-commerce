import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AddToCartDto, UpdateCartItemDto } from './dto/cart.dto.js';

const CART_INCLUDE = {
  items: {
    include: {
      product: {
        select: {
          id: true,
          sku: true,
          name: true,
          price: true,
          imageUrl: true,
          stock: true,
          isActive: true,
        },
      },
    },
  },
} satisfies Prisma.CartInclude;

@Injectable()
export class CartService {
  constructor(private readonly prisma: PrismaService) {}

  private async getOrCreateCart(user: AuthenticatedUser | null, sessionId?: string) {
    if (user) {
      let cart = await this.prisma.cart.findUnique({
        where: { userId: user.id },
        include: CART_INCLUDE,
      });

      if (!cart) {
        cart = await this.prisma.cart.create({
          data: { userId: user.id },
          include: CART_INCLUDE,
        });
      }
      return cart;
    }

    if (!sessionId) {
      throw new BadRequestException('Se requiere sessionId para carritos anónimos');
    }

    let cart = await this.prisma.cart.findUnique({
      where: { sessionId },
      include: CART_INCLUDE,
    });

    if (!cart) {
      cart = await this.prisma.cart.create({
        data: { sessionId },
        include: CART_INCLUDE,
      });
    }
    return cart;
  }

  async getCart(user: AuthenticatedUser | null, sessionId?: string) {
    return this.getOrCreateCart(user, sessionId);
  }

  async addItem(
    user: AuthenticatedUser | null,
    dto: AddToCartDto,
    sessionId?: string,
  ) {
    const cart = await this.getOrCreateCart(user, sessionId);

    const product = await this.prisma.product.findFirst({
      where: { id: dto.productId, isActive: true },
      select: { id: true, stock: true },
    });

    if (!product) {
      throw new NotFoundException('Producto no encontrado o inactivo');
    }

    const existingItem = await this.prisma.cartItem.findUnique({
      where: { cartId_productId: { cartId: cart.id, productId: dto.productId } },
    });

    const newQuantity = (existingItem?.quantity ?? 0) + dto.quantity;

    if (newQuantity > product.stock) {
      throw new BadRequestException('Stock insuficiente');
    }

    if (existingItem) {
      return this.prisma.cartItem.update({
        where: { id: existingItem.id },
        data: { quantity: newQuantity },
        include: { product: { select: { id: true, sku: true, name: true, price: true, imageUrl: true } } },
      });
    }

    return this.prisma.cartItem.create({
      data: {
        cartId: cart.id,
        productId: dto.productId,
        quantity: dto.quantity,
      },
      include: { product: { select: { id: true, sku: true, name: true, price: true, imageUrl: true } } },
    });
  }

  async updateItem(
    user: AuthenticatedUser | null,
    productId: string,
    dto: UpdateCartItemDto,
    sessionId?: string,
  ) {
    const cart = await this.getOrCreateCart(user, sessionId);

    const item = await this.prisma.cartItem.findUnique({
      where: { cartId_productId: { cartId: cart.id, productId } },
    });

    if (!item) {
      throw new NotFoundException('El producto no está en el carrito');
    }

    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { stock: true },
    });

    if (!product || dto.quantity > product.stock) {
      throw new BadRequestException('Stock insuficiente');
    }

    return this.prisma.cartItem.update({
      where: { id: item.id },
      data: { quantity: dto.quantity },
      include: { product: { select: { id: true, sku: true, name: true, price: true, imageUrl: true } } },
    });
  }

  async removeItem(
    user: AuthenticatedUser | null,
    productId: string,
    sessionId?: string,
  ) {
    const cart = await this.getOrCreateCart(user, sessionId);

    const item = await this.prisma.cartItem.findUnique({
      where: { cartId_productId: { cartId: cart.id, productId } },
    });

    if (!item) {
      throw new NotFoundException('El producto no está en el carrito');
    }

    await this.prisma.cartItem.delete({ where: { id: item.id } });

    return { success: true };
  }

  async clearCart(user: AuthenticatedUser | null, sessionId?: string) {
    const cart = await this.getOrCreateCart(user, sessionId);

    await this.prisma.cartItem.deleteMany({ where: { cartId: cart.id } });

    return { success: true };
  }

  async mergeCarts(user: AuthenticatedUser, sessionId: string) {
    const anonCart = await this.prisma.cart.findUnique({
      where: { sessionId },
      include: { items: true },
    });

    if (!anonCart || anonCart.items.length === 0) {
      return { merged: 0 };
    }

    const userCart = await this.getOrCreateCart(user);
    let merged = 0;

    for (const item of anonCart.items) {
      const product = await this.prisma.product.findUnique({
        where: { id: item.productId },
        select: { stock: true },
      });

      if (!product) continue;

      const existing = await this.prisma.cartItem.findUnique({
        where: { cartId_productId: { cartId: userCart.id, productId: item.productId } },
      });

      const newQty = Math.min(
        (existing?.quantity ?? 0) + item.quantity,
        product.stock,
      );

      if (existing) {
        await this.prisma.cartItem.update({
          where: { id: existing.id },
          data: { quantity: newQty },
        });
      } else {
        await this.prisma.cartItem.create({
          data: {
            cartId: userCart.id,
            productId: item.productId,
            quantity: newQty,
          },
        });
      }
      merged++;
    }

    await this.prisma.cart.delete({ where: { id: anonCart.id } });

    return { merged };
  }
}
