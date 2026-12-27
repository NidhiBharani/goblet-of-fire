import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';

export function explainSaveError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') throw new ConflictException('That name is already in use.');
    if (error.code === 'P2025') throw new NotFoundException('There is nothing here.');
  }
  throw error;
}
