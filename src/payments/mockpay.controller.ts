import { Controller, Get, HttpCode, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Role } from '../generated/prisma/client.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface.js';
import { MockpayWebhookDto } from './dto/mockpay.dto.js';
import { PaymentsService } from './payments.service.js';

function renderPage(title: string, message: string, tone: 'ok' | 'warn'): string {
  const color = tone === 'ok' ? '#16a34a' : '#f59e0b';
  const icon = tone === 'ok' ? '✓' : '!';

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · MockPay</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0f;color:#f4f4f5;font-family:system-ui,Segoe UI,sans-serif;padding:24px}
  .card{max-width:540px;width:100%;padding:40px;border-radius:18px;background:#16161c;border:1px solid #2a2a33;text-align:center}
  .dot{width:60px;height:60px;border-radius:50%;display:grid;place-items:center;margin:0 auto 20px;background:${color}22;color:${color};font-size:30px;font-weight:700}
  h1{font-size:23px;margin:0 0 12px}
  p{color:#a8a8b0;line-height:1.6;margin:0 0 24px}
  a{display:inline-block;padding:11px 20px;border-radius:10px;background:${color};color:#0b0b0f;font-weight:700;text-decoration:none}
</style>
</head>
<body>
  <main class="card">
    <div class="dot">${icon}</div>
    <h1>${title}</h1>
    <p>${message}</p>
    <a href="https://pos-e-commerce-ouh2.onrender.com/api/docs">Ir a la API</a>
  </main>
</body>
</html>`;
}

@ApiTags('Payments (MockPay)')
@Controller('payments/mockpay')
export class MockpayController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('webhook')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Webhook público de MockPay (servidor a servidor)',
  })
  @ApiBody({ type: MockpayWebhookDto })
  webhook(@Req() request: Request) {
    return this.paymentsService.handleMockpayWebhook(request.body as MockpayWebhookDto);
  }

  @Get('result')
  @ApiOperation({ summary: 'Página pública de retorno tras un pago exitoso' })
  result(@Res({ passthrough: false }) response: Response): void {
    response
      .type('html')
      .send(
        renderPage(
          'Pago recibido',
          'MockPay procesó el cobro. Podés cerrar esta pestaña y volver a la demo: el pedido se actualiza solo cuando llega el webhook.',
          'ok',
        ),
      );
  }

  @Get('cancel')
  @ApiOperation({ summary: 'Página pública de retorno tras cancelar el pago' })
  cancel(@Res({ passthrough: false }) response: Response): void {
    response
      .type('html')
      .send(
        renderPage(
          'Pago cancelado',
          'No se completó el cobro. Volvé a la demo y generá una nueva intención de pago cuando quieras.',
          'warn',
        ),
      );
  }

  @Post(':saleId/intent')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.CUSTOMER, Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Crear intención de pago en MockPay y devolver el checkout',
  })
  createIntent(@Param('saleId') saleId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.paymentsService.createMockpayIntent(saleId, user);
  }
}
