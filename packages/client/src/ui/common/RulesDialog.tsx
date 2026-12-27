/** Справка по базовой партии, общая для главного меню и HUD. */
import { Button } from './Button';
import { Modal } from './Modal';
import { useLayoutEffect, useRef, useState } from 'react';
import { Route, Church, Wheat, Castle, ChevronRight } from 'lucide-react';
import css from './Rules.module.css';
import layout from './designSystem.module.css';

const chapters = ['Ход', 'Миплы', 'Очки'];
const regions = [
  {
    Icon: Castle,
    title: 'Город',
    score: '2 за тайл и 2 за щит',
    text: 'Замкните стены без пропусков внутри. В конце партии незавершённый город даёт по 1 очку за тайл и щит.',
  },
  {
    Icon: Route,
    title: 'Дорога',
    score: '1 за тайл',
    text: 'Доведите оба конца до перекрёстка, ворот или монастыря либо замкните петлю. В конце незавершённая дорога стоит столько же.',
  },
  {
    Icon: Church,
    title: 'Монастырь',
    score: 'До 9 очков',
    text: 'Сам монастырь даёт 1 очко, каждый сосед — ещё 1. Для завершения нужны все 8 соседей, включая диагонали.',
  },
  {
    Icon: Wheat,
    title: 'Поле',
    score: '3 за завершённый город',
    text: 'Считается только в конце партии. Каждый завершённый город у границы этого поля учитывается один раз, даже если касается его с нескольких сторон.',
  },
];
export function RulesDialog({ onClose }: { onClose: () => void }) {
  const [step, select] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const rules = root.current;
    rules?.closest(`.${layout.modalBody}`)?.scrollTo(0, 0);
    if (rules?.closest('dialog')?.contains(document.activeElement)) {
      rules.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
    }
  }, [step]);

  const content = (
    <div ref={root} className={css.rules}>
      <div className={css.platforms} role="group" aria-label="Раздел правил">
        {chapters.map((name, j) => (
          <Button key={name} aria-pressed={j === step} onClick={() => select(j)}>
            {name}
          </Button>
        ))}
      </div>
      {step === 0 ? (
        <>
          <p>
            Наберите больше очков, чем соперники. В начале хода ваш тайл появится внизу экрана. Игра подсветит
            подходящие клетки.
          </p>
          <ol>
            <li>
              <b>Примерьте тайл.</b> Нажмите на подсвеченную клетку. Чтобы повернуть тайл, нажмите кнопку
              поворота или клавишу R. Игра проверит, совпадают ли дороги, города и поля по краям.
            </li>
            <li>
              <b>Нажмите «Разместить».</b> До подтверждения можно выбрать другую подсвеченную клетку.
            </li>
            <li>
              <b>Выберите, за что получить очки.</b> Нажмите на отметку на новом тайле и подтвердите выбор
              кнопкой «Поставить». Чтобы сохранить фигурку на следующий ход, нажмите «Пропустить».
              Кнопка «К тайлу» вернёт к выбору клетки.
            </li>
          </ol>
          <div className={css.ruleCard}>
            <b>Плохо видно участок?</b> Включите тактический вид (V). Кнопка «Обзор всей карты» (Home) покажет
            всё поле.
          </div>
        </>
      ) : step === 1 ? (
        <>
          <p>
            В базовой партии у вас <b>7 миплов</b> — фигурок вашего цвета. Рядом с именем виден их запас. За ход можно
            поставить одного мипла на новый тайл.
          </p>
          <div className={css.ruleCard}>
            <b>Почему нет отметки?</b>
            <p>
              Если на этой дороге, в городе или на поле уже есть мипл, игра не предложит занять этот участок.
              Даже если фигурка стоит далеко и принадлежит вам.
            </p>
          </div>
          <p>
            <b>Когда вернётся мипл?</b> Как только город, дорога или монастырь будут завершены, игра начислит
            очки и вернёт фигурку в запас. Неважно, кто положил последний тайл.
          </p>
          <p>
            <b>Стоит ли занимать поле?</b> Мипл останется там до конца партии. Выбирайте поле, рядом с которым
            можно достроить несколько городов.
          </p>
          <p>
            <b>Если участки объединились,</b> очки получит тот, у кого на общем участке больше миплов. При
            равенстве каждый лидер получит полную сумму.
          </p>
        </>
      ) : (
        <>
          <p>
            Следите за счётом рядом с именем игрока. После последнего хода игра добавит очки за поля и
            незавершённые объекты. В «Итогах партии» видно, сколько принесла каждая категория.
          </p>
          <div className={css.regions}>
            {regions.map(({ Icon, title, score, text }) => (
              <div key={title}>
                <b>
                  <Icon aria-hidden="true" />
                  {title}
                </b>
                <strong>{score}</strong>
                <p>{text}</p>
              </div>
            ))}
          </div>
          <div className={css.ruleCard}>
            Город из 3 тайлов с одним щитом приносит <b>8 очков</b> при завершении или <b>4 очка</b>, если
            остался недостроенным.
          </div>
        </>
      )}
    </div>
  );

  return (
    <Modal title="Как играть?" onClose={onClose} actions={
      <Button variant="primary" className={css.gold} onClick={() => (step === 2 ? onClose() : select(step + 1))}>
        {step === 2 ? 'Понятно' : 'Далее · ' + chapters[step + 1]}
        {step !== 2 && <ChevronRight aria-hidden="true" />}
      </Button>
    }>
      {content}
    </Modal>
  );
}
