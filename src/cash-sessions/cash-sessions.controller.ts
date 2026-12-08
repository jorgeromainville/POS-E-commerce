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
import { CashSessionsService } from './cash-sessions.service.js';
import { CloseCashSessionDto } from './dto/close-cash-session.dto.js';
import { CreateCashMovementDto } from './dto/create-cash-movement.dto.js';
import { OpenCashSessionDto } from './dto/open-cash-session.dto.js';
import { QueryCashSessionsDto } from './dto/query-cash-sessions.dto.js';

@ApiTags('Cash Sessions')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('cash-sessions')
export class CashSessionsController {
  constructor(private readonly cashSessionsService: CashSessionsService) {}

  @Get()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Listar sesiones de caja' })
  findAll(@Query() query: QueryCashSessionsDto) {
    return this.cashSessionsService.findAll(query);
  }

  @Get('current')
  @Roles(Role.ADMIN, Role.CASHIER)
  @ApiOperation({ summary: 'Consultar la caja abierta del terminal' })
  findCurrent(
    @Query('terminalId') terminalId: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.cashSessionsService.findCurrent(user, terminalId);
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.CASHIER)
  @ApiOperation({ summary: 'Detalle de una sesión de caja' })
  findOne(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.cashSessionsService.findOne(id, user);
  }

  @Post('open')
  @Roles(Role.ADMIN, Role.CASHIER)
  @ApiOperation({ summary: 'Abrir caja con fondo inicial' })
  open(
    @Body() dto: OpenCashSessionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.cashSessionsService.open(dto, user);
  }

  @Patch(':id/close')
  @Roles(Role.ADMIN, Role.CASHIER)
  @ApiOperation({ summary: 'Cerrar caja y calcular diferencia' })
  close(
    @Param('id') id: string,
    @Body() dto: CloseCashSessionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.cashSessionsService.close(id, dto, user);
  }

  @Post(':id/movements')
  @Roles(Role.ADMIN, Role.CASHIER)
  @ApiOperation({ summary: 'Registrar depósito, retiro o gasto' })
  addMovement(
    @Param('id') id: string,
    @Body() dto: CreateCashMovementDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.cashSessionsService.addMovement(id, dto, user);
  }

  @Get(':id/movements')
  @Roles(Role.ADMIN, Role.CASHIER)
  @ApiOperation({ summary: 'Listar movimientos de la caja' })
  listMovements(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.cashSessionsService.listMovements(id, user);
  }
}
