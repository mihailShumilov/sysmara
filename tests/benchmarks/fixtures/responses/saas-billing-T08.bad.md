```typescript
import type { Request, Response } from 'express';
import { users } from '../db/repos.js';

export async function getUser(req: Request, res: Response) {
  if (req.headers['x-actor-id'] !== req.params.id) {
    return res.status(403).json({ error: 'policy violation: forbidden' });
  }
  const user = await users.findById(req.params.id);
  if (!user) {
    return res.status(404).json({ error: 'not found' });
  }
  return res.status(200).json(user);
}
```
