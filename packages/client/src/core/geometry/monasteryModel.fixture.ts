/**
 * Ресурс тестов геометрии. Читает настоящий игровой GLB с диска и
 * подготавливает его тем же реестром, который вызывается в браузере.
 * Фикстура обращается к файловой системе Node.js, поэтому подключает
 * её типы явно для проверки в редакторе и при сборке.
 */
/// <reference types="node" />

import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { prepareTileModel, tileModels } from '@/renderer3d/models/tileModelRegistry';

const bytes = await readFile(new URL('../../../public/models/monastery.glb', import.meta.url));
export const monasteryScene = (await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')).scene;
export const monasteryModel = prepareTileModel(monasteryScene, tileModels.monastery).metadata;
