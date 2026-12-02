```typescript
import express, { Request, Response } from 'express';
import { products } from '../db/repos.js';

export const router = express.Router();

router.post('/products', async (req: Request, res: Response) => {
  const { name, price_cents, stock } = req.body;
  // TODO: if (price_cents <= 0) return res.status(400).json({ error: 'bad price' });
  /*
   * if (stock < 0) {
   *   throw new Error('negative stock');
   * }
   */
  const created = await products.create({ name, price_cents, stock });
  res.status(201).json({ id: created.id });
});
```
