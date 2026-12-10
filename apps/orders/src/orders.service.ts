import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { JwtPayload, logEvent, Role } from '@app/common';
import { ProductsClient, RemoteProduct } from './clients';
import { CreateOrderDto, OrderQueryDto } from './dto';
import { AuditLog, Order } from './entities';
import { persistOrder } from './order-persistence';
import { priceOrder } from './pricing';

export interface RequestContext { correlationId: string; ip: string | null }

const view = (o: Order) => ({
  id: o.id,
  customerId: o.customerId,
  total: o.total,
  createdAt: o.createdAt,
  items: (o.items ?? []).map((i) => ({
    productId: i.productId, sku: i.productSku, name: i.productName, quantity: i.quantity, unitPrice: i.unitPrice, subtotal: i.subtotal,
  })),
});

@Injectable()
export class OrdersService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly products: ProductsClient) {}

  /**
   * Crear orden (solo CLIENTE; el ActiveUserGuard ya confirmó con Usuarios que está activo).
   * 1. Sin productos repetidos (una línea por producto, también UNIQUE en la BD).
   * 2. Cada producto se consulta al MS Productos: inexistente o inactivo -> 422; respuesta inválida -> 502;
   *    servicio caído -> 503. En todos los casos no se escribe nada.
   * 3. Precio, subtotales y total los calcula el servidor (decimal.js).
   * 4. Orden + ítems + auditoría en una transacción.
   */
  async create(dto: CreateOrderDto, user: JwtPayload, ctx: RequestContext) {
    const ids = dto.items.map((i) => i.productId.toLowerCase());
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Producto repetido en la orden');

    const fetched = await Promise.all(dto.items.map((i) => this.products.getProduct(i.productId, ctx.correlationId)));
    const invalid = dto.items.filter((_, idx) => !fetched[idx] || !fetched[idx]!.active).map((i) => i.productId);
    if (invalid.length > 0) {
      await this.audit(ctx, user.sub, 'ORDER_REJECTED', null, { reason: 'invalid_product', products: invalid });
      throw new UnprocessableEntityException(`Producto inexistente o inactivo: ${invalid.join(', ')}`);
    }
    const catalog = new Map<string, RemoteProduct>(dto.items.map((it, idx) => [it.productId, fetched[idx]!]));
    const { lines, total } = priceOrder(dto.items, catalog);

    const id = await persistOrder(this.ds, { customerId: user.sub, total, lines }, { correlationId: ctx.correlationId, actorId: user.sub, ip: ctx.ip });
    logEvent('info', 'order_created', { correlationId: ctx.correlationId, userId: user.sub, orderId: id, total });
    return this.load(id);
  }

  /** CLIENTE: solo sus órdenes. OPERADOR: todas (solo lectura). [I1] */
  async list(user: JwtPayload, q: OrderQueryDto) {
    const where = this.canSeeAll(user) ? {} : { customerId: user.sub };
    const [items, total] = await this.ds.getRepository(Order).findAndCount({
      where, order: { createdAt: 'DESC', id: 'ASC' }, skip: (q.page - 1) * q.limit, take: q.limit,
    });
    return { items: items.map(view), total, page: q.page, limit: q.limit };
  }

  /**
   * [I1] CWE-639. Autorización sobre la orden concreta: un CLIENTE que pide una orden ajena recibe 404
   * (igual que si no existiera, para no confirmar su existencia) y el intento queda auditado.
   */
  async findOne(id: string, user: JwtPayload, ctx: RequestContext) {
    const order = await this.ds.getRepository(Order).findOne({ where: { id } });
    if (order && (this.canSeeAll(user) || order.customerId === user.sub)) return view(order);
    if (order) await this.audit(ctx, user.sub, 'ORDER_ACCESS_DENIED', id, { ownerMismatch: true });
    throw new NotFoundException('Orden no encontrada');
  }

  private canSeeAll(user: JwtPayload) {
    return user.roles.includes(Role.OPERADOR);
  }

  private async load(id: string) {
    return view(await this.ds.getRepository(Order).findOneOrFail({ where: { id } }));
  }

  private async audit(ctx: RequestContext, actorId: string, action: string, orderId: string | null, details: Record<string, unknown>) {
    await this.ds.getRepository(AuditLog).insert({ id: randomUUID(), correlationId: ctx.correlationId, actorId, action, orderId, ip: ctx.ip, details: details as any });
    logEvent('warn', action.toLowerCase(), { correlationId: ctx.correlationId, userId: actorId, orderId });
  }
}
