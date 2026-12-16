import type { ConteoItem, Producto } from '../types.js';

export interface ValidacionConteoResultado {
  valido: boolean;
  errores: string[];
}

/**
 * Patrón COMPOSITE (Registrar estado físico del inventario - RF010.1 a RF010.3):
 * Tanto cada línea individual (Hoja) como el conteo completo de turno (Grupo)
 * implementan validar() antes de guardar o sellar inmutablemente el conteo.
 */
export interface IConteoComponente {
  validar(): ValidacionConteoResultado;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export class LineaConteoHoja implements IConteoComponente {
  constructor(
    private readonly rawItem: Partial<ConteoItem>,
    private readonly producto?: Producto
  ) {}

  validar(): ValidacionConteoResultado {
    const errores: string[] = [];
    const nombre = this.producto?.nombre || this.rawItem.nombre || this.rawItem.productoId || 'Desconocido';

    const nums = [
      Number(this.rawItem.paquetes || 0),
      Number(this.rawItem.unidades || 0),
      Number(this.rawItem.peq || 0),
      Number(this.rawItem.gr || 0),
      Number(this.rawItem.ingresar || 0),
      Number(this.rawItem.egresar || 0),
    ];

    if (nums.some((n) => Number.isNaN(n) || n < 0)) {
      errores.push(`"${nombre}" contiene cantidades negativas o inválidas.`);
    }

    return { valido: errores.length === 0, errores };
  }

  calcularItemNormalizado(): ConteoItem {
    const factor = this.producto?.unidadesPorPaquete || 1;
    const paquetes = Number(this.rawItem.paquetes || 0);
    const unidades = Number(this.rawItem.unidades || 0);
    const peq = Number(this.rawItem.peq || 0);
    const gr = Number(this.rawItem.gr || 0);
    const modo = this.producto?.modoConteo || this.rawItem.modoConteo || 'UNIDAD';

    let cantidadTotal = 0;
    switch (modo) {
      case 'PAQUETE_UNIDAD':
      case 'PAQUETE_BOTELLA':
        cantidadTotal = round2(paquetes * factor + unidades);
        break;
      case 'PORCION_GRAMO':
        cantidadTotal = round2(unidades * factor);
        break;
      case 'CANASTA_PEQ_GR':
        cantidadTotal = round2(peq + gr);
        break;
      default:
        cantidadTotal = round2(unidades);
    }

    return {
      productoId: this.rawItem.productoId!,
      nombre: this.producto?.nombre || this.rawItem.nombre || '',
      modoConteo: modo,
      paquetes,
      unidades,
      peq,
      gr,
      cantidadTotal,
      ingresar: Number(this.rawItem.ingresar || 0),
      egresar: Number(this.rawItem.egresar || 0),
    };
  }
}

export class ConteoTurnoGrupo implements IConteoComponente {
  private readonly lineas: LineaConteoHoja[] = [];

  agregarLinea(linea: LineaConteoHoja): void {
    this.lineas.push(linea);
  }

  validar(): ValidacionConteoResultado {
    if (this.lineas.length === 0) {
      return { valido: false, errores: ['El conteo del turno debe contener al menos una línea de producto.'] };
    }
    const errores: string[] = [];
    for (const linea of this.lineas) {
      const res = linea.validar();
      if (!res.valido) {
        errores.push(...res.errores);
      }
    }
    return { valido: errores.length === 0, errores };
  }

  obtenerItemsNormalizados(): ConteoItem[] {
    return this.lineas.map((l) => l.calcularItemNormalizado());
  }
}
