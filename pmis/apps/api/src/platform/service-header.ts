/**
 * The one shared service header (duplication ruling, clones 1 and 4): the
 * wiring every door-backed service declares — Nest injection, Prisma, zod,
 * access/step-up, the ETag and problem conventions, the query/zod parsers
 * and the database doors. Approval-engine, warehouse-lots, methodology and
 * methodology-linkage import their subset from here instead of repeating
 * the same ten-line header; each name is the original class/function
 * re-exported unchanged, so dependency-injection tokens and behaviour are
 * identical. MethodologyDoor/methodologyReason/Versioned ride along for
 * the two methodology services that extend that door.
 */
export { Injectable } from '@nestjs/common';
export { Prisma } from '../generated/prisma/client';
export { z } from 'zod';
export { AccessService } from '../access/access.service';
export type { AuthContext } from '../auth/auth.types';
export { StepUpService } from '../auth/step-up.service';
export { parseIfMatch } from '../common/etag';
export { problems } from '../common/problem';
export { oneParam, type Query } from '../common/query';
export { parse, uuidSchema } from '../common/zod';
export { DbService } from '../db/db.service';
export { DbDoorService } from './db-door';
export { MethodologyDoor, methodologyReason, type Versioned } from '../methodology/methodology-door';
