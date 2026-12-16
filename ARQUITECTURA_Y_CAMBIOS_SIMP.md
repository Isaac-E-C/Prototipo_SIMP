# SIMP — Sistema de Inventario de Materia Prima (Bacam Urban Food)

Documento maestro de arquitectura, alcance (Sprints 0–4 + Conteo Manual + Conciliación Excel POS), decisiones técnicas y bitácora de cambios.

---

## 1. Contexto y Alcance del Prototipo

- **Empresa**: Bacam Urban Food (3 sucursales: **Carcelén**, **Eloy Alfaro**, **Valle de los Chillos**).
- **Stack Tecnológico**:
  - **Frontend**: TypeScript + HTML5 + CSS3 (Vite, diseño limpio inspirado en los mockups de Figma).
  - **Backend**: Node.js + Express + TypeScript (`tsx` / `tsc`).
  - **Persistencia**: Repositorio desacoplado con almacenamiento local JSON transaccional (`data/simp-db.json`) listo para migrar a base de datos en la nube (PostgreSQL / Supabase / Firestore) implementando la interfaz `IDatabaseAdapter`.
  - **Procesamiento Excel**: `xlsx` (SheetJS) para lectura de `.xls` / `.xlsx` del sistema de facturación POS y exportación de reportes con columnas calculadas.
- **Control de Roles (RBAC)**:
  - **Cajero (`CAJERO`)**: Acceso **exclusivo** al módulo de **Conteo Manual** (por sucursal y turno) y registro de novedades/transacciones de turno. No tiene acceso a carga de Excel POS ni módulos administrativos.
  - **Alcance Implementado**: Sprints 0 al 3 (hasta el 17/12/2026: `RF001`, `RF002`, `RF003`, `RF005`, `RF009`, `RF010`) + Conciliación Excel POS. Se excluyeron explícitamente requisitos de sprints posteriores (`RF004`, `RF006`, `RF007`, `RF008`, `RF011`, `RF012`, `RF013`).

---

## 2. Alcance Implementado (Sprints 0 al 4 + Conteo y Excel)

### Módulo Cajero — Conteo Manual (`ConteoManual.jpeg`)
Interfaz digital fiel a la hoja física utilizada por los cajeros, mejorada en usabilidad y validación:
- **Cabecera**: Fecha, Sucursal, Turno (`Mañana` / `Noche`), Encargados (`Cajero` / `Cocina`).
- **Tabla de Materias Primas** con entrada exacta según presentación de cada insumo:
  - **Unidades directas**: `Carne res`, `Nachos con queso`, `Chicken fingers porcion`, `Presas de pollo`, `Alitas`, `Huevos`, `Paquete tocino`, `Unidades tocino`, `cola 1.6 pepsi`.
  - **Paquetes + Unidades sueltas (`P + U`)**: `Pan de hamburguesa`, `Pan de hotdog`, `Queso americano`, `Salchicha pollo`, `Salchicha de res`, `SALCHICHAS DE HOTDOGS` (con factor de conversión configurable por paquete).
  - **Porciones / Paquetes de Papas**: `papas combo`, `papas pollo`, `papas grande`, `papas paquete` (convertibles a gramos para comparar con `Papas fritas congeladas` del POS).
  - **Paquetes + Botellas (`P + B + U`)**: `bebidas botella`.
  - **Canastas**: Subcampos `PEQ` y `GR`.
  - **Líquidos / Gramos**: `CANT AJI` (Litros), `CANT MAYONESA` (Litros), `CANT CEBOLLA` (Gramos), `CANT COOL` (Gramos).
  - Columnas adicionales por fila: `INGRESAR` y `EGRESAR`.
- **Bloque Inferior de Turno**:
  - `RESPONSABLE TRANS MAÑANA` y `RESPONSABLE TRANS NOCHE`: `PEDIDOS YA`, `UBER`, `RAPPI`, `TRANSFERENCIAS LOCAL`, `CONSUMOS`, `TOTAL` (calculado automáticamente), `DIFERENCIA CON CUADRE`.
  - `NOVEDADES` (texto libre / incidencias del turno).
  - `TAXI` y `ALMUERZO`.

### Módulo Administrador — Excel POS y Conciliación Automática
- **Entrada**: Archivo `.xls` / `.xlsx` exportado del sistema de facturación (estructura `INVENTARIO 13 DICIEMBRE 2026Original.xls`: `Sucursal | Servicio | Descripción | Categoria | Valor | Unidad | Cantidad Base | Unidad Base`).
- **Mapeo Editable POS ↔ Conteo Manual**: Tabla configurable que vincula los ítems del conteo manual (incluyendo suma de variantes como `papas combo + pollo + grande + paquete` → `Papas fritas congeladas` en gramos) con los nombres del Excel POS (`Servicio`).
- **Cálculo Automático (2 columnas adicionales)**:
  - Columna I (**Conteo Físico / Real**): Valor consolidado desde el conteo manual del cajero (en la unidad base del POS).
  - Columna J (**Diferencia**): `Conteo Físico - Cantidad Base` (idéntico a `INVENTARIO 13 DICIEMBRE 2026.xls`).
