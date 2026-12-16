import crypto from 'node:crypto';
import type { IDatabaseAdapter } from '../db.js';
import type { Compra, CompraItem, MovimientoKardex } from '../types.js';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Patrón FACADE (Gestionar compras - RF005.1 a RF005.4):
 * Coordina la validación de RUC/productos, guardado conjunto de cabecera y detalle,
 * recepción física con incremento automático de stock en Kardex y anulación con reverso.
 */
export class GestionComprasFacade {
  constructor(private readonly db: IDatabaseAdapter) {}

  listar(filtros?: { sucursalId?: string; estado?: string; proveedor?: string }): {
    compras: Compra[];
    kardex: MovimientoKardex[];
  } {
    const data = this.db.read();
    let compras = data.compras;
    if (filtros?.sucursalId) compras = compras.filter((c) => c.sucursalId === filtros.sucursalId);
    if (filtros?.estado) compras = compras.filter((c) => c.estado === filtros.estado);
    if (filtros?.proveedor) {
      const q = filtros.proveedor.toLowerCase();
      compras = compras.filter(
        (c) => c.proveedorNombre.toLowerCase().includes(q) || c.proveedorRuc.includes(q)
      );
    }
    return { compras, kardex: data.kardex.slice(0, 150) };
  }

  registrarOrden(
    input: {
      proveedorRuc: string;
      proveedorNombre: string;
      sucursalId: string;
      fecha: string;
      items: Array<{ productoId: string; nombre?: string; cantidad: number; costoUnitario: number }>;
    },
    usuarioNombre: string
  ): Compra {
    const ruc = String(input.proveedorRuc || '').trim();
    if (!/^\d{13}$/.test(ruc)) {
      throw new Error('El RUC ecuatoriano debe tener exactamente 13 dígitos numéricos.');
    }
    if (!input.proveedorNombre?.trim() || !input.sucursalId || !input.fecha || !input.items?.length) {
      throw new Error('Proveedor, sucursal, fecha y al menos un insumo son obligatorios.');
    }

    const data = this.db.read();
    const itemsValidados: CompraItem[] = input.items.map((item) => {
      const prod = data.productos.find((p) => p.id === item.productoId && p.activo);
      if (!prod) {
        throw new Error(`El insumo seleccionado (${item.productoId}) no existe o está inactivo.`);
      }
      const cantidad = Number(item.cantidad);
      const costoUnitario = Number(item.costoUnitario);
      if (cantidad <= 0 || costoUnitario <= 0) {
        throw new Error('Todas las cantidades y costos unitarios deben ser mayores a 0.');
      }
      return {
        productoId: prod.id,
        nombre: prod.nombre,
        cantidad,
        costoUnitario,
        subtotal: round2(cantidad * costoUnitario),
      };
    });

    const total = round2(itemsValidados.reduce((acc, i) => acc + i.subtotal, 0));
    let created!: Compra;
    this.db.update((d) => {
      created = {
        id: `cmp-${crypto.randomBytes(4).toString('hex')}`,
        numeroOrden: `OC-${String(d.compras.length + 1).padStart(4, '0')}`,
        proveedorRuc: ruc,
        proveedorNombre: input.proveedorNombre.trim(),
        sucursalId: input.sucursalId,
        fecha: input.fecha,
        estado: 'PENDIENTE',
        usuarioRegistro: usuarioNombre,
        total,
        items: itemsValidados,
      };
      d.compras.unshift(created);
    });
    return created;
  }

  recibirOrden(id: string, usuarioNombre: string): Compra {
    const data = this.db.read();
    const compra = data.compras.find((c) => c.id === id);
    if (!compra) throw new Error('Orden de compra no encontrada.');
    if (compra.estado !== 'PENDIENTE') {
      throw new Error('Solo se pueden recibir órdenes en estado PENDIENTE.');
    }

    let updated!: Compra;
    this.db.update((d) => {
      const cmp = d.compras.find((c) => c.id === id)!;
      const now = new Date().toISOString();
      cmp.estado = 'RECIBIDA';
      cmp.usuarioRecepcion = usuarioNombre;
      cmp.fechaRecepcion = now;
      for (const item of cmp.items) {
        const prod = d.productos.find((p) => p.id === item.productoId);
        if (prod) {
          const saldoAnterior = prod.stockPorSucursal[cmp.sucursalId] ?? 0;
          const saldoNuevo = round2(saldoAnterior + item.cantidad);
          prod.stockPorSucursal[cmp.sucursalId] = saldoNuevo;
          d.kardex.unshift({
            id: `kdx-${crypto.randomBytes(4).toString('hex')}`,
            fecha: now,
            sucursalId: cmp.sucursalId,
            productoId: prod.id,
            productoNombre: prod.nombre,
            tipo: 'COMPRA',
            cantidad: item.cantidad,
            saldoAnterior,
            saldoNuevo,
            referencia: cmp.numeroOrden,
            usuario: usuarioNombre,
          });
        }
      }
      updated = { ...cmp };
    });
    return updated;
  }

  anularOrden(id: string, motivo: string, usuarioNombre: string): Compra {
    if (!motivo?.trim()) {
      throw new Error('Debe ingresar un motivo obligatorio para anular la compra.');
    }
    const data = this.db.read();
    const compra = data.compras.find((c) => c.id === id);
    if (!compra) throw new Error('Orden de compra no encontrada.');
    if (compra.estado === 'ANULADA') throw new Error('La orden ya fue anulada.');

    if (compra.estado === 'RECIBIDA') {
      for (const item of compra.items) {
        const prod = data.productos.find((p) => p.id === item.productoId);
        const stockActual = prod?.stockPorSucursal[compra.sucursalId] ?? 0;
        if (stockActual < item.cantidad) {
          throw new Error(
            `Stock insuficiente en ${item.nombre} (${stockActual}) para revertir ${item.cantidad} sin dejar saldo negativo.`
          );
        }
      }
    }

    let updated!: Compra;
    this.db.update((d) => {
      const cmp = d.compras.find((c) => c.id === id)!;
      const estabaRecibida = cmp.estado === 'RECIBIDA';
      cmp.estado = 'ANULADA';
      cmp.motivoAnulacion = motivo.trim();
      if (estabaRecibida) {
        const now = new Date().toISOString();
        for (const item of cmp.items) {
          const prod = d.productos.find((p) => p.id === item.productoId);
          if (prod) {
            const saldoAnterior = prod.stockPorSucursal[cmp.sucursalId] ?? 0;
            const saldoNuevo = round2(saldoAnterior - item.cantidad);
            prod.stockPorSucursal[cmp.sucursalId] = saldoNuevo;
            d.kardex.unshift({
              id: `kdx-${crypto.randomBytes(4).toString('hex')}`,
              fecha: now,
              sucursalId: cmp.sucursalId,
              productoId: prod.id,
              productoNombre: prod.nombre,
              tipo: 'ANULACION_COMPRA',
              cantidad: item.cantidad,
              saldoAnterior,
              saldoNuevo,
              referencia: `${cmp.numeroOrden} (${motivo.trim()})`,
              usuario: usuarioNombre,
            });
          }
        }
      }
      updated = { ...cmp };
    });
    return updated;
  }
}
