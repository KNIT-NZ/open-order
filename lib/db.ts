// lib/db.ts
import { Pool } from 'pg'
import { env } from '@/lib/env'
import { verifiedDatabaseUrl } from './db-transport'

declare global {
  var __openOrderPool: Pool | undefined
}

function openPool(): Pool {
  const url = env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is required')
  return new Pool({
    connectionString: verifiedDatabaseUrl(url, env.NODE_ENV)
  })
}

function livePool(): Pool {
  if (!global.__openOrderPool) global.__openOrderPool = openPool()
  return global.__openOrderPool
}

// Importing this module must not require a database URL. The connection is
// opened on the first query.
export const db: Pool = new Proxy({} as Pool, {
  get(_target, prop) {
    const pool = livePool()
    const value = Reflect.get(pool, prop, pool) as unknown
    return typeof value === 'function' ? (value as (...args: never[]) => unknown).bind(pool) : value
  },
})

export async function checkDatabaseConnection() {
  const client = await db.connect()

  try {
    const result = await client.query<{
      now: string
      current_database: string
      version: string
    }>(`
      select
        now()::text as now,
        current_database()::text as current_database,
        version()::text as version
    `)

    return result.rows[0]
  } finally {
    client.release()
  }
}