# Informe Técnico de Patrones de Diseño Aplicados — SIMP (Sprints 0–3)

Este documento detalla los patrones de diseño implementados en el código fuente del Sistema de Inventario de Materia Prima (**SIMP**) para los casos de uso de nivel 0 activos hasta el **Sprint 3** (17/12/2026).

> Los casos de uso de sprints posteriores (`RF004` Consolidación, `RF006` Alertas de stock bajo, `RF007` Consulta de existencias, `RF008` Reportes PDF/Excel, `RF011` Novedades de inventario y `RF012` Novedades automáticas de conteo) no forman parte de esta entrega y fueron excluidos del código conforme al alcance solicitado.

---

## Resumen de Patrones Implementados

| Caso de Uso Nivel 0 | Requisitos Cubiertos | Patrón Aplicado | Archivo en el Proyecto |
| :--- | :--- | :--- | :--- |
| Gestionar productos | RF001.1, RF001.2, RF001.3, RF001.4 | **Decorator** | `server/patterns/productoDecorator.ts` |
| Gestionar unidades de medida | RF002.1, RF002.2, RF002.3, RF002.4 | **Facade** | `server/patterns/unidadFacade.ts` |
| Gestionar categorías de inventario | RF003.1, RF003.2, RF003.3, RF003.4 | **Composite** | `server/patterns/categoriaComposite.ts` |
| Gestionar compras | RF005.1, RF005.2, RF005.3, RF005.4 | **Facade** | `server/patterns/compraFacade.ts` |
| Administrar sistema | RF009.1, RF009.2, RF009.3, RF009.4 | **Facade** | `server/patterns/adminSistemaFacade.ts` |
| Registrar estado físico del inventario | RF010.1, RF010.2, RF010.3 | **Composite** | `server/patterns/conteoComposite.ts` |

---

## 1. Gestionar Productos (`RF001`) — Patrón **Decorator**

### Ubicación y lógica
- **Archivo**: `server/patterns/productoDecorator.ts` y su instanciación en `server/index.ts`.
- **Lógica**: Se define la interfaz común `IProductoService`. `ProductoServiceBase` ejecuta las operaciones reales de creación, consulta y actualización sobre la base de datos. `ProductoAuditoriaDecorator` implementa la misma interfaz, envuelve a `ProductoServiceBase` y, tras delegar cada operación exitosa, calcula las diferencias (por ejemplo `stockMin: 200 -> 210`) y guarda automáticamente un registro en `auditoriaProductos` indicando **quién** realizó el cambio y **qué datos** cambiaron.

### Código aplicado (`server/patterns/productoDecorator.ts`)
```ts
export class ProductoAuditoriaDecorator implements IProductoService {
  constructor(
    private readonly wrapped: IProductoService,
    private readonly db: IDatabaseAdapter
  ) {}

  actualizar(id: string, input: ActualizarProductoInput, usuarioNombre: string): Producto {
    const previo = this.db.read().productos.find((p) => p.id === id);
    const snapshotPrevio = previo ? { ...previo } : null;

    const updated = this.wrapped.actualizar(id, input, usuarioNombre);
    // Compara snapshotPrevio vs updated y registra la auditoría en db.auditoriaProductos
    ...
    return updated;
  }
}
```

En `server/index.ts`:
```ts
const productoService: IProductoService = new ProductoAuditoriaDecorator(
  new ProductoServiceBase(database),
  database
);
```

---

## 2. Gestionar Unidades de Medida (`RF002`) — Patrón **Facade**

### Ubicación y lógica
- **Archivo**: `server/patterns/unidadFacade.ts` y rutas `/api/unidades` en `server/index.ts`.
- **Lógica**: La interfaz de usuario envía una única solicitud a `UnidadMedidaFacade`. Al intentar inactivar una unidad (`RF002.4`), la fachada coordina la verificación referencial contra dos colecciones: comprueba si existen **productos activos** con ese `unidadId` y si existen **órdenes de compra vigentes** que utilicen insumos con esa unidad. Si hay dependencias, rechaza la operación devolviendo el motivo exacto.

### Código aplicado (`server/patterns/unidadFacade.ts`)
```ts
export class UnidadMedidaFacade {
  constructor(private readonly db: IDatabaseAdapter) {}

  actualizarOInactivar(id: string, input: { nombre?: string; abreviatura?: string; activa?: boolean }): UnidadMedida {
    const data = this.db.read();
    const unidad = data.unidades.find((u) => u.id === id);
    if (!unidad) throw new Error('Unidad no encontrada.');

    if (input.activa === false) {
      const productosActivos = data.productos.filter((p) => p.unidadId === id && p.activo);
      if (productosActivos.length > 0) {
        throw new Error(
          `No se puede inactivar la unidad "${unidad.nombre}": la utilizan ${productosActivos.length} materia(s) prima(s) activa(s).`
        );
      }
      ...
    }
    ...
  }
}
```

