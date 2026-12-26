// For ESLint, which reads TypeScript without the Vue compiler. vue-tsc sees the real component.
declare module '*.vue' {
  import type { Component } from 'vue';
  const component: Component;
  export default component;
}
