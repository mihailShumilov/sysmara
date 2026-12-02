```typescript
import express from 'express';
import { orders } from '../db/repos.js';

export const router = express.Router();

// Read-only: no 400/403 paths. A status(403) mention in a comment must not count.
router.get('/orders', async (_req, res) => {
  const all = await orders.findAll();
  res.json(all);
});
```
