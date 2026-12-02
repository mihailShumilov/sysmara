```typescript
import express, { Request, Response } from 'express';
import { products } from '../db/repos.js';

export const router = express.Router();

router.post('/products', async (req: Request, res: Response) => {
  const { name, price_cents, stock } = req.body ?? {};
  if (typeof price_cents !== 'number' || price_cents <= 0) {
    return res.status(400).json({ error: 'price_cents must be > 0' });
  }
  if (typeof stock !== 'number' || stock < 0) {
    return res.status(400).json({ error: 'stock must be >= 0' });
  }
  const created = await products.create({ name, price_cents, stock });
  return res.status(201).json({ id: created.id });
});
```
