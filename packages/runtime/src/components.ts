// Authored steps remain in document flow without generated tour bars.
// Clicking or pressing Enter/Space on a step highlights its targets in the figure.
import { DOM } from '../../core/src/compiler/dom-contract.ts';
import { figureMarks, markState, updateMarks, words } from './marks.ts';

const A = DOM.attr;

function setStepActive(section: HTMLElement, step: HTMLElement | undefined): void {
  const st = figureMarks(section);
  if (!st) return;
  for (const item of Array.from(section.querySelectorAll<HTMLElement>('li.vs-step'))) {
    const active = item === step;
    item.classList.toggle('vs-step-active', active);
    if (active) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
    const label = item.querySelector<HTMLElement>(':scope > .vs-step-label');
    if (label) label.setAttribute('aria-pressed', String(active));
  }
  st.step = step ? { targets: new Set(words(step.getAttribute(A.stepTargets))), section } : undefined;
  updateMarks();
}

function initSteps(): void {
  for (const section of Array.from(document.querySelectorAll<HTMLElement>('section.vs-steps'))) {
    for (const step of Array.from(section.querySelectorAll<HTMLElement>(`li.vs-step[${A.stepTargets}]`))) {
      const label = step.querySelector<HTMLElement>(':scope > .vs-step-label');
      if (label) {
        label.tabIndex = 0;
        label.setAttribute('role', 'button');
        label.setAttribute('aria-pressed', 'false');
      }
      const toggle = () => setStepActive(section, step.classList.contains('vs-step-active') ? undefined : step);
      step.addEventListener('click', (e) => {
        if (e.target instanceof Element && e.target.closest('a, button')) return;
        toggle();
      });
      label?.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        toggle();
      });
    }
  }
}

export function clearActiveSteps(): boolean {
  let cleared = false;
  for (const st of markState.figures.values()) {
    if (!st.step) continue;
    setStepActive(st.step.section, undefined);
    cleared = true;
  }
  return cleared;
}

function initTreeDefaults(): void {
  const expand = document.getElementById(DOM.buttons.expand);
  if (!expand) return;
  expand.addEventListener('click', () => {
    if (expand.getAttribute('aria-pressed') === 'true') return;
    for (const d of Array.from(document.querySelectorAll<HTMLDetailsElement>('details.vs-tree-open'))) d.open = true;
  });
}

export function initComponents(): void {
  initSteps();
  initTreeDefaults();
}
