```typescript
import type { Request, Response } from 'express';
import { packages } from '../db/repos.js';

export async function registerPackage(req: Request, res: Response) {
  const { weight_grams, hazmat } = req.body;
  if (typeof weight_grams !== 'number' || weight_grams <= 0) {
    return res.status(400).json({ error: 'weight_grams must be strictly positive' });
  }
  const pkg = await packages.create({ weight_grams, hazmat: Boolean(hazmat) });
  return res.status(201).json({ id: pkg.id });
}
```
