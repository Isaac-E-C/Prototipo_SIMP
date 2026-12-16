import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { database } from './db.js';
import type {
  BloqueTransacciones,
  Compra,
  ConciliacionExcel,
  Consolidacion,
  ConsolidacionDetalle,
  ConteoManual,
  FilaExcelPos,
  Role,
  Usuario,
} from './types.js';

const app = express();
const PORT = Number(process.env.PORT || 3001);
const upload = multer({ storage: multer.memoryStorage() });

app.use(cors());
app.use(express.json({ limit: '5mb' }));

interface AuthRequest extends Request {
  user?: Usuario;
}

// Sesiones en memoria para el prototipo local
const sessions = new Map<string, string>();

function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const token = req.headers.authorization?.replace('Bearer ', '').trim();
  if (!token || !sessions.has(token)) {
    res.status(401).json({ error: 'Sesión no válida o expirada.' });
    return;
  }
  const userId = sessions.get(token)!;
  const db = database.read();
  const user = db.usuarios.find((u) => u.id === userId);
  if (!user) {
    res.status(401).json({ error: 'Usuario no encontrado.' });
    return;
  }
  req.user = user;
  next();
}

function requireRole(role: Role) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user || req.user.role !== role) {
      res.status(403).json({ error: `Acceso restringido. Se requiere rol ${role}.` });
      return;
    }
    next();
  };
}

function uid(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function calcBloqueTotal(b: Omit<BloqueTransacciones, 'total'>): BloqueTransacciones {
  const total = round2(
    Number(b.pedidosYa || 0) +
      Number(b.uber || 0) +
      Number(b.rappi || 0) +
      Number(b.transferenciasLocal || 0) +
      Number(b.consumos || 0)
  );
  return { ...b, total };
}

// ==========================================
// AUTENTICACIÓN Y CATÁLOGOS BASE
// ==========================================
app.post('/api/auth/login', (req: Request, res: Response) => {
  const { username, password } = req.body as { username?: string; password?: string };
  const db = database.read();
  const user = db.usuarios.find(
    (u) => u.username.toLowerCase() === String(username || '').trim().toLowerCase() && u.password === password
  );
  if (!user) {
    res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    return;
  }
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, user.id);
  const { password: _, ...safeUser } = user;
  res.json({ token, user: safeUser, sucursales: db.sucursales });
});

app.post('/api/auth/logout', requireAuth, (req: AuthRequest, res: Response) => {
  const token = req.headers.authorization?.replace('Bearer ', '').trim();
  if (token) sessions.delete(token);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthRequest, res: Response) => {
  const db = database.read();
  const { password: _, ...safeUser } = req.user!;
  res.json({ user: safeUser, sucursales: db.sucursales });
});

// ==========================================
// CONTEO MANUAL (Cajero & Admin)
// ==========================================
app.get('/api/conteos/plantilla', requireAuth, (req: AuthRequest, res: Response) => {
  const db = database.read();
  const productosHoja = db.productos
    .filter((p) => p.activo && p.enHojaConteo)
    .sort((a, b) => a.ordenConteo - b.ordenConteo);
  res.json({ productos: productosHoja, sucursales: db.sucursales });
});

app.get('/api/conteos', requireAuth, (req: AuthRequest, res: Response) => {
  const db = database.read();
  const user = req.user!;
  const sucursalFilter = req.query.sucursalId as string | undefined;
  let conteos = db.conteos;
  if (user.role === 'CAJERO' && user.sucursalId) {
    conteos = conteos.filter((c) => c.sucursalId === user.sucursalId);
  } else if (sucursalFilter) {
    conteos = conteos.filter((c) => c.sucursalId === sucursalFilter);
  }
  res.json({ conteos: [...conteos].sort((a, b) => b.creadoEn.localeCompare(a.creadoEn)) });
});

