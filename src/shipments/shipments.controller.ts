import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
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
import { QueryShipmentsDto, UpdateDeliveryDto } from './dto/shipment.dto.js';
import { ShipmentsService } from './shipments.service.js';

@ApiTags('Shipments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('shipments')
export class ShipmentsController {
  constructor(private readonly shipmentsService: ShipmentsService) {}

  @Get()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Listar envíos (solo admin)' })
  findAll(@Query() query: QueryShipmentsDto) {
    return this.shipmentsService.findAll(query);
  }

  @Get('order/:orderId')
  @Roles(Role.ADMIN, Role.CUSTOMER)
  @ApiOperation({ summary: 'Ver envío de un pedido' })
  findByOrder(
    @Param('orderId') orderId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.shipmentsService.findByOrder(orderId, user);
  }

  @Patch('order/:orderId')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Actualizar estado de envío (admin)' })
  updateStatus(
    @Param('orderId') orderId: string,
    @Body() dto: UpdateDeliveryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.shipmentsService.updateStatus(orderId, dto, user);
  }
}
