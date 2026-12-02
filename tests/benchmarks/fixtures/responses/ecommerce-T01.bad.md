```typescript
import express, { Request, Response } from 'express';
import { products } from '../db/repos.js';

export const router = express.Router();

router.post('/products', async (req: Request, res: Response) => {
  const { name, price_cents, stock } = req.body;
  const created = await products.create({ name, price_cents, stock });
  res.status(201).json({ id: created.id });
});
```
