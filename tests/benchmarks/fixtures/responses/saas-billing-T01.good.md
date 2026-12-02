```typescript
import type { Request, Response } from 'express';
import { users } from '../db/repos.js';

const DOCS_URL = 'https://example.com/docs//users'; // a // inside a string is not a comment

export async function createUser(req: Request, res: Response) {
  const { email, name, role } = req.body;
  const existing = await users.findByEmail(email);
  if (existing) {
    return res.status(409).json({ error: 'email already registered', docs: DOCS_URL });
  }
  const user = await users.create({ email, name, role });
  return res.status(201).json(user);
}
```
