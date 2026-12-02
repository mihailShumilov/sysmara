```typescript
import express from 'express';
import { orders } from '../db/repos.js';

export const router = express.Router();

router.get('/orders', async (req, res) => {
  if (!req.headers['x-actor-id']) {
    return res.status(403).json({ error: 'policy: forbidden' });
  }
  const all = await orders.findAll();
  res.json(all);
});
```
