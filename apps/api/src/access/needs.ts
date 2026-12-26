import { SetMetadata, type CustomDecorator } from '@nestjs/common';

export const ACCESS = Symbol('ACCESS');
export type Access = 'no-sign-in' | 'any-account';

/** Opens a route to anyone. Only signing in and the container health check may use it. */
export const NeedsNoSignIn = (): CustomDecorator<symbol> => SetMetadata(ACCESS, 'no-sign-in');

/** Opens a route to any account, even one with no role. Only signing out may use it. */
export const NeedsOnlySignIn = (): CustomDecorator<symbol> => SetMetadata(ACCESS, 'any-account');
