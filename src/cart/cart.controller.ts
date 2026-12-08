import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface.js';
import { AddToCartDto, QueryCartDto, UpdateCartItemDto } from './dto/cart.dto.js';
import { CartService } from './cart.service.js';

@ApiTags('Cart')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('cart')
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @Get()
  @ApiOperation({ summary: 'Ver carrito (usuario autenticado o sesión anónima)' })
  getCart(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query() query: QueryCartDto,
  ) {
    return this.cartService.getCart(user, query.sessionId);
  }

  @Post('items')
  @ApiOperation({ summary: 'Agregar producto al carrito' })
  addItem(
    @CurrentUser() user: AuthenticatedUser | null,
    @Body() dto: AddToCartDto,
    @Query('sessionId') sessionId?: string,
  ) {
    return this.cartService.addItem(user, dto, sessionId);
  }

  @Patch('items/:productId')
  @ApiOperation({ summary: 'Actualizar cantidad de un item' })
  updateItem(
    @CurrentUser() user: AuthenticatedUser | null,
    @Param('productId') productId: string,
    @Body() dto: UpdateCartItemDto,
    @Query('sessionId') sessionId?: string,
  ) {
    return this.cartService.updateItem(user, productId, dto, sessionId);
  }

  @Delete('items/:productId')
  @ApiOperation({ summary: 'Quitar producto del carrito' })
  removeItem(
    @CurrentUser() user: AuthenticatedUser | null,
    @Param('productId') productId: string,
    @Query('sessionId') sessionId?: string,
  ) {
    return this.cartService.removeItem(user, productId, sessionId);
  }

  @Delete()
  @ApiOperation({ summary: 'Vaciar carrito' })
  clearCart(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('sessionId') sessionId?: string,
  ) {
    return this.cartService.clearCart(user, sessionId);
  }

  @Post('merge')
  @ApiOperation({ summary: 'Fusionar carrito anónimo al iniciar sesión' })
  mergeCarts(
    @CurrentUser() user: AuthenticatedUser,
    @Query('sessionId') sessionId: string,
  ) {
    return this.cartService.mergeCarts(user, sessionId);
  }
}
