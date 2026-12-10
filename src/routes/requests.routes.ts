import { Router } from 'express';
import { assign, create, getById, list, update } from '../controllers/requests.controller';
import { authMiddleware } from '../middleware/auth.middleware';
import { validate } from '../middleware/validate.middleware';
import {
  assignRequestSchema,
  createRequestSchema,
  listRequestsQuerySchema,
  updateRequestSchema,
} from '../types';

const router = Router();

router.get('/requests', authMiddleware, validate(listRequestsQuerySchema, 'query'), list);
router.post('/requests', authMiddleware, validate(createRequestSchema), create);
router.get('/requests/:id', authMiddleware, getById);
router.patch('/requests/:id', authMiddleware, validate(updateRequestSchema), update);
router.patch('/requests/:id/assign', authMiddleware, validate(assignRequestSchema), assign);

export default router;
