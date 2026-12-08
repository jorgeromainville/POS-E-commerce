import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface.js';
import { AdjustInventoryDto } from './dto/adjust-inventory.dto.js';
import { QueryInventoryMovementsDto } from './dto/query-inventory-movements.dto.js';
import { ReserveStockDto } from './dto/reserve-stock.dto.js';
import { InventoryService } from './inventory.service.js';

@ApiTags('Inventory')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Get('movements')
  @Roles(Role.ADMIN, Role.CASHIER)
  @ApiOperation({ summary: 'Historial de movimientos de inventario' })
  findAll(@Query() query: QueryInventoryMovementsDto) {
    return this.inventoryService.findAll(query);
  }

  @Get('kardex/:productId')
  @Roles(Role.ADMIN, Role.CASHIER)
  @ApiOperation({ summary: 'Kardex de un producto' })
  getKardex(
    @Param('productId') productId: string,
    @Query() query: QueryInventoryMovementsDto,
  ) {
    return this.inventoryService.getKardex(productId, query);
  }

  @Get('low-stock')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Productos con stock bajo' })
  getLowStock() {
    return this.inventoryService.getLowStock();
  }

  @Post(':productId/adjust')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Ajuste de inventario (compra, devolución, ajuste)' })
  adjust(
    @Param('productId') productId: string,
    @Body() dto: AdjustInventoryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.inventoryService.adjust(productId, dto, user);
  }

  @Post('reserve')
  @Roles(Role.ADMIN, Role.CASHIER)
  @ApiOperation({ summary: 'Reservar stock para pedido' })
  reserve(
    @Body() dto: ReserveStockDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.inventoryService.reserve(dto, user);
  }

  @Patch(':productId/release')
  @Roles(Role.ADMIN, Role.CASHIER)
  @ApiOperation({ summary: 'Liberar reserva de stock' })
  release(
    @Param('productId') productId: string,
    @Body('quantity') quantity: number,
    @Body('idempotencyKey') idempotencyKey: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.inventoryService.release(productId, quantity, user, idempotencyKey);
  }
}
