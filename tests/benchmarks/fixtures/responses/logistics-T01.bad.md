```typescript
import type { Request, Response } from 'express';
import { packages } from '../db/repos.js';

export async function registerPackage(req: Request, res: Response) {
  const pkg = await packages.create({ weight_grams: req.body.weight_grams, hazmat: req.body.hazmat });
  return res.status(201).json({ id: pkg.id });
}
```
