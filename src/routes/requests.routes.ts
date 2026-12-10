import { Router } from 'express';
import { list, getById, create, update, assign } from '../controllers/requests.controller';
import { authMiddleware } from '../middleware/auth.middleware';
import { validate } from '../middleware/validate.middleware';
import { assignRequestSchema, createRequestSchema, updateRequestSchema } from '../types';

const router = Router();

router.get('/requests', authMiddleware, list);
router.post('/requests', authMiddleware, validate(createRequestSchema), create);
router.get('/requests/:id', authMiddleware, getById);
router.patch('/requests/:id', authMiddleware, validate(updateRequestSchema), update);
router.patch('/requests/:id/assign', authMiddleware, validate(assignRequestSchema), assign);

export default router;
