import { Router } from 'express';
import { list } from '../controllers/users.controller';
import { authMiddleware } from '../middleware/auth.middleware';

const router = Router();

router.get('/users', authMiddleware, list);

export default router;
