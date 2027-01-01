/** Регрессии экранов клиента, общих настроек и камеры в отдельном профиле Chromium. */
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

export async function checkGameUI({ origin, call, evaluate, waitFor, peer }) {
  const wait = expression => waitFor(() => evaluate(expression), expression);
  const click = async selector => {
    const target = `document.querySelector(${JSON.stringify(selector)})`;
    await wait(`!!${target}`);
    await evaluate(`${target}.click()`);
  };
  const button = async (label, run = evaluate) => {
    const target = `[...document.querySelectorAll('button')].find(b => b.innerText.trim() === ${JSON.stringify(label)} && !b.disabled)`;
    await waitFor(() => run(`!!${target}`), label);
    await run(`${target}.click()`);
  };
  const key = async (key,code,windowsVirtualKeyCode) => {
    for (const type of ['keyDown','keyUp']) await call('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode});
    await delay(120);
  };
  const escape = () => key('Escape','Escape',27);
  const deck = () => key('d','KeyD',68);
  const viewport = async (width,height) => {
    await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  };
  const closed = () => wait('!document.querySelector("dialog[open]")');
  const dialogTitle = title => `[...document.querySelectorAll('dialog[open] h2')].at(-1)?.textContent === ${JSON.stringify(title)}`;
  const settingsControls = `[...document.querySelectorAll('dialog[open]:last-of-type > [class*=modalLayout] :is(label, button)')].map(el => el.textContent.trim())`;
  const gameSet = `[...document.querySelectorAll('fieldset')].find(field => field.querySelector('legend')?.textContent === 'Игровой набор')`;
  const gameSetLayout = `(() => {
    const field = ${gameSet};
    const base = field.querySelector('input[aria-label="Базовая игра"]');
    const farmers = field.querySelector('input[aria-label="Фермеры и поля"]');
    const options = field.nextElementSibling;
    const clocks = options.nextElementSibling;
    const box = field.getBoundingClientRect();
    return base.checked && base.disabled && field.querySelector('input') === base && !farmers.checked &&
      clocks.querySelector('legend')?.textContent.trim() === 'Контроль времени' &&
      options.querySelector('legend')?.textContent.trim() === 'Параметры партии' &&
      [clocks, options].every(group => group.getBoundingClientRect().width === box.width &&
        group.scrollWidth <= group.clientWidth) &&
      box.left >= 0 && box.right <= innerWidth &&
      farmers.closest('label').getBoundingClientRect().height >= 44;
  })()`;
  const checkHighlightsDisclosure = async () => {
    const farmers = 'input[aria-label="Фермеры и поля"]';
    const highlights = 'input[aria-label="Подсветка занятых полей"]';
    const details = `[...document.querySelectorAll('fieldset button')].find(button => button.textContent.trim() === 'Подсветка занятых полей')`;
    const description = `document.getElementById(${details}.getAttribute('aria-controls'))`;
    await click(farmers);
    await wait(`!!(${details}) && ${description}.hidden && document.querySelector('${highlights}').checked`);
    assert.ok(await evaluate(`(() => {
      const option = ${details};
      const parent = [...option.closest('fieldset').querySelectorAll('button')]
        .find(button => button.textContent.trim() === 'Фермеры и поля');
      const offset = option.querySelector('span').getBoundingClientRect().left - parent.querySelector('span').getBoundingClientRect().left;
      const branch = getComputedStyle(option.parentElement, '::before');
      return offset >= 16 && branch.borderInlineStartWidth === '1px' &&
        getComputedStyle(option).color === getComputedStyle(parent).color &&
        getComputedStyle(option).color !== getComputedStyle(${description}).color &&
        option.closest('fieldset').scrollWidth <= option.closest('fieldset').clientWidth &&
        document.querySelector('${highlights}').getBoundingClientRect().left === document.querySelector('${farmers}').getBoundingClientRect().left;
    })()`), 'Вложенная подсветка полей связана со строкой фермеров');
    await button('Подсветка занятых полей');
    await wait(`!${description}.hidden && document.querySelector('${highlights}').checked`);
    await button('Фермеры и поля');
    assert.ok(await evaluate(`(() => {
      const optionRow = ${details}.parentElement;
      const parent = [...optionRow.closest('fieldset').querySelectorAll('button')]
        .find(button => button.textContent.trim() === 'Фермеры и поля');
      const description = document.getElementById(parent.getAttribute('aria-controls'));
      const upper = getComputedStyle(description, '::before');
      const lower = getComputedStyle(optionRow, '::before');
      const upperRect = description.getBoundingClientRect();
      const lowerRect = optionRow.getBoundingClientRect();
      const upperX = upperRect.left + parseFloat(upper.left);
      const lowerX = lowerRect.left + parseFloat(lower.left);
      return !description.hidden && upper.borderLeftWidth === '1px' &&
        Math.abs(upperX - lowerX) < 0.5 &&
        upperRect.bottom - parseFloat(upper.bottom) >= lowerRect.top + parseFloat(lower.top);
    })()`), 'Линия до вложенной настройки непрерывна при раскрытом описании');
    await button('Фермеры и поля');
    await click(highlights);
    await wait(`!${description}.hidden && !document.querySelector('${highlights}').checked`);
    await button('Подсветка занятых полей');
    await wait(`${description}.hidden && !document.querySelector('${highlights}').checked`);
    await click(highlights);
    await click(farmers);
    await wait(`!document.querySelector('${highlights}')`);
  };
  const checkSessionSettings = async () => {
    for (const label of ['Показывать мёртвые клетки', 'Просмотр колоды']) {
      const option = `[...document.querySelectorAll('fieldset button')].find(button => button.textContent.trim() === '${label}')`;
      const input = `input[aria-label="${label}"]`;
      const description = `document.getElementById(${option}.getAttribute('aria-controls'))`;
      assert.ok(await evaluate(`${option}.querySelectorAll('svg').length === 2 && ${description}.hidden`));
      await button(label);
      await wait(`!${description}.hidden && document.querySelector('${input}').checked`);
      await click(input);
      await wait(`!${description}.hidden && !document.querySelector('${input}').checked`);
      await click(input);
      await button(label);
      await wait(`${description}.hidden && document.querySelector('${input}').checked`);
    }
  };
  const checkTimeControls = async (local) => {
    const clocks = `(${gameSet}).nextElementSibling.nextElementSibling`;
    const toggle = 'input[aria-label="Ограничить время"]';
    const presets = `${clocks}.querySelectorAll('button')`;
    const standardPreset = `Array.from(${presets}).find(button => button.querySelector('small')?.textContent === '5+5')`;
    assert.ok(await evaluate(`${presets}.length === 4 && Boolean(${clocks}.querySelector('legend ${toggle}')) === ${local}`));
    if (local) {
      await click(toggle);
      await wait(`${presets}.length === 0`);
      await click(toggle);
      await wait(`${presets}.length === 4`);
    }
    await evaluate(`${standardPreset}.click()`);
    await button('Свой');
    await wait(`${clocks}.querySelectorAll('input[type="range"]').length === 2`);
    assert.deepEqual(await evaluate(`Array.from(${clocks}.querySelectorAll('label > span > strong'), value => value.textContent)`),
      ['5 мин', '+5 с']);
    await evaluate(`${standardPreset}.click()`);
    await wait(`!${clocks}.querySelector('input[type="range"]')`);
    assert.equal(await evaluate(`${clocks}.querySelector('[aria-live="polite"]').textContent`), '5 мин на игрока · +5 с за ход');
    assert.ok(await evaluate(`(() => {
      const buttons = [...${presets}];
      return buttons[0].getBoundingClientRect().top === buttons[1].getBoundingClientRect().top &&
        (buttons[2].getBoundingClientRect().top > buttons[0].getBoundingClientRect().top) === ${local};
    })()`), 'Пресеты укладываются в две колонки на узком экране и в одну строку на широком');
  };
  // Запоминаем только реально запущенные HTML5-дорожки, оставляя декодирование и воспроизведение браузеру.
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `{
    window.audioTracks = new Map();
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      const file = (this.currentSrc || this.src).split('/').pop();
      if (file?.endsWith('.mp3')) audioTracks.set(file, this);
      return play.apply(this, args);
    };
  }` });
  await call('Page.bringToFront');
  await call('Page.navigate',{url:origin});
  await wait(`!!document.querySelector('[aria-label="Профиль игрока"]')`);
  await evaluate('document.fonts.ready.then(() => true)');
  for (const [width, height] of [[320,568], [390,844], [568,320], [768,1024], [1440,900]]) {
    await viewport(width, height);
    assert.ok(await evaluate(`(() => {
      const community = document.querySelector('nav[aria-label="Сообщество"]');
      return [...community.children].every(control => {
        const label = document.createRange();
        label.selectNodeContents(control);
        label.setStartAfter(control.querySelector('svg'));
        const bounds = control.getBoundingClientRect();
        const text = label.getBoundingClientRect();
        return label.getClientRects().length === 1 && text.width > 0 && text.right <= bounds.right &&
          bounds.left >= 0 && bounds.right <= innerWidth;
      });
    })()`), 'Подписи сообщества ' + width + '×' + height);
  }
  await viewport(320,568);
  assert.equal(await evaluate('audioTracks.size'), 0, 'Музыка ожидает жест пользователя');
  await key('Tab', 'Tab', 9);
  await wait(`['hearth.mp3', 'orchard.mp3'].every(file => audioTracks.get(file)?.currentTime > 0)`);
  await click('[aria-label="Настройки"]');
  await wait('document.querySelectorAll("dialog input[type=range]").length === 4');
  await evaluate(`[...document.querySelectorAll('dialog label')].find(label => label.textContent.includes('Музыка')).querySelector('input').focus()`);
  await key('ArrowRight', 'ArrowRight', 39);
  assert.equal(await evaluate(`JSON.parse(localStorage.getItem('fiefdom.audio.v1')).music`), 0.35);
  await click('dialog [role="switch"]');
  await wait(`audioTracks.get('hearth.mp3').muted && audioTracks.get('orchard.mp3').muted`);
  await click('dialog [role="switch"]');
  const effects = `document.querySelector('dialog [role=group][aria-label=Звук] label:last-child input')`;
  await evaluate(`import('/src/audio/audioManager.ts').then(({audioManager})=>{
    window.tilePreviews=0;
    const play=audioManager.playSfx.bind(audioManager);
    audioManager.playSfx=(sound)=>{if(sound==='tile_place') window.tilePreviews++; play(sound);};
  })`);
  await evaluate(`${effects}.focus()`);
  await key('ArrowLeft', 'ArrowLeft', 37);
  await wait('tilePreviews===1');
  const slider = await evaluate(`(() => {
    const {x,y,width,height}=${effects}.getBoundingClientRect();
    return {start:x+20,end:x+width-36,y:y+height/2};
  })()`);
  await call('Input.dispatchMouseEvent', {type:'mousePressed',x:slider.start,y:slider.y,button:'left',buttons:1,clickCount:1});
  await call('Input.dispatchMouseEvent', {type:'mouseMoved',x:slider.end,y:slider.y,button:'left',buttons:1});
  assert.equal(await evaluate('tilePreviews'),1);
  await call('Input.dispatchMouseEvent', {type:'mouseReleased',x:slider.end,y:slider.y,button:'left',buttons:0,clickCount:1});
  await wait('tilePreviews===2');
  await call('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{x:slider.end,y:slider.y}]});
  await call('Input.dispatchTouchEvent', {type:'touchMove',touchPoints:[{x:slider.start,y:slider.y}]});
  assert.equal(await evaluate('tilePreviews'),2);
  await call('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
  await wait('tilePreviews===3');
  const mainSettings = await evaluate(settingsControls);
  const aoToggle = `[...document.querySelectorAll('dialog[open] [aria-label="Графика"] label')].find(label =>
    label.textContent.trim() === 'Контактное затенение (AO)').querySelector('input')`;
  assert.equal(await evaluate(`${aoToggle}.checked`), false);
  await evaluate(`${aoToggle}.click()`);
  assert.equal(await evaluate(`JSON.parse(localStorage.getItem('fiefdom.graphics.v1')).ambientOcclusion`), true);
  await evaluate(`${aoToggle}.click()`);
  const motionToggle = `[...document.querySelectorAll('dialog[open] label')].find(label =>
    label.textContent.trim() === 'Уменьшить движение интерфейса').querySelector('input')`;
  await evaluate(`${motionToggle}.click()`);
  assert.ok(await evaluate(`document.documentElement.hasAttribute('data-reduce-ui')`));
  await escape();
  await closed();
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Как играть?').focus()`);
  await button('Как играть?');
  await wait(dialogTitle('Как играть?'));
  await wait('document.querySelector("dialog[open] ol strong")?.textContent === "Примерьте тайл."');
  await button('Далее · Миплы');
  await wait('document.querySelector("dialog button[aria-pressed=true]").textContent === "Миплы"');
  await wait('Array.from(document.querySelectorAll("dialog[open] p strong")).some(text => text.textContent === "7 миплов")');
  await button('Очки');
  await wait('Array.from(document.querySelectorAll("dialog[open] strong")).some(text => text.textContent === "8 очков")');
  for (const [width, height] of [[320,568], [568,320], [1440,900]]) {
    await viewport(width, height);
    assert.ok(await evaluate(`(() => {
      const dialog = document.querySelector('dialog[open]');
      const body = dialog.querySelector('[class*=modalBody]');
      const header = dialog.querySelector('[class*=modalHeader]');
      const footer = dialog.querySelector('footer');
      const top = header.getBoundingClientRect().top;
      const bottom = footer.getBoundingClientRect().bottom;
      body.scrollTop = body.scrollHeight;
      const area = body.getBoundingClientRect();
      const fits = area.height > 0 && body.scrollWidth <= body.clientWidth &&
        header.getBoundingClientRect().bottom <= area.top && area.bottom <= footer.getBoundingClientRect().top &&
        top === header.getBoundingClientRect().top && bottom === footer.getBoundingClientRect().bottom &&
        dialog.scrollTop === 0;
      return fits && (innerWidth > 800 || body.scrollTop > 0);
    })()`), `Прокрутка правил ${width}×${height}`);
  }
  await viewport(568, 320);
  await button('Миплы');
  await wait('document.querySelector("dialog button[aria-pressed=true]").textContent === "Миплы"');
  assert.equal(await evaluate('document.querySelector("dialog[open] [class*=modalBody]").scrollTop'), 0);
  await viewport(1440, 900);
  await escape();
  await closed();
  assert.equal(await evaluate('document.activeElement.textContent.trim()'),'Как играть?');
  await wait(`!audioTracks.get('hearth.mp3').muted && !audioTracks.get('orchard.mp3').muted`);
  // В headless Chromium состояние скрытости эмулируется отдельно от фокуса вкладки.
  await evaluate(`Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));`);
  await wait(`audioTracks.get('hearth.mp3').paused && audioTracks.get('orchard.mp3').paused`);
  const ambientPosition = await evaluate(`audioTracks.get('orchard.mp3').currentTime`);
  await evaluate(`delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));`);
  await wait(`audioTracks.get('orchard.mp3').currentTime > ${ambientPosition} && !audioTracks.get('hearth.mp3').paused`);
  await click('[aria-label="Профиль игрока"]');
  await wait('document.querySelectorAll("dialog button[aria-pressed]").length === 5');
  await escape();
  await closed();
  await button('Сетевая игра');
  await button('Создать комнату');
  for (const width of [320, 390, 768, 1440]) {
    await viewport(width, 720);
    assert.ok(await evaluate(gameSetLayout), `Игровой набор в форме создания комнаты при ${width}px`);
  }
  await checkHighlightsDisclosure();
  await checkTimeControls(false);
  await checkSessionSettings();
  await button('Создать');
  await wait('!!document.querySelector("[data-screen=waiting]")');
  await evaluate(`import('/src/state/useToastStore.ts').then(({toast})=>{
    toast.info('Проверка 1'); toast.warning('Проверка 2');
  })`);
  await wait('!!document.querySelector("[data-notices] [role=region]")');
  assert.ok(await evaluate(`document.querySelector('[data-notices]').getBoundingClientRect().bottom
    <=document.querySelector('[class*=roomContent]').getBoundingClientRect().top`));
  await peer.call('Page.navigate', { url: origin });
  await button('Сетевая игра', peer.evaluate);
  await waitFor(() => peer.evaluate('!!document.querySelector("li button:enabled")'), 'Публичная комната');
  await peer.evaluate('document.querySelector("li button:enabled").click()');
  await button('Готов', peer.evaluate);
  await wait('document.body.innerText.includes("2/5")');
  await button('Готов');
  await wait(`[...document.querySelectorAll("button")].some(b=>b.innerText.trim()==="Начать игру" && !b.disabled)`);
  await click('[aria-label^="Исключить"]');
  await button('Отмена');
  await closed();
  await button('Покинуть комнату', peer.evaluate);
  await button('Выйти', peer.evaluate);
  await wait('document.body.innerText.includes("1/5")');
  await button('Покинуть комнату');
  await click('dialog footer button:last-child');
  await button('Сетевая игра');
  await button('Создать комнату');
  await click('label input[type=checkbox]');
  await button('Создать');
  await wait('document.body.innerText.includes("Приватная")');
  await button('Покинуть комнату');
  await click('dialog footer button:last-child');
  await button('Локальная игра');
  for(let n=2;n<=5;n++){
    if(n>2) await button('Добавить игрока');
    await wait(`document.querySelectorAll('[aria-label^="Цвет игрока"]').length === ${n}`);
    for(const [w,h] of [[320,568],[844,390],[820,980],[1440,900]]){
      await viewport(w,h);
      assert.ok(await evaluate(`(() => {
        const area=document.querySelector('[class*=localContent]');
        const start=area.nextElementSibling.getBoundingClientRect();
        area.scrollTop=area.scrollHeight;
        const settings=[...area.querySelectorAll('fieldset')].at(-1).getBoundingClientRect();
        return area.clientHeight>0 && area.getBoundingClientRect().bottom<=start.top &&
          settings.bottom<=start.top && start.bottom<=innerHeight && ${gameSetLayout};
      })()`),`Лобби ${w}, игроков ${n}`);
    }
  }
  await viewport(320, 568);
  await checkHighlightsDisclosure();
  await checkTimeControls(true);
  await checkSessionSettings();
  await viewport(1440, 900);
  await click('[aria-label^="Цвет игрока"]');
  await wait('document.querySelectorAll("dialog button:disabled").length===4');
  await escape();
  await closed();
  await button('Начать игру');
  await wait('document.body.innerText.includes("Выберите место")');
  await wait(`audioTracks.get('meadows.mp3')?.currentTime > 0 && !audioTracks.get('orchard.mp3').paused`);
  await wait(`audioTracks.get('hearth.mp3').paused && audioTracks.get('meadows.mp3').volume > 0.27`);
  await viewport(320,568);
  assert.equal(await evaluate(`document.querySelector('[aria-label="Настройки звука"]') === null`), true);
  await evaluate(`document.querySelector('[aria-label="Меню партии"]').focus()`);
  await click('[aria-label="Меню партии"]');
  await wait(dialogTitle('Меню партии'));
  await evaluate(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Настройки').focus()`);
  await button('Настройки');
  await wait(dialogTitle('Настройки'));
  assert.deepEqual(await evaluate(settingsControls), mainSettings);
  assert.equal(await evaluate(`${aoToggle}.checked`), false);
  await evaluate(`${aoToggle}.click()`);
  assert.equal(await evaluate(`JSON.parse(localStorage.getItem('fiefdom.graphics.v1')).ambientOcclusion`), true);
  await evaluate(`${aoToggle}.click()`);
  assert.equal(await evaluate(`${motionToggle}.checked`), true);
  await evaluate(`${motionToggle}.click()`);
  assert.equal(await evaluate(`document.documentElement.hasAttribute('data-reduce-ui')`), false);
  for (const [width, height] of [[320,568], [390,844], [844,390], [768,1024], [1440,900]]) {
    await viewport(width, height);
    assert.ok(await evaluate(`(() => {
      const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
      const bounds = dialog.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight
        && dialog.scrollWidth <= dialog.clientWidth;
    })()`), 'Компоновка настроек ' + width + '×' + height);
  }
  await key('v', 'KeyV', 86);
  await deck();
  await wait(dialogTitle('Настройки'));
  assert.equal(await evaluate(`document.querySelectorAll('dialog[open]').length`), 2);
  assert.equal(await evaluate(`document.querySelector('[aria-label="Тактический вид"]').getAttribute('aria-pressed')`), 'false');
  await escape();
  await wait(dialogTitle('Меню партии'));
  assert.equal(await evaluate('document.activeElement.textContent.trim()'), 'Настройки');
  await escape();
  await closed();
  assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'), 'Меню партии');
  console.log('Audio UI checks passed');
  // Тестовый профиль временный. Крайние состояния задаются только в памяти этой вкладки.
  await evaluate(`import('/src/state/useGameStore.ts').then(({useGameStore})=>{
    window.uiStore=useGameStore;
    const players=uiStore.getState().players.map((player,i)=>({...player,name:'Александр-Максимил'+i,score:125}));
    uiStore.setState({players});
  })`);
  await evaluate('document.fonts.ready.then(()=>true)');
  for (const width of [320,390,540,581,768,900,901,960,1024,1139,1140,1440]){
    await viewport(width,720);
    assert.ok(await evaluate(`(() => {
      const clocks=[...document.querySelectorAll('[class*=playerClock]')];
      return clocks.length===5 && clocks.every(el=>el.clientWidth>=el.scrollWidth && el.clientWidth>0)
        && document.querySelectorAll('[title="Запас юнитов"]').length===5;
    })()`),`Обрезан таймер или запас юнитов при ${width}px`);
    if (width === 320 || width === 1440) {
      const opponent = 'button[aria-label^="Статистика · Александр-Максимил1"]';
      const { x, y } = await evaluate(`(() => {
        const rect = document.querySelector(${JSON.stringify(opponent)}).getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      })()`);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      }
      await wait('!!document.querySelector("dialog[open]")');
      assert.deepEqual(await evaluate(`(() => {
        const dialog = document.querySelector('dialog[open]');
        const units = dialog.querySelector('section:has(h4[id$="-units"])');
        return {
          rows: [...units.querySelectorAll('dt,dd')].map(entry => entry.textContent),
          noHorizontalScroll: [...dialog.querySelectorAll('dl,h3')].every(element => element.scrollWidth <= element.clientWidth),
        };
      })()`), { rows: ['Миплы', '7 / 7'], noHorizontalScroll: true });
      await escape();
      await closed();
      assert.equal(await evaluate(`document.activeElement.matches(${JSON.stringify(opponent)})`), true);
    }
  }
  const tactical = 'button[aria-label="Тактический вид"]';
  const pressed = value => 'document.querySelector(' + JSON.stringify(tactical) +
    ').getAttribute("aria-pressed") === ' + JSON.stringify(value);
  await waitFor(() => evaluate(pressed('false')), 'Начальный профиль камеры');
  await key('v', 'KeyV', 86);
  await wait(pressed('true'));
  await key('Home', 'Home', 36);
  await wait(pressed('true'));
  await evaluate('uiStore.setState({currentTurn:1})');
  await wait(pressed('true'));
  await evaluate('uiStore.setState({currentTurn:0})');
  for (const [width, height] of [[320,568], [390,844], [568,320], [667,375], [844,390], [768,1024], [1440,900]]) {
    await viewport(width, height);
    assert.ok(await evaluate(`(() => {
      const group = document.querySelector('[role=group][aria-label=Камера]');
      const buttons = [...group.querySelectorAll('button')];
      const obstacles = [...document.querySelectorAll('[aria-label="Действия хода"], [class*=playerCard], [class*=topRow]')]
        .map(el => el.getBoundingClientRect());
      return buttons.length === 2 && buttons.every(button => {
        const r = button.getBoundingClientRect();
        return r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight &&
          obstacles.every(o => r.right <= o.left || r.left >= o.right || r.bottom <= o.top || r.top >= o.bottom);
      });
    })()`), 'Компоновка камеры ' + width + '×' + height);
  }
  await click(tactical);
  await wait(pressed('false'));
  await key('F1', 'F1', 112);
  await wait('document.querySelector("dialog[open]")?.innerText.includes("Показать всю карту")');
  await key('v', 'KeyV', 86);
  await wait(pressed('false'));
  await escape();
  await closed();
  await viewport(320,568);
  await evaluate('uiStore.setState({timedOutPlayerIds:[uiStore.getState().players[1].id]})');
  await wait('document.body.innerText.includes("Наблюдает")');
  assert.equal(await evaluate(`document.querySelectorAll('[title="Запас юнитов"]').length`),5);
  await deck();
  await wait('document.body.innerText.includes("Осталось тайлов")');
  await evaluate("uiStore.setState({isReconnectingToRoom:true})");
  await wait('!!document.querySelector("dialog[data-recovery][open]")');
  await escape();
  await deck();
  assert.equal(await evaluate('document.querySelectorAll("dialog[open]").length'),2);
  await evaluate(`import('/src/state/useToastStore.ts').then(({toast})=>toast.error('Тест ошибки'))`);
  await wait('!!document.querySelector("dialog[data-recovery] [role=alert]")');
  await evaluate("uiStore.setState({isReconnectingToRoom:false})");
  await wait('document.querySelectorAll("dialog[open]").length===1');
  await evaluate("uiStore.setState({phase:'endTurn'})");
  await deck();
  await closed();
  assert.ok(await evaluate(`document.querySelector('[aria-label^="Колода"]').disabled`));
  await evaluate("uiStore.setState({phase:'placeTile',isReconnectingToRoom:true})");
  await wait('!!document.querySelector("dialog[data-recovery][open]")');
  await deck();
  await key('F1','F1',112);
  await escape();
  assert.ok(await evaluate(`document.querySelectorAll("dialog[open]").length===1 && !!document.querySelector("dialog[data-recovery][open]")`));
  await evaluate('uiStore.setState({isReconnectingToRoom:false})');
  await closed();
  await click('[aria-label="Меню партии"]');
  await evaluate(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Как играть?').focus()`);
  await button('Как играть?');
  await wait(dialogTitle('Как играть?'));
  await key('v', 'KeyV', 86);
  await deck();
  await wait(pressed('false'));
  await evaluate('uiStore.setState({isReconnectingToRoom:true})');
  await wait('!!document.querySelector("dialog[data-recovery][open]")');
  await escape();
  assert.equal(await evaluate('document.querySelectorAll("dialog[open]").length'),3);
  await evaluate('uiStore.setState({isReconnectingToRoom:false})');
  await wait('document.querySelectorAll("dialog[open]").length===2');
  await escape();
  await wait(dialogTitle('Меню партии'));
  assert.equal(await evaluate('document.activeElement.textContent.trim()'),'Как играть?');
  await button('Выйти из игры');
  await escape();
  await wait('document.body.innerText.includes("Время партии")');
  await escape();
  await closed();
  await evaluate(`import('/src/state/useToastStore.ts').then(({toast})=>toast.warning('Предупреждение', {duration:0}))`);
  await evaluate('uiStore.getState().debugForceEndGame()');
  await wait('document.body.innerText.includes("Ничья")');
  assert.ok(await evaluate('document.querySelector("[class*=leader]").clientHeight<100'));
  await wait('!!document.querySelector("[data-notices] [role=region]")');
  assert.ok(await evaluate(`document.querySelector('[data-notices]').getBoundingClientRect().bottom
    <=document.querySelector('[title^="Свернуть"]').getBoundingClientRect().top`));
  await click('[title^="Свернуть"]');
  await wait(`document.activeElement.title.startsWith("Развернуть")`);
  await click('[title^="Развернуть"]');
  await wait(`document.activeElement.title.startsWith("Свернуть")`);
}
