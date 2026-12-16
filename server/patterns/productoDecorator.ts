import crypto from 'node:crypto';
import type { IDatabaseAdapter } from '../db.js';
import type { ModoConteo, Producto } from '../types.js';

export interface CrearProductoInput {
  sku: string;
  nombre: string;
  categoriaId: string;
  unidadId: string;
  stockMinimo: number;
  modoConteo?: ModoConteo;
  unidadesPorPaquete?: number;
  enHojaConteo?: boolean;
  stockInicial?: number;
}

export interface ActualizarProductoInput {
  nombre?: string;
  categoriaId?: string;
  unidadId?: string;
  stockMinimo?: number;
  modoConteo?: ModoConteo;
  unidadesPorPaquete?: number;
  enHojaConteo?: boolean;
  activo?: boolean;
}

/**
 * Interfaz común para el servicio de Productos y su Decorador de Auditoría.
 */
export interface IProductoService {
  listar(filtro?: string): Producto[];
  crear(input: CrearProductoInput, usuarioNombre: string): Producto;
  actualizar(id: string, input: ActualizarProductoInput, usuarioNombre: string): Producto;
}

/**
 * Implementación base del servicio de productos (RF001.1 - RF001.4).
 */
export class ProductoServiceBase implements IProductoService {
  constructor(private readonly db: IDatabaseAdapter) {}

  listar(filtro = ''): Producto[] {
    const q = filtro.trim().toLowerCase();
    const list = this.db.read().productos;
    if (!q) return list;
    return list.filter((p) => p.sku.toLowerCase().includes(q) || p.nombre.toLowerCase().includes(q));
  }

  crear(input: CrearProductoInput): Producto {
    const sku = input.sku.trim().toUpperCase();
    const nombre = input.nombre.trim();
    if (!sku || !nombre || !input.categoriaId || !input.unidadId) {
      throw new Error('SKU, nombre, categoría y unidad son obligatorios.');
    }
    if (input.stockMinimo < 0) {
      throw new Error('El stock mínimo debe ser mayor o igual a 0.');
    }
    const current = this.db.read();
    if (current.productos.some((p) => p.sku.toUpperCase() === sku || p.nombre.toLowerCase() === nombre.toLowerCase())) {
      throw new Error('Ya existe una materia prima con ese SKU o nombre.');
    }

    let created!: Producto;
    this.db.update((d) => {
      const maxOrder = d.productos.reduce((m, p) => Math.max(m, p.ordenConteo), 0);
      created = {
        id: `prod-${crypto.randomBytes(4).toString('hex')}`,
        sku,
        nombre,
        categoriaId: input.categoriaId,
        unidadId: input.unidadId,
        stockMinimo: Number(input.stockMinimo || 0),
        activo: true,
        modoConteo: input.modoConteo || 'UNIDAD',
        unidadesPorPaquete: Number(input.unidadesPorPaquete || 1),
        enHojaConteo: input.enHojaConteo ?? true,
        ordenConteo: maxOrder + 1,
        stockPorSucursal: {
          'suc-carcelen': Number(input.stockInicial || 0),
          'suc-eloy': Number(input.stockInicial || 0),
          'suc-valle': Number(input.stockInicial || 0),
        },
      };
      d.productos.push(created);
    });
    return created;
  }

  actualizar(id: string, input: ActualizarProductoInput): Producto {
    if (input.stockMinimo !== undefined && Number(input.stockMinimo) < 0) {
      throw new Error('El stock mínimo debe ser >= 0.');
    }
    let updated!: Producto;
    this.db.update((d) => {
      const p = d.productos.find((x) => x.id === id);
      if (!p) throw new Error('Producto no encontrado.');
      if (input.nombre !== undefined) p.nombre = input.nombre.trim();
      if (input.categoriaId !== undefined) p.categoriaId = input.categoriaId;
      if (input.unidadId !== undefined) p.unidadId = input.unidadId;
      if (input.stockMinimo !== undefined) p.stockMinimo = Number(input.stockMinimo);
      if (input.modoConteo !== undefined) p.modoConteo = input.modoConteo;
      if (input.unidadesPorPaquete !== undefined) p.unidadesPorPaquete = Number(input.unidadesPorPaquete);
      if (input.enHojaConteo !== undefined) p.enHojaConteo = input.enHojaConteo;
      if (input.activo !== undefined) p.activo = Boolean(input.activo);
      updated = { ...p };
    });
    return updated;
  }
}

/**
 * Patrón DECORATOR (Gestionar productos - RF001):
 * Envuelve a ProductoServiceBase con la misma interfaz IProductoService.
 * Delega la operación al servicio base y, si tiene éxito, registra quién lo hizo y qué datos cambiaron.
 */
export class ProductoAuditoriaDecorator implements IProductoService {
  constructor(
    private readonly wrapped: IProductoService,
    private readonly db: IDatabaseAdapter
  ) {}

  listar(filtro?: string): Producto[] {
    return this.wrapped.listar(filtro);
  }

  crear(input: CrearProductoInput, usuarioNombre: string): Producto {
    const created = this.wrapped.crear(input, usuarioNombre);
    this.db.update((d) => {
      d.auditoriaProductos.unshift({
        id: `audp-${crypto.randomBytes(4).toString('hex')}`,
        fecha: new Date().toISOString(),
        usuario: usuarioNombre,
        accion: 'CREAR',
        productoId: created.id,
        productoNombre: created.nombre,
        cambios: `SKU=${created.sku}, StockMin=${created.stockMinimo}, Modo=${created.modoConteo}`,
      });
    });
    return created;
  }

  actualizar(id: string, input: ActualizarProductoInput, usuarioNombre: string): Producto {
    const previo = this.db.read().productos.find((p) => p.id === id);
    const snapshotPrevio = previo ? { ...previo } : null;

    const updated = this.wrapped.actualizar(id, input, usuarioNombre);

    const diffs: string[] = [];
    if (snapshotPrevio) {
      if (snapshotPrevio.nombre !== updated.nombre) diffs.push(`nombre: "${snapshotPrevio.nombre}" -> "${updated.nombre}"`);
      if (snapshotPrevio.stockMinimo !== updated.stockMinimo) diffs.push(`stockMin: ${snapshotPrevio.stockMinimo} -> ${updated.stockMinimo}`);
      if (snapshotPrevio.activo !== updated.activo) diffs.push(`activo: ${snapshotPrevio.activo} -> ${updated.activo}`);
      if (snapshotPrevio.categoriaId !== updated.categoriaId) diffs.push(`categoria: ${snapshotPrevio.categoriaId} -> ${updated.categoriaId}`);
      if (snapshotPrevio.unidadId !== updated.unidadId) diffs.push(`unidad: ${snapshotPrevio.unidadId} -> ${updated.unidadId}`);
      if (snapshotPrevio.unidadesPorPaquete !== updated.unidadesPorPaquete) {
        diffs.push(`unid/paq: ${snapshotPrevio.unidadesPorPaquete} -> ${updated.unidadesPorPaquete}`);
      }
    }

    const accion =
      input.activo === false ? 'INACTIVAR' : input.activo === true && snapshotPrevio?.activo === false ? 'REACTIVAR' : 'MODIFICAR';

    this.db.update((d) => {
      d.auditoriaProductos.unshift({
        id: `audp-${crypto.randomBytes(4).toString('hex')}`,
        fecha: new Date().toISOString(),
        usuario: usuarioNombre,
        accion,
        productoId: updated.id,
        productoNombre: updated.nombre,
        cambios: diffs.length > 0 ? diffs.join('; ') : 'Actualización de atributos',
      });
    });

    return updated;
  }
}
