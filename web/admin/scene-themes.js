// Scene themes (settings.sceneThemes): the look of each scene layout, picked from tiles
// that show the live widget in that theme. Hovering a tile plays a win in it. The value
// keeps a theme per layout, so switching layouts keeps each one's pick.
(() => {
  // Keep in step with THEMES in web/overlay/scenes.js. [id, ru, en]
  const THEMES = {
    fireworks: [['night', 'Ночь', 'Night'], ['gold', 'Золото', 'Gold'], ['neon', 'Неон', 'Neon'], ['frost', 'Мороз', 'Frost'], ['crimson', 'Багрянец', 'Crimson'], ['skin', 'Цвета скина', 'Skin colours']],
    slot: [['ruby', 'Рубин', 'Ruby'], ['emerald', 'Изумруд', 'Emerald'], ['sapphire', 'Сапфир', 'Sapphire'], ['noir', 'Нуар', 'Noir'], ['candy', 'Конфета', 'Candy'], ['skin', 'Цвета скина', 'Skin colours']],
    holo: [['cyan', 'Циан', 'Cyan'], ['emerald', 'Изумруд', 'Emerald'], ['amber', 'Янтарь', 'Amber'], ['violet', 'Фиалка', 'Violet'], ['red', 'Красная тревога', 'Red alert'], ['skin', 'Цвета скина', 'Skin colours']],
    comic: [['classic', 'Классика', 'Classic'], ['pop', 'Поп-арт', 'Pop art'], ['noir', 'Нуар', 'Noir'], ['sky', 'Небо', 'Sky'], ['lime', 'Лайм', 'Lime'], ['skin', 'Цвета скина', 'Skin colours']],
    arcade: [['retro', 'Ретро', 'Retro'], ['gameboy', 'Карманная', 'Handheld'], ['synth', 'Синтвейв', 'Synthwave'], ['amber', 'Янтарный терминал', 'Amber terminal'], ['cga', 'CGA', 'CGA'], ['skin', 'Цвета скина', 'Skin colours']],
    newyear: [['classic', 'Живая ель', 'Fir & fairy lights'], ['gold', 'Золотая мишура', 'Gold tinsel'], ['frost', 'Заснеженная', 'Snowy with icicles'], ['candy', 'Карамельная', 'Candy canes'], ['multi', 'Ретро-лампы', 'Retro bulbs'], ['skin', 'Цвета скина', 'Skin colours']],
    globe: [['night', 'Лунная ночь', 'Moonlit night'], ['dusk', 'Закат', 'Dusk'], ['ebony', 'Чёрное дерево', 'Ebony'], ['day', 'Зимний день', 'Winter day'], ['skin', 'Цвета скина', 'Skin colours']],
    aurora: [['green', 'Зелёное', 'Green'], ['violet', 'Фиолетовое', 'Violet'], ['ice', 'Ледяное', 'Ice'], ['rose', 'Розовое', 'Rose'], ['skin', 'Цвета скина', 'Skin colours']],
  };
  let themes = {};
  let shown = '';
  const lang = () => (window.AdminI18n?.getLang?.() === 'en' ? 2 : 1);
  const ver = () => encodeURIComponent(typeof knownAppVersion !== 'undefined' ? knownAppVersion || '' : '');

  function fill(value) {
    themes = value && typeof value === 'object' ? { ...value } : {};
    mark();
  }
  const read = () => ({ ...themes });

  function tileSettings(layout, theme) {
    return { ...readAppearance(), layout, sceneThemes: { ...themes, [layout]: theme }, alwaysVisible: true, __previewLocal: true };
  }
  function post(frame, msg) {
    try { frame.contentWindow?.postMessage(msg, '*'); } catch { /* still loading */ }
  }
  function push(tile) {
    post(tile.frame, { type: 'widget-preview-settings', settings: tileSettings(tile.layout, tile.theme) });
    if (lastSnap) post(tile.frame, { type: 'widget-preview-state', state: lastSnap.state, view: viewFromSnap(lastSnap) });
  }
  let tiles = [];

  function mark() {
    const box = document.getElementById('sceneThemeGrid');
    if (!box) return;
    const list = THEMES[shown] || [];
    const cur = themes[shown] || list[0]?.[0];
    box.querySelectorAll('.fx-tile').forEach((t) => t.classList.toggle('active', t.dataset.value === cur));
  }

  function render(layout) {
    const panel = document.getElementById('sceneThemeOptions');
    const box = document.getElementById('sceneThemeGrid');
    if (!panel || !box) return;
    const list = THEMES[layout];
    panel.hidden = !list;
    if (!list) { shown = ''; box.innerHTML = ''; tiles = []; return; }
    if (shown === layout && tiles.length) { mark(); return; }
    shown = layout;
    box.innerHTML = '';
    tiles = list.map(([id, ru, en]) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'fx-tile';
      el.dataset.value = id;
      el.innerHTML = `<span class="fx-thumb"><iframe tabindex="-1" aria-hidden="true" loading="lazy"
        src="/overlay/?preview=1&nows=1&still=1&layout=${layout}&v=${ver()}"></iframe></span><span class="fx-name"></span>`;
      el.querySelector('.fx-name').textContent = [, ru, en][lang()];
      const tile = { layout, theme: id, el, frame: el.querySelector('iframe') };
      tile.frame.addEventListener('load', () => { push(tile); setTimeout(() => push(tile), 600); });
      el.addEventListener('mouseenter', () => { push(tile); post(tile.frame, { type: 'widget-preview-demo', action: 'win' }); });
      el.addEventListener('click', () => {
        themes[layout] = id;
        mark();
        pushPreviewSettings();
        window.AdminSceneThemes.onPick?.();
        setTimeout(() => sendPreviewDemo('win'), 150);
      });
      box.appendChild(el);
      return tile;
    });
    mark();
  }

  // A skin was picked: every scene takes its colours (the "skin" theme).
  function useSkin() {
    Object.keys(THEMES).forEach((layout) => { themes[layout] = 'skin'; });
    mark();
  }
  const withSkin = () => Object.fromEntries(Object.keys(THEMES).map((l) => [l, 'skin']));

  function relabel() {
    const list = THEMES[shown] || [];
    tiles.forEach((tile) => {
      const row = list.find((r) => r[0] === tile.theme);
      if (row) tile.el.querySelector('.fx-name').textContent = row[lang()];
    });
    refresh();
  }

  // The look changed (colours, skin, font): the tiles follow it.
  function refresh() { tiles.forEach(push); }

  window.AdminSceneThemes = { fill, read, render, refresh, relabel, useSkin, withSkin, THEMES };
})();
