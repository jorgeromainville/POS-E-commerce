import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { slugify } from '../common/utils/slugify.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import {
  ProductSort,
  QueryProductsDto,
} from './dto/query-products.dto.js';
import { UpdateProductDto } from './dto/update-product.dto.js';

const PRODUCT_INCLUDE = {
  category: {
    select: { id: true, name: true, slug: true },
  },
} satisfies Prisma.ProductInclude;

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateProductDto, userId: string) {
    await this.assertCategory(dto.categoryId);

    const slug = await this.buildUniqueSlug(dto.name);
    const initialStock = dto.stock ?? 0;

    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          sku: dto.sku.trim().toUpperCase(),
          barcode: dto.barcode?.trim(),
          name: dto.name.trim(),
          slug,
          description: dto.description?.trim(),
          price: dto.price,
          cost: dto.cost ?? 0,
          taxRate: dto.taxRate ?? 0,
          stock: initialStock,
          minStock: dto.minStock ?? 0,
          unit: dto.unit ?? 'UNIT',
          imageUrl: dto.imageUrl,
          isActive: dto.isActive ?? true,
          categoryId: dto.categoryId,
        },
        include: PRODUCT_INCLUDE,
      });

      if (initialStock > 0) {
        await tx.inventoryMovement.create({
          data: {
            productId: product.id,
            userId,
            type: 'ADJUSTMENT',
            quantity: initialStock,
            stockBefore: 0,
            stockAfter: initialStock,
            unitCost: dto.cost ?? 0,
            reference: 'INITIAL_STOCK',
            note: 'Carga inicial de stock al crear el producto',
          },
        });
      }

      return product;
    });
  }

  async findAll(query: QueryProductsDto, includeInactive = false) {
    const where: Prisma.ProductWhereInput = {};

    if (!includeInactive) {
      where.isActive = true;
    }
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { sku: { contains: query.search, mode: 'insensitive' } },
        { barcode: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    if (query.categoryId) {
      where.categoryId = query.categoryId;
    }
    if (query.minPrice !== undefined || query.maxPrice !== undefined) {
      where.price = {
        ...(query.minPrice !== undefined ? { gte: query.minPrice } : {}),
        ...(query.maxPrice !== undefined ? { lte: query.maxPrice } : {}),
      };
    }
    if (query.inStock) {
      where.stock = { gt: 0 };
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        include: PRODUCT_INCLUDE,
        orderBy: this.buildOrderBy(query.sort),
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.product.count({ where }),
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

  async findOne(id: string, includeInactive = false) {
    const product = await this.prisma.product.findFirst({
      where: {
        id,
        ...(includeInactive ? {} : { isActive: true }),
      },
      include: PRODUCT_INCLUDE,
    });

    if (!product) {
      throw new NotFoundException('Producto no encontrado');
    }

    return product;
  }

  async findLowStock() {
    const products = await this.prisma.product.findMany({
      where: { isActive: true },
      include: PRODUCT_INCLUDE,
      orderBy: { stock: 'asc' },
    });

    return products.filter((product) => product.stock <= product.minStock);
  }

  async update(id: string, dto: UpdateProductDto) {
    const current = await this.findOne(id, true);

    if (dto.categoryId && dto.categoryId !== current.categoryId) {
      await this.assertCategory(dto.categoryId);
    }

    const data: Prisma.ProductUpdateInput = {
      sku: dto.sku?.trim().toUpperCase(),
      barcode: dto.barcode?.trim(),
      name: dto.name?.trim(),
      description: dto.description?.trim(),
      price: dto.price,
      cost: dto.cost,
      taxRate: dto.taxRate,
      minStock: dto.minStock,
      unit: dto.unit,
      imageUrl: dto.imageUrl,
      isActive: dto.isActive,
      category: dto.categoryId ? { connect: { id: dto.categoryId } } : undefined,
    };

    if (dto.name && dto.name.trim() !== current.name) {
      data.slug = await this.buildUniqueSlug(dto.name, id);
    }

    return this.prisma.product.update({
      where: { id },
      data,
      include: PRODUCT_INCLUDE,
    });
  }

  async remove(id: string) {
    await this.findOne(id, true);

    return this.prisma.product.update({
      where: { id },
      data: { isActive: false },
      include: PRODUCT_INCLUDE,
    });
  }

  private async assertCategory(categoryId: string): Promise<void> {
    const category = await this.prisma.category.findFirst({
      where: { id: categoryId, isActive: true },
      select: { id: true },
    });

    if (!category) {
      throw new BadRequestException('La categoría no existe o está inactiva');
    }
  }

  private buildOrderBy(sort: ProductSort): Prisma.ProductOrderByWithRelationInput {
    switch (sort) {
      case 'name_asc':
        return { name: 'asc' };
      case 'price_asc':
        return { price: 'asc' };
      case 'price_desc':
        return { price: 'desc' };
      case 'newest':
      default:
        return { createdAt: 'desc' };
    }
  }

  private async buildUniqueSlug(
    name: string,
    excludeId?: string,
  ): Promise<string> {
    const base = slugify(name) || 'producto';
    let candidate = base;
    let counter = 2;

    while (
      await this.prisma.product.findFirst({
        where: {
          slug: candidate,
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
        select: { id: true },
      })
    ) {
      candidate = `${base}-${counter}`;
      counter += 1;
    }

    return candidate;
  }
}
