import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, OneToMany, PrimaryColumn } from 'typeorm';

/** Importes como texto decimal ("939.79"): numeric de PostgreSQL sin pasar por coma flotante. */
@Entity('orders')
export class Order {
  @PrimaryColumn('uuid') id!: string;
  @Column({ name: 'customer_id', type: 'uuid' }) customerId!: string;
  @Column({ type: 'numeric' }) total!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @OneToMany(() => OrderItem, (i) => i.order, { eager: true }) items!: OrderItem[];
}

@Entity('order_items')
export class OrderItem {
  @PrimaryColumn('uuid') id!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ name: 'product_id', type: 'uuid' }) productId!: string;
  @Column({ name: 'product_sku' }) productSku!: string;
  @Column({ name: 'product_name' }) productName!: string;
  @Column() quantity!: number;
  @Column({ name: 'unit_price', type: 'numeric' }) unitPrice!: string;
  @Column({ type: 'numeric' }) subtotal!: string;
  @ManyToOne(() => Order, (o) => o.items) @JoinColumn({ name: 'order_id' }) order!: Order;
}

/** [R1] Auditoría de solo inserción (la cuenta del servicio no tiene UPDATE/DELETE: ver db/orders/init). */
@Entity('audit_logs')
export class AuditLog {
  @PrimaryColumn('uuid') id!: string;
  @Column({ name: 'correlation_id' }) correlationId!: string;
  @Column({ name: 'actor_id', type: 'uuid', nullable: true }) actorId!: string | null;
  @Column() action!: string;
  @Column({ name: 'order_id', type: 'uuid', nullable: true }) orderId!: string | null;
  @Column({ type: 'jsonb' }) details!: Record<string, unknown>;
  @Column({ type: 'varchar', nullable: true }) ip!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}