- **Semáforo y Exportación**: Indicador visual (Verde = cuadrado, Amarillo = sobrante, Rojo = faltante) y descarga del Excel `.xlsx` con las 2 columnas calculadas integradas.

### Sprints del Backlog (`G3_Backlog_SIMP_V1_7.xlsx`)
- **Sprint 0 — Catálogo Maestro de Materias Primas (`RF001.1` – `RF001.4`)**: CRUD completo, código SKU único, categoría, unidad de medida, stock mínimo `>= 0`, baja lógica (`activo = false`) sin perder historial.
- **Sprint 1 — Unidades de Medida (`RF002.1` – `RF002.4`)**: Registro, edición de nombre y abreviatura únicos, listado con conteo de insumos vinculados, restricción de eliminación si hay insumos activos.
- **Sprint 2 — Categorías de Inventario (`RF003.1` – `RF003.4`)**: Registro, edición, tarjetas con conteo dinámico de insumos asociados, inactivación controlada.
- **Gestión de Compras y Kardex (`RF005.1` – `RF005.4` · Facade)**: Registro de órdenes de compra (RUC 13 dígitos, razón social, sucursal, detalle, costos), recepción con incremento automático de stock y registro en Kardex, consulta histórica y anulación justificada con reverso de stock.
- **Administrar Sistema (`RF009.1` – `RF009.4` · Facade)**: Autenticación segura, gestión de perfiles/roles, bloqueo por 3 intentos fallidos (15 min) y bitácora inmutable de accesos.
- **Registrar Estado Físico del Inventario (`RF010.1` – `RF010.3` · Composite)**: Conteo de apertura, cambio/entrega de turno y cierre con sellado inmutable.

---

## 3. Pendientes para Sprints Posteriores (Fuera del alcance actual)
- **Sprint 5**: Alertas automáticas de stock bajo en segundo plano (`RF006`) y consulta de existencias en tiempo real para cajeros (`RF007`).
- **Sprint 6+**: Reportes PDF formales (`RF008`), administración avanzada de perfiles/auditorías (`RF009`), comparación desatendida entre turnos (`RF012`), explosión de recetas por ventas (`RF013`).
- **Migración a Base de Datos en la Nube**: Reemplazar `LocalJsonDatabase` por adaptador PostgreSQL/Supabase o Firebase Firestore usando las variables de entorno definidas en `.env.example`.

---

## 4. Bitácora de Cambios
- `[2026-12-15]` Análisis de SRS, Backlog (`Sprints 0–4`), `ConteoManual.jpeg` y archivos `.xls` de inventario POS. Creación de arquitectura inicial.
- `[2026-12-15]` Implementación de backend TypeScript (`server/index.ts`, `server/db.ts`, `server/seed.ts`, `server/types.ts`) con RBAC (`ADMIN` / `CAJERO`), Sprints 0–4, Conteo Manual y procesamiento/exportación de Excel POS.
- `[2026-12-15]` Implementación de frontend TypeScript + HTML + CSS (`src/main.ts`, `src/views/conteoManualView.ts`, `src/views/adminViews.ts`, `src/styles.css`).
- `[2026-12-15]` Verificación de compilación (`npm.cmd run build`), aislamiento de rol `CAJERO` (`403` en rutas de Excel POS) y cálculo automático de las 2 columnas adicionales sobre `INVENTARIO 13 DICIEMBRE 2026Original.xls` (69 filas procesadas, diferencias exactas frente a `INVENTARIO 13 DICIEMBRE 2026.xls`).
- `[2026-12-16]` Refactorización con Patrones de Diseño (`Decorator` en `RF001`, `Facade` en `RF002`/`RF005`/`RF009`, `Composite` en `RF003`/`RF010`), eliminación de `RF004` fuera de alcance, verificación automatizada y creación de `INFORME_PATRONES_DISENO_SIMP.md` y `DOCUMENTO_SISTEMA_CLIENTE_SIMP.md`.

---

## 5. Cómo Ejecutar Localmente

1. Instalar dependencias:
   ```powershell
   npm.cmd install
   ```
2. Iniciar frontend (Vite en `http://localhost:5173`) y backend (Express en `http://localhost:3001`):
   ```powershell
   npm.cmd run dev
   ```
3. Credenciales de prueba:
   - **Administrador**: usuario `admin`, contraseña `123` (acceso total + Excel POS + Sprints 0–4).
   - **Cajero Carcelén**: usuario `cajero.carcelen`, contraseña `123` (acceso exclusivo a Conteo Manual).