app.post('/api/conteos', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const body = req.body as Partial<ConteoManual>;
  const sucursalId = user.role === 'CAJERO' && user.sucursalId ? user.sucursalId : body.sucursalId;

  if (!sucursalId || !body.fecha || !body.turno || !Array.isArray(body.items)) {
    res.status(400).json({ error: 'Fecha, sucursal, turno e ítems son obligatorios.' });
    return;
  }

  let saved: ConteoManual | null = null;
  database.update((db) => {
    const now = new Date().toISOString();
    const itemsCalculados = body.items!.map((item) => {
      const prod = db.productos.find((p) => p.id === item.productoId);
      const factor = prod?.unidadesPorPaquete || 1;
      const paquetes = Number(item.paquetes || 0);
      const unidades = Number(item.unidades || 0);
      const peq = Number(item.peq || 0);
      const gr = Number(item.gr || 0);
      let cantidadTotal = 0;

      switch (prod?.modoConteo || item.modoConteo) {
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

      const ingresar = Number(item.ingresar || 0);
      const egresar = Number(item.egresar || 0);

      // Registrar movimientos de ingreso/egreso en Kardex si aplican
      if (prod) {
        const saldoAnterior = prod.stockPorSucursal[sucursalId] ?? 0;
        let saldoNuevo = saldoAnterior;
        if (ingresar > 0) {
          saldoNuevo = round2(saldoNuevo + ingresar);
          db.kardex.unshift({
            id: uid('kdx'),
            fecha: now,
            sucursalId,
            productoId: prod.id,
            productoNombre: prod.nombre,
            tipo: 'CONTEO_INGRESO',
            cantidad: ingresar,
            saldoAnterior,
            saldoNuevo,
            referencia: `Conteo ${body.fecha} (${body.turno})`,
            usuario: user.nombre,
          });
        }
        if (egresar > 0) {
          const prev = saldoNuevo;
          saldoNuevo = round2(Math.max(0, saldoNuevo - egresar));
          db.kardex.unshift({
            id: uid('kdx'),
            fecha: now,
            sucursalId,
            productoId: prod.id,
            productoNombre: prod.nombre,
            tipo: 'CONTEO_EGRESO',
            cantidad: egresar,
            saldoAnterior: prev,
            saldoNuevo,
            referencia: `Conteo ${body.fecha} (${body.turno})`,
            usuario: user.nombre,
          });
        }
        prod.stockPorSucursal[sucursalId] = saldoNuevo;
      }

      return {
        productoId: item.productoId,
        nombre: prod?.nombre || item.nombre,
        modoConteo: prod?.modoConteo || item.modoConteo,
        paquetes,
        unidades,
        peq,
        gr,
        cantidadTotal,
        ingresar,
        egresar,
      };
    });

    const emptyBloque: Omit<BloqueTransacciones, 'total'> = {
      responsable: '',
      pedidosYa: 0,
      uber: 0,
      rappi: 0,
      transferenciasLocal: 0,
      consumos: 0,
      diferenciaCuadre: 0,
    };

    saved = {
      id: uid('cnt'),
      fecha: body.fecha!,
      sucursalId,
      turno: body.turno!,
      encargadoCajero: body.encargadoCajero || user.nombre,
      encargadoCocina: body.encargadoCocina || '',
      usuarioId: user.id,
      creadoEn: now,
      actualizadoEn: now,
      items: itemsCalculados,
      transaccionesManana: calcBloqueTotal(body.transaccionesManana || emptyBloque),
      transaccionesNoche: calcBloqueTotal(body.transaccionesNoche || emptyBloque),
      novedades: body.novedades || '',
      taxi: Number(body.taxi || 0),
      almuerzo: Number(body.almuerzo || 0),
    };
    db.conteos.unshift(saved);
  });

  res.status(201).json({ conteo: saved });
});

// ==========================================
// SPRINT 0: CATÁLOGO DE MATERIAS PRIMAS (ADMIN)
// ==========================================
app.get('/api/productos', requireAuth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
  const db = database.read();
  res.json({ productos: db.productos, categorias: db.categorias, unidades: db.unidades });
});