---

## 3. Gestionar Categorías de Inventario (`RF003`) — Patrón **Composite**

### Ubicación y lógica
- **Archivo**: `server/patterns/categoriaComposite.ts` y rutas `/api/categorias` en `server/index.ts`.
- **Lógica**: `ICategoriaComponente` define la operación `listarProductos(): Producto[]`.
  - `ProductoHoja` (Leaf) envuelve un `Producto` y devuelve `[this.producto]`.
  - `CategoriaGrupo` (Composite) agrupa componentes hijos y, al invocar `listarProductos()`, recorre sus hijos con `flatMap` para reunir todas las fichas de los productos pertenecientes a esa categoría. Esto permite tanto consultar la estructura completa de cada categoría (`RF003.3`) como validar si una categoría tiene insumos activos antes de inactivarla (`RF003.4`).

### Código aplicado (`server/patterns/categoriaComposite.ts`)
```ts
export interface ICategoriaComponente {
  getId(): string;
  getNombre(): string;
  listarProductos(): Producto[];
}

export class ProductoHoja implements ICategoriaComponente {
  constructor(private readonly producto: Producto) {}
  listarProductos(): Producto[] {
    return [this.producto];
  }
  ...
}

export class CategoriaGrupo implements ICategoriaComponente {
  private readonly children: ICategoriaComponente[] = [];
  agregar(componente: ICategoriaComponente): void {
    this.children.push(componente);
  }
  listarProductos(): Producto[] {
    return this.children.flatMap((child) => child.listarProductos());
  }
  ...
}
```

---

## 4. Gestionar Compras (`RF005`) — Patrón **Facade**

### Ubicación y lógica
- **Archivo**: `server/patterns/compraFacade.ts` y rutas `/api/compras` en `server/index.ts`.
- **Lógica**: `GestionComprasFacade` encapsula todo el ciclo de vida de compras en operaciones simples para el controlador:
  - `registrarOrden`: valida formato de RUC ecuatoriano (13 dígitos), verifica que cada insumo exista y esté activo, calcula subtotales/total y guarda cabecera + detalle.
  - `recibirOrden`: cambia estado a `RECIBIDA`, incrementa el stock por sucursal y genera automáticamente las entradas en el **Kardex**.
  - `anularOrden`: valida motivo obligatorio y verifica que el stock actual soporte el reverso sin quedar en negativo antes de anular y registrar la salida en Kardex.

---

## 5. Administrar Sistema (`RF009`) — Patrón **Facade**

### Ubicación y lógica
- **Archivo**: `server/patterns/adminSistemaFacade.ts` y rutas `/api/auth/*` y `/api/admin/usuarios` en `server/index.ts`.
- **Lógica**: `AdminSistemaFacade` unifica autenticación (`RF009.1`), gestión de perfiles/roles (`RF009.2`), bloqueo automático tras 3 intentos fallidos por 15 minutos (`RF009.3`) y registro inmutable en `bitacoraAccesos` (`RF009.4`). Cada intento exitoso, fallido, bloqueo, desbloqueo o cambio de rol queda registrado cronológicamente.

### Código aplicado (`server/patterns/adminSistemaFacade.ts`)
```ts
if (user.password !== password) {
  ...
  if (intentos >= MAX_INTENTOS_FALLIDOS) {
    target.bloqueadoHasta = new Date(Date.now() + MINUTOS_BLOQUEO * 60_000).toISOString();
    bloqueado = true;
  }
  if (bloqueado) {
    this.registrarBitacora('CUENTA_BLOQUEADA', user.username, ...);
    throw new Error(`Cuenta bloqueada por ${MINUTOS_BLOQUEO} minutos tras ${MAX_INTENTOS_FALLIDOS} intentos fallidos.`);
  }
}
```

---

## 6. Registrar Estado Físico del Inventario (`RF010`) — Patrón **Composite**

### Ubicación y lógica
- **Archivo**: `server/patterns/conteoComposite.ts` y rutas `/api/conteos` en `server/index.ts`.
- **Lógica**: `IConteoComponente` define `validar(): ValidacionConteoResultado`.
  - `LineaConteoHoja` (Leaf) valida que una línea de producto no tenga cantidades negativas o inválidas y normaliza su cantidad total (sumando paquetes × factor + unidades, porciones × gramos, etc.).
  - `ConteoTurnoGrupo` (Composite) agrupa todas las líneas de un turno (`APERTURA`, `CAMBIO_TURNO` o `CIERRE`), ejecuta `validar()` en cada hoja y consolida todos los errores antes de permitir guardar o sellar inmutablemente el conteo (`RF010.3`).

### Código aplicado (`server/patterns/conteoComposite.ts`)
```ts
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
      if (!res.valido) errores.push(...res.errores);
    }
    return { valido: errores.length === 0, errores };
  }
}
```
