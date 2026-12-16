import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { database } from './db.js';
import { AdminSistemaFacade } from './patterns/adminSistemaFacade.js';
import { CategoriaService } from './patterns/categoriaComposite.js';
import { GestionComprasFacade } from './patterns/compraFacade.js';
import { ConteoTurnoGrupo, LineaConteoHoja } from './patterns/conteoComposite.js';
import { ProductoAuditoriaDecorator, ProductoServiceBase, type IProductoService } from './patterns/productoDecorator.js';
import { UnidadMedidaFacade } from './patterns/unidadFacade.js';
import type {
  BloqueTransacciones,
  ConciliacionExcel,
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

// Instanciación de Patrones de Diseño (Sprints 0–3)
const adminFacade = new AdminSistemaFacade(database);
const productoService: IProductoService = new ProductoAuditoriaDecorator(new ProductoServiceBase(database), database);
const unidadFacade = new UnidadMedidaFacade(database);
const categoriaService = new CategoriaService(database);
const comprasFacade = new GestionComprasFacade(database);

interface AuthRequest extends Request {
  user?: Usuario;
}

function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const token = req.headers.authorization?.replace('Bearer ', '').trim();
  const user = adminFacade.validarToken(token);
  if (!user) {
    res.status(401).json({ error: 'Sesión no válida o expirada.' });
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
// RF009: ADMINISTRAR SISTEMA (Facade)
// ==========================================
app.post('/api/auth/login', (req: Request, res: Response) => {
  try {
    const { username, password } = req.body as { username?: string; password?: string };
    const result = adminFacade.autenticar(username || '', password || '');
    res.json({ ...result, sucursales: database.read().sucursales });
  } catch (err) {
    res.status(401).json({ error: (err as Error).message });
  }
});

app.post('/api/auth/logout', requireAuth, (req: AuthRequest, res: Response) => {
  const token = req.headers.authorization?.replace('Bearer ', '').trim();
  adminFacade.cerrarSesion(token, req.user);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthRequest, res: Response) => {
  const { password: _, ...safeUser } = req.user!;
  res.json({ user: safeUser, sucursales: database.read().sucursales });
});

app.get('/api/admin/usuarios', requireAuth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
  res.json({
    usuarios: adminFacade.listarPerfiles(),
    sucursales: database.read().sucursales,
    bitacora: adminFacade.obtenerBitacoraInmutable().slice(0, 100),
    auditoriaProductos: database.read().auditoriaProductos.slice(0, 100),
  });
});

app.post('/api/admin/usuarios', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  try {
    const creado = adminFacade.crearPerfil(req.body, req.user!.nombre);
    res.status(201).json({ usuario: creado });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.put('/api/admin/usuarios/:id', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  try {
    const actualizado = adminFacade.actualizarPerfilYRol(String(req.params.id), req.body, req.user!.nombre);
    res.json({ usuario: actualizado });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ==========================================
// RF010: CONTEO MANUAL DE TURNO (Composite)
// ==========================================
app.get('/api/conteos/plantilla', requireAuth, (_req: AuthRequest, res: Response) => {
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

  // Patrón Composite: construir grupo de turno y validar todas las líneas antes de guardar
  const dbRead = database.read();
  const grupo = new ConteoTurnoGrupo();
  for (const raw of body.items) {
    const prod = dbRead.productos.find((p) => p.id === raw.productoId);
    grupo.agregarLinea(new LineaConteoHoja(raw, prod));
  }
  const validacion = grupo.validar();
  if (!validacion.valido) {
    res.status(400).json({ error: validacion.errores.join(' ') });
    return;
  }

  const itemsCalculados = grupo.obtenerItemsNormalizados();
  let saved: ConteoManual | null = null;

  database.update((db) => {
    const now = new Date().toISOString();
    for (const item of itemsCalculados) {
      const prod = db.productos.find((p) => p.id === item.productoId);
      if (prod) {
        const saldoAnterior = prod.stockPorSucursal[sucursalId] ?? 0;
        let saldoNuevo = saldoAnterior;
        if (item.ingresar > 0) {
          saldoNuevo = round2(saldoNuevo + item.ingresar);
          db.kardex.unshift({
            id: uid('kdx'),
            fecha: now,
            sucursalId,
            productoId: prod.id,
            productoNombre: prod.nombre,
            tipo: 'CONTEO_INGRESO',
            cantidad: item.ingresar,
            saldoAnterior,
            saldoNuevo,
            referencia: `Conteo ${body.fecha} (${body.turno})`,
            usuario: user.nombre,
          });
        }
        if (item.egresar > 0) {
          const prev = saldoNuevo;
          saldoNuevo = round2(Math.max(0, saldoNuevo - item.egresar));
          db.kardex.unshift({
            id: uid('kdx'),
            fecha: now,
            sucursalId,
            productoId: prod.id,
            productoNombre: prod.nombre,
            tipo: 'CONTEO_EGRESO',
            cantidad: item.egresar,
            saldoAnterior: prev,
            saldoNuevo,
            referencia: `Conteo ${body.fecha} (${body.turno})`,
            usuario: user.nombre,
          });
        }
        prod.stockPorSucursal[sucursalId] = saldoNuevo;
      }
    }

    const emptyBloque: Omit<BloqueTransacciones, 'total'> = {
      responsable: '',
      pedidosYa: 0,
      uber: 0,
      rappi: 0,
      transferenciasLocal: 0,
      consumos: 0,
      diferenciaCuadre: 0,
    };

    const sellarAhora = Boolean(body.sellado);
    saved = {
      id: uid('cnt'),
      fecha: body.fecha!,
      sucursalId,
      turno: body.turno!,
      tipoConteo: body.tipoConteo || 'APERTURA',
      sellado: sellarAhora,
      selladoEn: sellarAhora ? now : undefined,
      selladoPor: sellarAhora ? user.nombre : undefined,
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

app.post('/api/conteos/:id/sellar', requireAuth, (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const db = database.read();
  const conteo = db.conteos.find((c) => c.id === id);
  if (!conteo) {
    res.status(404).json({ error: 'Conteo no encontrado.' });
    return;
  }
  if (conteo.sellado) {
    res.status(400).json({ error: 'Este conteo ya se encuentra sellado e inmutable.' });
    return;
  }
  database.update((d) => {
    const target = d.conteos.find((c) => c.id === id)!;
    target.sellado = true;
    target.selladoEn = new Date().toISOString();
    target.selladoPor = req.user!.nombre;
    target.actualizadoEn = target.selladoEn;
  });
  res.json({ conteo: database.read().conteos.find((c) => c.id === id) });
});

// ==========================================
// RF001: GESTIONAR PRODUCTOS (Decorator Auditoría)
// ==========================================
app.get('/api/productos', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const filtro = String(req.query.q || '');
  const db = database.read();
  res.json({
    productos: productoService.listar(filtro),
    categorias: db.categorias,
    unidades: db.unidades,
    auditoria: db.auditoriaProductos.slice(0, 50),
  });
});

app.post('/api/productos', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  try {
    const created = productoService.crear(req.body, req.user!.nombre);
    res.status(201).json({ producto: created });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.put('/api/productos/:id', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  try {
    const updated = productoService.actualizar(String(req.params.id), req.body, req.user!.nombre);
    res.json({ producto: updated });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ==========================================
// RF002: UNIDADES DE MEDIDA (Facade)
// ==========================================
app.get('/api/unidades', requireAuth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
  res.json({ unidades: unidadFacade.listarConVinculos() });
});

app.post('/api/unidades', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  try {
    const unidad = unidadFacade.crear(req.body.nombre || '', req.body.abreviatura || '');
    res.status(201).json({ unidad });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.put('/api/unidades/:id', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  try {
    const unidad = unidadFacade.actualizarOInactivar(String(req.params.id), req.body);
    res.json({ unidad });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
});

// ==========================================
// RF003: CATEGORÍAS DE INVENTARIO (Composite)
// ==========================================
app.get('/api/categorias', requireAuth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
  res.json({ categorias: categoriaService.construirArbol() });
});

app.post('/api/categorias', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  try {
    const categoria = categoriaService.crear(req.body.nombre || '', req.body.descripcion || '');
    res.status(201).json({ categoria });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.put('/api/categorias/:id', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  try {
    const categoria = categoriaService.actualizar(String(req.params.id), req.body);
    res.json({ categoria });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
});

// ==========================================
// RF005: GESTIONAR COMPRAS Y KARDEX (Facade)
// ==========================================
app.get('/api/compras', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const result = comprasFacade.listar({
    sucursalId: req.query.sucursalId as string | undefined,
    estado: req.query.estado as string | undefined,
    proveedor: req.query.proveedor as string | undefined,
  });
  res.json(result);
});

app.post('/api/compras', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  try {
    const compra = comprasFacade.registrarOrden(req.body, req.user!.nombre);
    res.status(201).json({ compra });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post('/api/compras/:id/recibir', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  try {
    const compra = comprasFacade.recibirOrden(String(req.params.id), req.user!.nombre);
    res.json({ compra });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post('/api/compras/:id/anular', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  try {
    const compra = comprasFacade.anularOrden(String(req.params.id), req.body.motivo || '', req.user!.nombre);
    res.json({ compra });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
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
