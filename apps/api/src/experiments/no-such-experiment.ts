import { NotFoundException } from '@nestjs/common';

export function noSuchExperiment(): NotFoundException {
  return new NotFoundException('This project has no such experiment.');
}
