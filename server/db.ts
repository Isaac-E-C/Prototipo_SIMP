import fs from 'node:fs';
import path from 'node:path';
import type { SimpDatabase } from './types.js';
import { createInitialDatabase } from './seed.js';

/**
 * Interfaz desacoplada para persistencia.
 * Permite cambiar fácilmente de almacenamiento local JSON a una base en la nube
 * (PostgreSQL, Supabase o Firestore) sin modificar los controladores de negocio.
 */
export interface IDatabaseAdapter {
  read(): SimpDatabase;
  write(data: SimpDatabase): void;
  update(mutator: (db: SimpDatabase) => void): SimpDatabase;
}

export class LocalJsonDatabase implements IDatabaseAdapter {
  private readonly filePath: string;
  private cache: SimpDatabase | null = null;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.ensureInitialized();
  }

  private ensureInitialized(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (!fs.existsSync(this.filePath)) {
      const seed = createInitialDatabase();
      fs.writeFileSync(this.filePath, JSON.stringify(seed, null, 2), 'utf-8');
      this.cache = seed;
    }
  }

  read(): SimpDatabase {
    if (!this.cache) {
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      this.cache = JSON.parse(raw) as SimpDatabase;
    }
    return this.cache;
  }

  write(data: SimpDatabase): void {
    this.cache = data;
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), 'utf-8');
  }

  update(mutator: (db: SimpDatabase) => void): SimpDatabase {
    const db = this.read();
    mutator(db);
    this.write(db);
    return db;
  }
}

const dbPath = path.resolve(process.cwd(), 'data', 'simp-db.json');
export const database: IDatabaseAdapter = new LocalJsonDatabase(dbPath);
