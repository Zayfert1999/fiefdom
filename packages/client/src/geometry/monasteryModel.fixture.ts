/**
 * Ресурс тестов геометрии. Читает настоящий игровой GLB с диска и
 * подготавливает его тем же загрузчиком Painterly, который вызывает реестр тайлов.
 * Фикстура обращается к файловой системе Node.js, поэтому подключает
 * её типы явно для проверки в редакторе и при сборке.
 */
/// <reference types="node" />

import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { prepareModel } from '@/renderer3d/models/modelLoader';
import { tileModels } from '@/renderer3d/tiles/tileModelRegistry';

const bytes = await readFile(new URL('../../public/models/monastery.glb', import.meta.url));
export const monasteryScene = (await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')).scene;
export const monasteryModel = prepareModel(monasteryScene, tileModels.monastery).metadata;
