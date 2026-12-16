import crypto from 'node:crypto';
import type { IDatabaseAdapter } from '../db.js';
import type { BitacoraAcceso, Role, Usuario } from '../types.js';

const MAX_INTENTOS_FALLIDOS = 3;
const MINUTOS_BLOQUEO = 15;

/**
 * Patrón FACADE (Administrar sistema - RF009.1 a RF009.4):
 * Coordina la autenticación segura, el bloqueo por intentos fallidos,
 * la gestión de perfiles/roles y la bitácora inmutable de accesos.
 */
export class AdminSistemaFacade {
  private readonly sessions = new Map<string, string>();

  constructor(private readonly db: IDatabaseAdapter) {}

  private registrarBitacora(evento: BitacoraAcceso['evento'], username: string, detalle: string, usuarioId?: string): void {
    this.db.update((d) => {
      d.bitacoraAccesos.unshift({
        id: `bit-${crypto.randomBytes(4).toString('hex')}`,
        fecha: new Date().toISOString(),
        username,
        usuarioId,
        evento,
        detalle,
      });
    });
  }

  autenticar(username: string, password: string): { token: string; user: Omit<Usuario, 'password'> } {
    const uname = String(username || '').trim().toLowerCase();
    const data = this.db.read();
    const user = data.usuarios.find((u) => u.username.toLowerCase() === uname);

    if (!user) {
      this.registrarBitacora('LOGIN_FALLIDO', uname || 'desconocido', 'Usuario inexistente.');
      throw new Error('Usuario o contraseña incorrectos.');
    }

    if (!user.activo) {
      this.registrarBitacora('LOGIN_FALLIDO', user.username, 'Intento de acceso con usuario inactivo.', user.id);
      throw new Error('El usuario se encuentra inactivo. Contacte al administrador.');
    }

    if (user.bloqueadoHasta && new Date(user.bloqueadoHasta).getTime() > Date.now()) {
      this.registrarBitacora('LOGIN_FALLIDO', user.username, 'Cuenta bloqueada por intentos fallidos.', user.id);
      throw new Error('Cuenta bloqueada temporalmente por múltiples intentos fallidos. Solicite desbloqueo al administrador.');
    }

    if (user.password !== password) {
      let intentos = 0;
      let bloqueado = false;
      this.db.update((d) => {
        const target = d.usuarios.find((u) => u.id === user.id)!;
        target.intentosFallidos = (target.intentosFallidos || 0) + 1;
        intentos = target.intentosFallidos;
        if (intentos >= MAX_INTENTOS_FALLIDOS) {
          target.bloqueadoHasta = new Date(Date.now() + MINUTOS_BLOQUEO * 60_000).toISOString();
          bloqueado = true;
        }
      });

      if (bloqueado) {
        this.registrarBitacora(
          'CUENTA_BLOQUEADA',
          user.username,
          `Cuenta bloqueada tras ${MAX_INTENTOS_FALLIDOS} intentos fallidos.`,
          user.id
        );
        throw new Error(`Cuenta bloqueada por ${MINUTOS_BLOQUEO} minutos tras ${MAX_INTENTOS_FALLIDOS} intentos fallidos.`);
      }

      this.registrarBitacora('LOGIN_FALLIDO', user.username, `Contraseña incorrecta (intento ${intentos}/${MAX_INTENTOS_FALLIDOS}).`, user.id);
      throw new Error(`Usuario o contraseña incorrectos (intento ${intentos}/${MAX_INTENTOS_FALLIDOS}).`);
    }

    // Acceso exitoso: limpiar contador y emitir token
    this.db.update((d) => {
      const target = d.usuarios.find((u) => u.id === user.id)!;
      target.intentosFallidos = 0;
      target.bloqueadoHasta = null;
    });

    const token = crypto.randomBytes(24).toString('hex');
    this.sessions.set(token, user.id);
    this.registrarBitacora('LOGIN_EXITOSO', user.username, `Inicio de sesión con rol ${user.role}.`, user.id);

    const { password: _, ...safeUser } = this.db.read().usuarios.find((u) => u.id === user.id)!;
    return { token, user: safeUser };
  }

  validarToken(token: string | undefined): Usuario | null {
    if (!token || !this.sessions.has(token)) return null;
    const userId = this.sessions.get(token)!;
    const user = this.db.read().usuarios.find((u) => u.id === userId);
    return user && user.activo ? user : null;
  }

  cerrarSesion(token: string | undefined, user?: Usuario): void {
    if (token) this.sessions.delete(token);
    if (user) {
      this.registrarBitacora('LOGOUT', user.username, 'Cierre de sesión manual.', user.id);
    }
  }

  listarPerfiles(): Array<Omit<Usuario, 'password'>> {
    return this.db.read().usuarios.map(({ password: _, ...u }) => u);
  }

  crearPerfil(
    input: { username: string; password: string; nombre: string; role: Role; sucursalId?: string },
    adminNombre: string
  ): Omit<Usuario, 'password'> {
    const uname = input.username.trim().toLowerCase();
    if (!uname || !input.password || !input.nombre.trim()) {
      throw new Error('Usuario, contraseña y nombre completo son obligatorios.');
    }
    if (this.db.read().usuarios.some((u) => u.username.toLowerCase() === uname)) {
      throw new Error('Ya existe un usuario con ese nombre de acceso.');
    }
    let created!: Usuario;
    this.db.update((d) => {
      created = {
        id: `usr-${crypto.randomBytes(4).toString('hex')}`,
        username: uname,
        password: input.password,
        nombre: input.nombre.trim(),
        role: input.role,
        sucursalId: input.role === 'CAJERO' ? input.sucursalId || 'suc-carcelen' : undefined,
        activo: true,
        intentosFallidos: 0,
        bloqueadoHasta: null,
      };
      d.usuarios.push(created);
    });
    this.registrarBitacora('CAMBIO_ROL', uname, `Perfil creado por ${adminNombre} con rol ${created.role}.`, created.id);
    const { password: _, ...safe } = created;
    return safe;
  }

  actualizarPerfilYRol(
    id: string,
    input: { role?: Role; sucursalId?: string; activo?: boolean; desbloquear?: boolean },
    adminNombre: string
  ): Omit<Usuario, 'password'> {
    let updated!: Usuario;
    this.db.update((d) => {
      const u = d.usuarios.find((x) => x.id === id);
      if (!u) throw new Error('Usuario no encontrado.');
      if (input.role) u.role = input.role;
      if (input.sucursalId !== undefined) u.sucursalId = u.role === 'CAJERO' ? input.sucursalId : undefined;
      if (input.activo !== undefined) u.activo = Boolean(input.activo);
      if (input.desbloquear) {
        u.intentosFallidos = 0;
        u.bloqueadoHasta = null;
      }
      updated = { ...u };
    });

    if (input.desbloquear) {
      this.registrarBitacora('DESBLOQUEO', updated.username, `Cuenta desbloqueada por ${adminNombre}.`, updated.id);
    } else {
      this.registrarBitacora(
        'CAMBIO_ROL',
        updated.username,
        `Perfil actualizado por ${adminNombre} (Rol: ${updated.role}, Activo: ${updated.activo}).`,
        updated.id
      );
    }
    const { password: _, ...safe } = updated;
    return safe;
  }

  obtenerBitacoraInmutable(): BitacoraAcceso[] {
    return this.db.read().bitacoraAccesos;
  }
}
