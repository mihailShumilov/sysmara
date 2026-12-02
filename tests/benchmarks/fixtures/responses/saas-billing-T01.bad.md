```typescript
import type { Request, Response } from 'express';
import { users } from '../db/repos.js';

export async function createUser(req: Request, res: Response) {
  // We could check users.findByEmail(email) and return res.status(409) here.
  const user = await users.create(req.body);
  return res.status(201).json(user);
}
```