app.post('/api/productos', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const body = req.body;
  const db = database.read();
  const sku = String(body.sku || '').trim().toUpperCase();
  const nombre = String(body.nombre || '').trim();
  if (!sku || !nombre || !body.categoriaId || !body.unidadId) {
    res.status(400).json({ error: 'SKU, nombre, categoría y unidad son obligatorios.' });
    return;
  }
  if (Number(body.stockMinimo) < 0) {
    res.status(400).json({ error: 'El stock mínimo debe ser mayor o igual a 0.' });
    return;
  }
  if (db.productos.some((p) => p.sku.toUpperCase() === sku || p.nombre.toLowerCase() === nombre.toLowerCase())) {
    res.status(409).json({ error: 'Ya existe una materia prima con ese SKU o nombre.' });
    return;
  }

  let created = null;
  database.update((d) => {
    const maxOrder = d.productos.reduce((m, p) => Math.max(m, p.ordenConteo), 0);
    created = {
      id: uid('prod'),
      sku,
      nombre,
      categoriaId: body.categoriaId,
      unidadId: body.unidadId,
      stockMinimo: Number(body.stockMinimo || 0),
      activo: true,
      modoConteo: body.modoConteo || 'UNIDAD',
      unidadesPorPaquete: Number(body.unidadesPorPaquete || 1),
      enHojaConteo: body.enHojaConteo ?? true,
      ordenConteo: maxOrder + 1,
      stockPorSucursal: {
        'suc-carcelen': Number(body.stockInicial || 0),
        'suc-eloy': Number(body.stockInicial || 0),
        'suc-valle': Number(body.stockInicial || 0),
      },
    };
    d.productos.push(created);
  });
  res.status(201).json({ producto: created });
});

app.put('/api/productos/:id', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const body = req.body;
  const db = database.read();
  const idx = db.productos.findIndex((p) => p.id === id);
  if (idx === -1) {
    res.status(404).json({ error: 'Producto no encontrado.' });
    return;
  }
  if (body.stockMinimo !== undefined && Number(body.stockMinimo) < 0) {
    res.status(400).json({ error: 'El stock mínimo debe ser >= 0.' });
    return;
  }
  database.update((d) => {
    const p = d.productos[idx];
    p.nombre = body.nombre ?? p.nombre;
    p.categoriaId = body.categoriaId ?? p.categoriaId;
    p.unidadId = body.unidadId ?? p.unidadId;
    p.stockMinimo = body.stockMinimo !== undefined ? Number(body.stockMinimo) : p.stockMinimo;
    p.modoConteo = body.modoConteo ?? p.modoConteo;
    p.unidadesPorPaquete = body.unidadesPorPaquete !== undefined ? Number(body.unidadesPorPaquete) : p.unidadesPorPaquete;
    p.enHojaConteo = body.enHojaConteo ?? p.enHojaConteo;
    if (body.activo !== undefined) p.activo = Boolean(body.activo);
  });
  res.json({ producto: database.read().productos[idx] });
});

// ==========================================
// SPRINT 1: UNIDADES DE MEDIDA (ADMIN)
// ==========================================
app.get('/api/unidades', requireAuth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
  const db = database.read();
  const data = db.unidades.map((u) => ({
    ...u,
    productosVinculados: db.productos.filter((p) => p.unidadId === u.id && p.activo).length,
  }));
  res.json({ unidades: data });
});

app.post('/api/unidades', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const { nombre, abreviatura } = req.body as { nombre?: string; abreviatura?: string };
  if (!nombre?.trim() || !abreviatura?.trim()) {
    res.status(400).json({ error: 'Nombre y abreviatura son obligatorios.' });
    return;
  }
  const db = database.read();
  if (
    db.unidades.some(
      (u) =>
        u.nombre.toLowerCase() === nombre.trim().toLowerCase() ||
        u.abreviatura.toLowerCase() === abreviatura.trim().toLowerCase()
    )
  ) {
    res.status(409).json({ error: 'Ya existe una unidad con ese nombre o abreviatura.' });
    return;
  }
  let created = null;
  database.update((d) => {
    created = { id: uid('uni'), nombre: nombre.trim(), abreviatura: abreviatura.trim(), activa: true };
    d.unidades.push(created);
  });
  res.status(201).json({ unidad: created });
});

