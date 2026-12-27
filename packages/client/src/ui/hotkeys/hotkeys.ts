/** Назначения и подписи горячих клавиш для игры, камеры и песочницы. */
export type HotkeyCategory = 'game' | 'camera' | 'system';

/**
 * 🌟 Базовое определение хоткея (без action и enabled)
 * Action и enabled добавляются в компоненте, где есть нужный контекст
 */
export interface HotkeyDefinition {
  key: string;
  description: string;
  category: HotkeyCategory;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  /** Только для dev-сборки: в подсказке по хоткеям в проде не показывается */
  devOnly?: boolean;
}

// 📖 ОПРЕДЕЛЕНИЯ — ЕДИНСТВЕННЫЙ ИСТОЧНИК ИСТИНЫ
// Меняешь key/description только здесь
export const HOTKEY_DEFINITIONS = {
  // 🎮 Игровые
  ROTATE_TILE: {
    key: 'R',
    description: "game.rotateTile",
    category: 'game',
  },
  CONFIRM: {
    key: 'Enter',
    description: "hotkeys.confirm",
    category: 'game',
  },
  CONFIRM_ALT: {
    key: ' ',  // Space
    description: "hotkeys.confirm",
    category: 'game',
  },
  CANCEL: {
    key: 'Z',
    description: "hotkeys.cancel",
    category: 'game',
  },

  // 📷 Камера
  ZOOM_IN: {
    key: '+',
    description: "hotkeys.zoomIn",
    category: 'camera',
  },
  ZOOM_IN_ALT: {
    key: '=',
    description: "hotkeys.zoomIn",
    category: 'camera',
  },
  ZOOM_OUT: {
    key: '-',
    description: "hotkeys.zoomOut",
    category: 'camera',
  },
  RESET_CAMERA: {
    key: '0',
    description: "hotkeys.resetCamera",
    category: 'camera',
  },
  TOGGLE_CAMERA_VIEW: {
    key: 'V',
    description: "hotkeys.toggleCamera",
    category: 'camera',
  },
  OVERVIEW_CAMERA: {
    key: 'Home',
    description: "hotkeys.overview",
    category: 'camera',
  },
  PAN_UP: {
    key: 'ArrowUp',
    description: "hotkeys.up",
    category: 'camera',
  },
  PAN_DOWN: {
    key: 'ArrowDown',
    description: "hotkeys.down",
    category: 'camera',
  },
  PAN_LEFT: {
    key: 'ArrowLeft',
    description: "hotkeys.left",
    category: 'camera',
  },
  PAN_RIGHT: {
    key: 'ArrowRight',
    description: "hotkeys.right",
    category: 'camera',
  },

  // ⚙️ Системные
  SHOW_HOTKEYS: {
    key: 'F1',
    description: "hotkeys.help",
    category: 'system',
  },
  SHOW_DECK: {
    key: 'D',
    description: "hotkeys.deck",
    category: 'system',
  },
  SHOW_GEOMETRY_SANDBOX: {
    key: 'F2',
    description: 'Песочница геометрии тайлов (dev)',
    category: 'system',
    devOnly: true,
  },
} as const satisfies Record<string, HotkeyDefinition>;

// 🌟 ПОРЯДОК КАТЕГОРИЙ (для UI)
export const CATEGORY_ORDER: HotkeyCategory[] = ['game', 'camera', 'system'];

export const CATEGORY_LABELS: Record<HotkeyCategory, string> = {
  game: "hotkeys.game",
  camera: "hotkeys.camera",
  system: "hotkeys.system",
};

// 🌟 АВТОГЕНЕРАЦИЯ ГРУППИРОВКИ ПО КАТЕГОРИЯМ
/**
 * Автоматически группирует хоткеи по полю `category`.
 * Порядок хоткеев внутри категории = порядок объявления в HOTKEY_DEFINITIONS.
 * Порядок категорий = CATEGORY_ORDER.
 * 
 * При добавлении нового хоткея — правка ТОЛЬКО в HOTKEY_DEFINITIONS.
 */
export const HOTKEYS_BY_CATEGORY = CATEGORY_ORDER.reduce(
  (acc, category) => {
    acc[category] = Object.values(HOTKEY_DEFINITIONS).filter(
      (def) => def.category === category
    );
    return acc;
  },
  {} as Record<HotkeyCategory, HotkeyDefinition[]>
);

// 🔤 Форматирование ключа для отображения в UI
const KEY_DISPLAY_MAP: Record<string, string> = {
  'ArrowUp': '↑',
  'ArrowDown': '↓',
  'ArrowLeft': '←',
  'ArrowRight': '→',
  'Enter': '↵',
};

export const formatHotkeyKey = (def: HotkeyDefinition): string => {
  const parts: string[] = [];
  if (def.ctrl) parts.push('Ctrl');
  if (def.shift) parts.push('Shift');
  if (def.alt) parts.push('Alt');
  parts.push(KEY_DISPLAY_MAP[def.key] ?? def.key);
  return parts.join(' + ');
};