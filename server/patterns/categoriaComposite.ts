import crypto from 'node:crypto';
import type { IDatabaseAdapter } from '../db.js';
import type { Categoria, Producto } from '../types.js';

/**
 * Patrón COMPOSITE (Gestionar categorías de inventario - RF003.1 a RF003.4):
 * Tanto la categoría (Grupo) como cada producto (Hoja) comparten la operación listarProductos().
 */
export interface ICategoriaComponente {
  getId(): string;
  getNombre(): string;
  listarProductos(): Producto[];
}

export class ProductoHoja implements ICategoriaComponente {
  constructor(private readonly producto: Producto) {}

  getId(): string {
    return this.producto.id;
  }

  getNombre(): string {
    return this.producto.nombre;
  }

  listarProductos(): Producto[] {
    return [this.producto];
  }
}

export class CategoriaGrupo implements ICategoriaComponente {
  private readonly children: ICategoriaComponente[] = [];

  constructor(private readonly categoria: Categoria) {}

  getId(): string {
    return this.categoria.id;
  }

  getNombre(): string {
    return this.categoria.nombre;
  }

  agregar(componente: ICategoriaComponente): void {
    this.children.push(componente);
  }

  listarProductos(): Producto[] {
    return this.children.flatMap((child) => child.listarProductos());
  }
}

export interface CategoriaEstructural extends Categoria {
  productosVinculados: number;
  productos: Producto[];
}

export class CategoriaService {
  constructor(private readonly db: IDatabaseAdapter) {}

  construirArbol(): CategoriaEstructural[] {
    const data = this.db.read();
    return data.categorias.map((cat) => {
      const grupo = new CategoriaGrupo(cat);
      for (const prod of data.productos) {
        if (prod.categoriaId === cat.id && prod.activo) {
          grupo.agregar(new ProductoHoja(prod));
        }
      }
      const productos = grupo.listarProductos();
      return {
        ...cat,
        productosVinculados: productos.length,
        productos,
      };
    });
  }

  crear(nombre: string, descripcion: string): Categoria {
    const nom = nombre.trim();
    if (!nom) throw new Error('El nombre de categoría es obligatorio.');
    const data = this.db.read();
    if (data.categorias.some((c) => c.nombre.toLowerCase() === nom.toLowerCase())) {
      throw new Error('Ya existe una categoría con ese nombre.');
    }
    let created!: Categoria;
    this.db.update((d) => {
      created = { id: `cat-${crypto.randomBytes(4).toString('hex')}`, nombre: nom, descripcion: descripcion.trim(), activa: true };
      d.categorias.push(created);
    });
    return created;
  }

  actualizar(id: string, input: { nombre?: string; descripcion?: string; activa?: boolean }): Categoria {
    const data = this.db.read();
    const cat = data.categorias.find((c) => c.id === id);
    if (!cat) throw new Error('Categoría no encontrada.');

    if (input.activa === false) {
      const grupo = new CategoriaGrupo(cat);
      data.productos
        .filter((p) => p.categoriaId === id && p.activo)
        .forEach((p) => grupo.agregar(new ProductoHoja(p)));

      const vinculados = grupo.listarProductos();
      if (vinculados.length > 0) {
        throw new Error(`No se puede inactivar la categoría mientras tenga ${vinculados.length} insumo(s) activo(s).`);
      }
    }

    let updated!: Categoria;
    this.db.update((d) => {
      const c = d.categorias.find((x) => x.id === id)!;
      if (input.nombre?.trim()) c.nombre = input.nombre.trim();
      if (input.descripcion !== undefined) c.descripcion = input.descripcion.trim();
      if (input.activa !== undefined) c.activa = Boolean(input.activa);
      updated = { ...c };
    });
    return updated;
  }
}