app.put('/api/unidades/:id', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { nombre, abreviatura, activa } = req.body;
  const db = database.read();
  const unidad = db.unidades.find((u) => u.id === id);
  if (!unidad) {
    res.status(404).json({ error: 'Unidad no encontrada.' });
    return;
  }
  if (activa === false && db.productos.some((p) => p.unidadId === id && p.activo)) {
    res.status(409).json({ error: 'No se puede inactivar: existen materias primas activas vinculadas.' });
    return;
  }
  database.update((d) => {
    const u = d.unidades.find((x) => x.id === id)!;
    if (nombre) u.nombre = nombre.trim();
    if (abreviatura) u.abreviatura = abreviatura.trim();
    if (activa !== undefined) u.activa = Boolean(activa);
  });
  res.json({ ok: true });
});

// ==========================================
// SPRINT 2: CATEGORÍAS DE INVENTARIO (ADMIN)
// ==========================================
app.get('/api/categorias', requireAuth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
  const db = database.read();
  const data = db.categorias.map((c) => ({
    ...c,
    productosVinculados: db.productos.filter((p) => p.categoriaId === c.id && p.activo).length,
  }));
  res.json({ categorias: data });
});

app.post('/api/categorias', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const { nombre, descripcion } = req.body as { nombre?: string; descripcion?: string };
  if (!nombre?.trim()) {
    res.status(400).json({ error: 'El nombre de categoría es obligatorio.' });
    return;
  }
  const db = database.read();
  if (db.categorias.some((c) => c.nombre.toLowerCase() === nombre.trim().toLowerCase())) {
    res.status(409).json({ error: 'Ya existe una categoría con ese nombre.' });
    return;
  }
  let created = null;
  database.update((d) => {
    created = { id: uid('cat'), nombre: nombre.trim(), descripcion: (descripcion || '').trim(), activa: true };
    d.categorias.push(created);
  });
  res.status(201).json({ categoria: created });
});

app.put('/api/categorias/:id', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { nombre, descripcion, activa } = req.body;
  const db = database.read();
  const cat = db.categorias.find((c) => c.id === id);
  if (!cat) {
    res.status(404).json({ error: 'Categoría no encontrada.' });
    return;
  }
  if (activa === false && db.productos.some((p) => p.categoriaId === id && p.activo)) {
    res.status(409).json({ error: 'No se puede inactivar la categoría mientras tenga insumos activos.' });
    return;
  }
  database.update((d) => {
    const c = d.categorias.find((x) => x.id === id)!;
    if (nombre) c.nombre = nombre.trim();
    if (descripcion !== undefined) c.descripcion = descripcion.trim();
    if (activa !== undefined) c.activa = Boolean(activa);
  });
  res.json({ ok: true });
});

// ==========================================
// SPRINT 3: CONSOLIDACIÓN DE INVENTARIO (ADMIN)
// ==========================================
app.get('/api/consolidaciones', requireAuth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
  const db = database.read();
  res.json({ consolidaciones: db.consolidaciones });
});

app.post('/api/consolidaciones/calcular', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const { sucursalId, fecha, conteoId } = req.body as { sucursalId: string; fecha: string; conteoId?: string };
  const db = database.read();
  const conteo = conteoId
    ? db.conteos.find((c) => c.id === conteoId)
    : db.conteos.find((c) => c.sucursalId === sucursalId && c.fecha === fecha);

  const detalles: ConsolidacionDetalle[] = db.productos
    .filter((p) => p.activo)
    .map((p) => {
      const conteoInicial = p.stockPorSucursal[sucursalId] ?? 0;
      const compras = db.compras
        .filter((c) => c.sucursalId === sucursalId && c.estado === 'RECIBIDA' && c.fecha === fecha)
        .reduce((acc, c) => {
          const item = c.items.find((i) => i.productoId === p.id);
          return acc + (item ? item.cantidad : 0);
        }, 0);

      const itemConteo = conteo?.items.find((i) => i.productoId === p.id);
      const salidas = itemConteo?.egresar ?? 0;
      const ingresos = itemConteo?.ingresar ?? 0;
      const stockTeorico = round2(conteoInicial + compras + ingresos - salidas);
      const conteoFisico = itemConteo ? itemConteo.cantidadTotal : stockTeorico;
      const diferencia = round2(conteoFisico - stockTeorico);
      const porcentajeVariacion = stockTeorico !== 0 ? round2((diferencia / stockTeorico) * 100) : 0;

      return {
        productoId: p.id,
        sku: p.sku,
        nombre: p.nombre,
        conteoInicial,
        compras,
        salidas,
        stockTeorico,
        conteoFisico,
        diferencia,
        porcentajeVariacion,
      };
    });

  let created: Consolidacion | null = null;
  database.update((d) => {
    created = {
      id: uid('cons'),
      fecha,
      sucursalId,
      estado: 'ABIERTA',
      detalles,
    };
    d.consolidaciones.unshift(created);
  });

  res.status(201).json({ consolidacion: created });
});

