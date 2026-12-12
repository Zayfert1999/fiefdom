/** Общие проверки структуры и значений JSON-конфигураций клиента и dev-сервера. */
export function configRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Проверяет обязательную форму по контракту. Числа, строки и булевы значения в контракте задают тип поля. */
export function validateConfigShape(input: unknown, shape: unknown, path: string, partial = false): void {
  if (configRecord(shape)) {
    if (!configRecord(input)) throw new Error(path + ': ожидался объект');
    for (const key of Object.keys(input)) {
      if (!Object.prototype.hasOwnProperty.call(shape, key)) throw new Error(path + '.' + key + ': неизвестное поле');
    }
    for (const [key, value] of Object.entries(shape)) {
      if (partial && !Object.prototype.hasOwnProperty.call(input, key)) continue;
      if (!Object.prototype.hasOwnProperty.call(input, key)) throw new Error(path + '.' + key + ': обязательное поле отсутствует');
      validateConfigShape(input[key], value, path + '.' + key, partial);
    }
    return;
  }
  if (Array.isArray(shape)) {
    if (!Array.isArray(input) || input.length !== shape.length) {
      throw new Error(path + ': неверная длина массива');
    }
    shape.forEach((value, i) => validateConfigShape(input[i], value, path + '.' + i));
    return;
  }
  if (typeof input !== typeof shape || (typeof input === 'number' && !Number.isFinite(input))) {
    throw new Error(path + ': ожидалось значение типа ' + typeof shape);
  }
}

export function configRange(value: number, min: number, max: number, path: string): void {
  if (!(value >= min && value <= max)) {
    throw new Error(path + ': допустимый диапазон [' + min + ', ' + max + ']');
  }
}

export function configColor(value: string, path: string): void {
  if (!/^#[\da-f]{6}$/i.test(value)) throw new Error(path + ': ожидался цвет в формате #RRGGBB');
}
