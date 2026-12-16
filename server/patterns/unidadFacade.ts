import crypto from 'node:crypto';
import type { IDatabaseAdapter } from '../db.js';
import type { UnidadMedida } from '../types.js';

export interface UnidadConVinculos extends UnidadMedida {
  productosVinculados: number;
}

/**
 * Patrón FACADE (Gestionar unidades de medida - RF002.1 a RF002.4):
 * Coordina la validación referencial contra el catálogo de productos y compras
 * antes de permitir inactivar o eliminar una unidad de medida.
 */
export class UnidadMedidaFacade {
  constructor(private readonly db: IDatabaseAdapter) {}

  listarConVinculos(): UnidadConVinculos[] {
    const data = this.db.read();
    return data.unidades.map((u) => ({
      ...u,
      productosVinculados: data.productos.filter((p) => p.unidadId === u.id && p.activo).length,
    }));
  }

  crear(nombre: string, abreviatura: string): UnidadMedida {
    const nom = nombre.trim();
    const abr = abreviatura.trim();
    if (!nom || !abr) {
      throw new Error('Nombre y abreviatura son obligatorios.');
    }
    const data = this.db.read();
    if (
      data.unidades.some(
        (u) => u.nombre.toLowerCase() === nom.toLowerCase() || u.abreviatura.toLowerCase() === abr.toLowerCase()
      )
    ) {
      throw new Error('Ya existe una unidad con ese nombre o abreviatura.');
    }
    let created!: UnidadMedida;
    this.db.update((d) => {
      created = { id: `uni-${crypto.randomBytes(4).toString('hex')}`, nombre: nom, abreviatura: abr, activa: true };
      d.unidades.push(created);
    });
    return created;
  }

  actualizarOInactivar(id: string, input: { nombre?: string; abreviatura?: string; activa?: boolean }): UnidadMedida {
    const data = this.db.read();
    const unidad = data.unidades.find((u) => u.id === id);
    if (!unidad) {
      throw new Error('Unidad no encontrada.');
    }

    // Validación referencial coordinada por la Fachada (RF002.4)
    if (input.activa === false) {
      const productosActivos = data.productos.filter((p) => p.unidadId === id && p.activo);
      if (productosActivos.length > 0) {
        throw new Error(
          `No se puede inactivar la unidad "${unidad.nombre}": la utilizan ${productosActivos.length} materia(s) prima(s) activa(s).`
        );
      }
      const usadoEnCompras = data.compras.some(
        (c) => c.estado !== 'ANULADA' && c.items.some((it) => data.productos.find((p) => p.id === it.productoId)?.unidadId === id)
      );
      if (usadoEnCompras) {
        throw new Error(`No se puede eliminar/inactivar "${unidad.nombre}": existen órdenes de compra asociadas.`);
      }
    }

    let updated!: UnidadMedida;
    this.db.update((d) => {
      const u = d.unidades.find((x) => x.id === id)!;
      if (input.nombre?.trim()) u.nombre = input.nombre.trim();
      if (input.abreviatura?.trim()) u.abreviatura = input.abreviatura.trim();
      if (input.activa !== undefined) u.activa = Boolean(input.activa);
      updated = { ...u };
    });
    return updated;
  }
}