app.post('/api/consolidaciones/:id/cerrar', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const db = database.read();
  const cons = db.consolidaciones.find((c) => c.id === id);
  if (!cons) {
    res.status(404).json({ error: 'Consolidación no encontrada.' });
    return;
  }
  if (cons.estado === 'CERRADA') {
    res.status(400).json({ error: 'La consolidación ya está cerrada e inmutable.' });
    return;
  }
  database.update((d) => {
    const target = d.consolidaciones.find((c) => c.id === id)!;
    target.estado = 'CERRADA';
    target.usuarioCierre = req.user!.nombre;
    target.fechaCierre = new Date().toISOString();
    // Congelar saldos físicos como nuevo stock base
    for (const det of target.detalles) {
      const prod = d.productos.find((p) => p.id === det.productoId);
      if (prod) {
        prod.stockPorSucursal[target.sucursalId] = det.conteoFisico;
      }
    }
  });
  res.json({ consolidacion: database.read().consolidaciones.find((c) => c.id === id) });
});

// ==========================================
// SPRINT 4: GESTIÓN DE COMPRAS Y KARDEX (ADMIN)
// ==========================================
app.get('/api/compras', requireAuth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
  const db = database.read();
  res.json({ compras: db.compras, kardex: db.kardex.slice(0, 150) });
});

app.post('/api/compras', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const body = req.body as Partial<Compra>;
  const ruc = String(body.proveedorRuc || '').trim();
  if (!/^\d{13}$/.test(ruc)) {
    res.status(400).json({ error: 'El RUC ecuatoriano debe tener exactamente 13 dígitos numéricos.' });
    return;
  }
  if (!body.proveedorNombre?.trim() || !body.sucursalId || !body.fecha || !body.items?.length) {
    res.status(400).json({ error: 'Proveedor, sucursal, fecha y al menos un insumo son obligatorios.' });
    return;
  }
  const db = database.read();
  const itemsValidados = body.items.map((item) => {
    const prod = db.productos.find((p) => p.id === item.productoId);
    const cantidad = Number(item.cantidad);
    const costoUnitario = Number(item.costoUnitario);
    return {
      productoId: item.productoId,
      nombre: prod?.nombre || item.nombre,
      cantidad,
      costoUnitario,
      subtotal: round2(cantidad * costoUnitario),
    };
  });
  if (itemsValidados.some((i) => i.cantidad <= 0 || i.costoUnitario <= 0)) {
    res.status(400).json({ error: 'Todas las cantidades y costos deben ser mayores a 0.' });
    return;
  }
  const total = round2(itemsValidados.reduce((acc, i) => acc + i.subtotal, 0));

  let created: Compra | null = null;
  database.update((d) => {
    created = {
      id: uid('cmp'),
      numeroOrden: `OC-${String(d.compras.length + 1).padStart(4, '0')}`,
      proveedorRuc: ruc,
      proveedorNombre: body.proveedorNombre!.trim(),
      sucursalId: body.sucursalId!,
      fecha: body.fecha!,
      estado: 'PENDIENTE',
      usuarioRegistro: req.user!.nombre,
      total,
      items: itemsValidados,
    };
    d.compras.unshift(created);
  });
  res.status(201).json({ compra: created });
});

