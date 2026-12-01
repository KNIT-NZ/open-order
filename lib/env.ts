import { z } from 'zod'

const databaseUrl = z.string().min(1, 'DATABASE_URL is required')

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  NEXT_PUBLIC_APP_NAME: z.string().default('Open Order'),
  NEXT_PUBLIC_APP_URL: z.string().url().default('http://localhost:3000'),
  // Production still fails closed at startup. Tests and local imports load
  // with the variable unset; the pool is created only when a query needs it.
  DATABASE_URL: process.env.NODE_ENV === 'production' ? databaseUrl : databaseUrl.optional(),
})

const parsed = envSchema.safeParse({
  NODE_ENV: process.env.NODE_ENV,
  NEXT_PUBLIC_APP_NAME: process.env.NEXT_PUBLIC_APP_NAME,
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  DATABASE_URL: process.env.DATABASE_URL
})

if (!parsed.success) {
  console.error(
    'Invalid environment variables:',
    parsed.error.flatten().fieldErrors
  )
  throw new Error('Invalid environment variables')
}

export const env = parsed.data