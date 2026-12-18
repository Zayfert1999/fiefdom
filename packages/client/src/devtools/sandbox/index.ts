// packages/client/src/devtools/sandbox/index.ts
// Единственная точка входа в песочницу. Импортировать её можно только лениво
// и только в dev: см. App.tsx (`import.meta.env.DEV ? lazy(() => import('@/devtools/sandbox')) : null`).
export { GeometrySandbox } from './GeometrySandbox';