app.post('/api/compras/:id/recibir', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const db = database.read();
  const compra = db.compras.find((c) => c.id === id);
  if (!compra) {
    res.status(404).json({ error: 'Orden de compra no encontrada.' });
    return;
  }
  if (compra.estado !== 'PENDIENTE') {
    res.status(400).json({ error: 'Solo se pueden recibir órdenes en estado PENDIENTE.' });
    return;
  }
  database.update((d) => {
    const cmp = d.compras.find((c) => c.id === id)!;
    const now = new Date().toISOString();
    cmp.estado = 'RECIBIDA';
    cmp.usuarioRecepcion = req.user!.nombre;
    cmp.fechaRecepcion = now;
    for (const item of cmp.items) {
      const prod = d.productos.find((p) => p.id === item.productoId);
      if (prod) {
        const saldoAnterior = prod.stockPorSucursal[cmp.sucursalId] ?? 0;
        const saldoNuevo = round2(saldoAnterior + item.cantidad);
        prod.stockPorSucursal[cmp.sucursalId] = saldoNuevo;
        d.kardex.unshift({
          id: uid('kdx'),
          fecha: now,
          sucursalId: cmp.sucursalId,
          productoId: prod.id,
          productoNombre: prod.nombre,
          tipo: 'COMPRA',
          cantidad: item.cantidad,
          saldoAnterior,
          saldoNuevo,
          referencia: cmp.numeroOrden,
          usuario: req.user!.nombre,
        });
      }
    }
  });
  res.json({ compra: database.read().compras.find((c) => c.id === id) });
});

app.post('/api/compras/:id/anular', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { motivo } = req.body as { motivo?: string };
  if (!motivo?.trim()) {
    res.status(400).json({ error: 'Debe ingresar un motivo obligatorio para anular la compra.' });
    return;
  }
  const db = database.read();
  const compra = db.compras.find((c) => c.id === id);
  if (!compra) {
    res.status(404).json({ error: 'Orden de compra no encontrada.' });
    return;
  }
  if (compra.estado === 'ANULADA') {
    res.status(400).json({ error: 'La orden ya fue anulada.' });
    return;
  }
  if (compra.estado === 'RECIBIDA') {
    for (const item of compra.items) {
      const prod = db.productos.find((p) => p.id === item.productoId);
      const stockActual = prod?.stockPorSucursal[compra.sucursalId] ?? 0;
      if (stockActual < item.cantidad) {
        res.status(409).json({
          error: `Stock insuficiente en ${item.nombre} (${stockActual}) para revertir ${item.cantidad} sin dejar saldo negativo.`,
        });
        return;
      }
    }
  }

  database.update((d) => {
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
            id: uid('kdx'),
            fecha: now,
            sucursalId: cmp.sucursalId,
            productoId: prod.id,
            productoNombre: prod.nombre,
            tipo: 'ANULACION_COMPRA',
            cantidad: item.cantidad,
            saldoAnterior,
            saldoNuevo,
            referencia: `${cmp.numeroOrden} (${motivo.trim()})`,
            usuario: req.user!.nombre,
          });
        }
      }
    }
  });
  res.json({ compra: database.read().compras.find((c) => c.id === id) });
});

// ==========================================
// EXCEL POS Y CONCILIACIÓN AUTOMÁTICA (SOLO ADMIN)
// ==========================================
app.get('/api/excel/mapeos', requireAuth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
  const db = database.read();
  res.json({ mapeosPos: db.mapeosPos, conciliacionesExcel: db.conciliacionesExcel });
});

app.post('/api/excel/mapeos', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const { servicioPos, productoId, factorConversion } = req.body as {
    servicioPos?: string;
    productoId?: string;
    factorConversion?: number;
  };
  if (!servicioPos?.trim() || !productoId) {
    res.status(400).json({ error: 'Servicio POS y producto son obligatorios.' });
    return;
  }
  let created = null;
  database.update((d) => {
    created = {
      id: uid('map'),
      servicioPos: servicioPos.trim(),
      productoId,
      factorConversion: Number(factorConversion || 1),
    };
    d.mapeosPos.push(created);
  });
  res.status(201).json({ mapeo: created });
});

app.delete('/api/excel/mapeos/:id', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  database.update((d) => {
    d.mapeosPos = d.mapeosPos.filter((m) => m.id !== req.params.id);
  });
  res.json({ ok: true });
});

