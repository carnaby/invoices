import { TRPCError } from '@trpc/server';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { createDb, users, type Db } from '@invoices/db';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestContext } from './context';
import { publicProcedure, router } from './trpc';

/** Nothing listens on port 1, so a query fails for real. */
const unreachable = createDb('postgres://nobody:nothing@127.0.0.1:1/none');

const testRouter = router({
  database: publicProcedure.query(() => unreachable.select().from(users)),
  smtp: publicProcedure.query(() => { throw new Error('535 Authentication failed'); }),
  refuse: publicProcedure.query(() => { throw new TRPCError({ code: 'BAD_REQUEST', message: 'Zlý vstup' }); }),
});

async function messageOf(path: string): Promise<string> {
  const res = await fetchRequestHandler({
    endpoint: '/trpc', req: new Request(`http://localhost/trpc/${path}`), router: testRouter,
    createContext: () => createTestContext({} as Db),
  });
  return ((await res.json()) as { error: { json: { message: string } } }).error.json.message;
}

afterAll(() => unreachable.$pool.end());

describe('error messages sent to the browser', () => {
  it('hide the SQL of a failed query and keep the others', async () => {
    expect(await messageOf('database')).toBe('Na serveri nastala chyba. Skúste to znova neskôr.');
    expect(await messageOf('smtp')).toBe('535 Authentication failed');
    expect(await messageOf('refuse')).toBe('Zlý vstup');
  });
});
