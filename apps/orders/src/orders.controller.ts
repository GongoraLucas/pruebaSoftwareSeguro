import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ClientIp, CorrelationId, CurrentUser, JwtPayload, Public, Role, Roles } from '@app/common';
import { CreateOrderDto, OrderQueryDto } from './dto';
import { OrdersService } from './orders.service';

/**
 * Operaciones y roles autorizados (negar por defecto: ADMIN no tiene acceso a órdenes):
 *   POST /orders       CLIENTE            crea una orden propia
 *   GET  /orders       CLIENTE, OPERADOR  CLIENTE ve las suyas; OPERADOR todas
 *   GET  /orders/:id   CLIENTE, OPERADOR  CLIENTE solo la suya (si no, 404); OPERADOR cualquiera
 */
@Controller()
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Public() @Get('health')
  health() { return { status: 'ok' }; }

  @Post('orders') @Roles(Role.CLIENTE)
  create(@Body() dto: CreateOrderDto, @CurrentUser() user: JwtPayload, @CorrelationId() correlationId: string, @ClientIp() ip: string | null) {
    return this.orders.create(dto, user, { correlationId, ip });
  }

  @Get('orders') @Roles(Role.CLIENTE, Role.OPERADOR)
  list(@Query() q: OrderQueryDto, @CurrentUser() user: JwtPayload) {
    return this.orders.list(user, q);
  }

  @Get('orders/:id') @Roles(Role.CLIENTE, Role.OPERADOR)
  get(@Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() user: JwtPayload, @CorrelationId() correlationId: string, @ClientIp() ip: string | null) {
    return this.orders.findOne(id, user, { correlationId, ip });
  }
}