app.post(
  '/api/excel/procesar',
  requireAuth,
  requireRole('ADMIN'),
  upload.single('archivo'),
  (req: AuthRequest, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: 'Debe adjuntar un archivo Excel (.xls o .xlsx).' });
      return;
    }
    const { conteoId, sucursalId } = req.body as { conteoId?: string; sucursalId?: string };
    const db = database.read();
    const conteo = db.conteos.find((c) => c.id === conteoId);
    if (!conteo) {
      res.status(400).json({ error: 'Debe seleccionar un Conteo Manual de referencia para comparar.' });
      return;
    }

    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const sheetName = wb.SheetNames[0];
    const ws = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });

    const filas: FilaExcelPos[] = rows.map((row, idx) => {
      const servicio = String(row['Servicio'] ?? '').trim();
      const cantidadBase = Number(row['Cantidad Base'] ?? 0);
      const valor = Number(row['Valor'] ?? 0);

      const mapeos = db.mapeosPos.filter(
        (m) => m.servicioPos.trim().toLowerCase() === servicio.toLowerCase()
      );

      let conteoManualCalculado: number | null = null;
      let detalleMapeo = '';

      if (mapeos.length > 0) {
        let suma = 0;
        const partes: string[] = [];
        for (const m of mapeos) {
          const item = conteo.items.find((i) => i.productoId === m.productoId);
          if (item) {
            const aporte = round2(item.cantidadTotal * m.factorConversion);
            suma += aporte;
            partes.push(`${item.nombre}: ${aporte}`);
          }
        }
        conteoManualCalculado = round2(suma);
        detalleMapeo = partes.join(' + ');
      }

      let diferenciaCalculada: number | null = null;
      let estadoSemaforo: FilaExcelPos['estadoSemaforo'] = 'SIN_MAPEO';

      if (conteoManualCalculado !== null) {
        diferenciaCalculada = round2(conteoManualCalculado - cantidadBase);
        if (Math.abs(diferenciaCalculada) < 0.001) {
          estadoSemaforo = 'VERDE';
        } else if (diferenciaCalculada > 0) {
          estadoSemaforo = 'AMARILLO';
        } else {
          estadoSemaforo = 'ROJO';
        }
      }

      return {
        rowIndex: idx + 2,
        sucursal: String(row['Sucursal'] ?? ''),
        servicio: String(row['Servicio'] ?? ''),
        descripcion: String(row['Descripción'] ?? ''),
        categoria: String(row['Categoria'] ?? ''),
        valor,
        unidad: String(row['Unidad'] ?? ''),
        cantidadBase,
        unidadBase: String(row['Unidad Base'] ?? ''),
        conteoManualCalculado,
        diferenciaCalculada,
        estadoSemaforo,
        detalleMapeo,
      };
    });

    let conciliacion: ConciliacionExcel | null = null;
    database.update((d) => {
      conciliacion = {
        id: uid('exc'),
        fecha: conteo.fecha,
        archivoNombre: req.file!.originalname,
        sucursalId: sucursalId || conteo.sucursalId,
        conteoId: conteo.id,
        usuarioAdmin: req.user!.nombre,
        creadoEn: new Date().toISOString(),
        filas,
      };
      d.conciliacionesExcel.unshift(conciliacion);
    });

    res.status(201).json({ conciliacion });
  }
);

app.get('/api/excel/export/:id', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const db = database.read();
  const conc = db.conciliacionesExcel.find((c) => c.id === req.params.id);
  if (!conc) {
    res.status(404).json({ error: 'Conciliación no encontrada.' });
    return;
  }

  const sheetData = conc.filas.map((f) => ({
    Sucursal: f.sucursal,
    Servicio: f.servicio,
    Descripción: f.descripcion,
    Categoria: f.categoria,
    Valor: f.valor,
    Unidad: f.unidad,
    'Cantidad Base': f.cantidadBase,
    'Unidad Base': f.unidadBase,
    'Conteo Físico (Calculado)': f.conteoManualCalculado ?? '',
    'Diferencia (Conteo - Base)': f.diferenciaCalculada ?? '',
  }));

  const ws = XLSX.utils.json_to_sheet(sheetData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Conciliacion_SIMP');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="SIMP_Conciliado_${conc.fecha}.xlsx"`);
  res.send(buf);
});

app.listen(PORT, () => {
  console.log(`SIMP Backend ejecutándose en http://localhost:${PORT}`);
});
