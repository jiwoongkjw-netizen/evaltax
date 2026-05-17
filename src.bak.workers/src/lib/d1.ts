export class D1Helper {
  constructor(private readonly db: D1Database) {}

  async all<T = Record<string, unknown>>(
    sql: string,
    ...params: unknown[]
  ): Promise<T[]> {
    const res = await this.db.prepare(sql).bind(...params).all<T>();
    return res.results ?? [];
  }

  async first<T = Record<string, unknown>>(
    sql: string,
    ...params: unknown[]
  ): Promise<T | null> {
    return this.db.prepare(sql).bind(...params).first<T>();
  }

  async run(sql: string, ...params: unknown[]): Promise<D1Result> {
    return this.db.prepare(sql).bind(...params).run();
  }

  async batch(statements: D1PreparedStatement[]): Promise<D1Result[]> {
    return this.db.batch(statements);
  }

  prepare(sql: string): D1PreparedStatement {
    return this.db.prepare(sql);
  }

  // ---- Basic CRUD ---------------------------------------------------------
  // `table` and column names are embedded in SQL — never pass untrusted input.
  // Values are always parameter-bound, so they're safe.

  async insert(
    table: string,
    row: Record<string, unknown>,
  ): Promise<{ id: number; changes: number }> {
    const keys = Object.keys(row);
    if (keys.length === 0) throw new Error("insert: empty row");
    assertIdent(table);
    keys.forEach(assertIdent);
    const cols = keys.map(quoteIdent).join(", ");
    const placeholders = keys.map(() => "?").join(", ");
    const sql = `INSERT INTO ${quoteIdent(table)} (${cols}) VALUES (${placeholders})`;
    const res = await this.db.prepare(sql).bind(...Object.values(row)).run();
    return {
      id: Number(res.meta.last_row_id ?? 0),
      changes: res.meta.changes ?? 0,
    };
  }

  async update(
    table: string,
    patch: Record<string, unknown>,
    where: Record<string, unknown>,
  ): Promise<number> {
    const setKeys = Object.keys(patch);
    const whereKeys = Object.keys(where);
    if (setKeys.length === 0) throw new Error("update: empty patch");
    if (whereKeys.length === 0) throw new Error("update: empty where (refusing full-table update)");
    assertIdent(table);
    setKeys.forEach(assertIdent);
    whereKeys.forEach(assertIdent);
    const setSql = setKeys.map((k) => `${quoteIdent(k)} = ?`).join(", ");
    const whereSql = whereKeys.map((k) => `${quoteIdent(k)} = ?`).join(" AND ");
    const sql = `UPDATE ${quoteIdent(table)} SET ${setSql} WHERE ${whereSql}`;
    const res = await this.db
      .prepare(sql)
      .bind(...Object.values(patch), ...Object.values(where))
      .run();
    return res.meta.changes ?? 0;
  }

  async delete(
    table: string,
    where: Record<string, unknown>,
  ): Promise<number> {
    const whereKeys = Object.keys(where);
    if (whereKeys.length === 0) throw new Error("delete: empty where (refusing full-table delete)");
    assertIdent(table);
    whereKeys.forEach(assertIdent);
    const whereSql = whereKeys.map((k) => `${quoteIdent(k)} = ?`).join(" AND ");
    const sql = `DELETE FROM ${quoteIdent(table)} WHERE ${whereSql}`;
    const res = await this.db.prepare(sql).bind(...Object.values(where)).run();
    return res.meta.changes ?? 0;
  }

  async findOne<T = Record<string, unknown>>(
    table: string,
    where: Record<string, unknown>,
  ): Promise<T | null> {
    const whereKeys = Object.keys(where);
    assertIdent(table);
    whereKeys.forEach(assertIdent);
    const whereSql =
      whereKeys.length > 0
        ? " WHERE " + whereKeys.map((k) => `${quoteIdent(k)} = ?`).join(" AND ")
        : "";
    const sql = `SELECT * FROM ${quoteIdent(table)}${whereSql} LIMIT 1`;
    return this.db.prepare(sql).bind(...Object.values(where)).first<T>();
  }
}

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
function assertIdent(name: string): void {
  if (!IDENT_RE.test(name)) {
    throw new Error(`Unsafe SQL identifier: ${name}`);
  }
}
function quoteIdent(name: string): string {
  return `"${name}"`;
}

export function getDb(db: D1Database): D1Helper {
  return new D1Helper(db);
}
