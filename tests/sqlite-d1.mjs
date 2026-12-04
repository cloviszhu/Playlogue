import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
export function localD1(filename = ':memory:') {
  const existing = filename !== ':memory:' && fs.existsSync(filename);
  const sqlite = new DatabaseSync(filename);
  if (!existing)
    for (const file of fs
      .readdirSync('drizzle')
      .filter((f) => f.endsWith('.sql'))
      .sort())
      sqlite.exec(fs.readFileSync('drizzle/' + file, 'utf8'));
  const result = (stmt) => {
    const r = stmt.run();
    return { success: true, meta: { changes: Number(r.changes) } };
  };
  const db = {
    prepare(sql) {
      if (sql.trim().replace(/;$/, '').includes(';')) throw new Error('ONE_STATEMENT_REQUIRED');
      let args = [];
      const execute = () => {
        const r = sqlite.prepare(sql).run(...args);
        return { success: true, meta: { changes: Number(r.changes) } };
      };
      return {
        bind(...values) {
          args = values;
          return this;
        },
        async first() {
          return sqlite.prepare(sql).get(...args) || null;
        },
        async all() {
          return { results: sqlite.prepare(sql).all(...args), success: true };
        },
        async run() {
          return execute();
        },
        _syncRun: execute,
      };
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const values = statements.map((stmt) => stmt._syncRun());
        sqlite.exec('COMMIT');
        return values;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
    sqlite,
    close() {
      sqlite.close();
    },
  };
  return db;
}
