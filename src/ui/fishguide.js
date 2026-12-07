// Fish guide tab (Spearfishing mode). Placeholder until the filterable guide is built.
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function createFishGuidePanel() {
  const panel = el('section', 'tab-panel fishguide');
  panel.dataset.tab = 'fish';
  panel.hidden = true;
  const inner = el('div', 'plan-inner');
  inner.append(
    el('h1', 'plan-heading', 'Fish guide'),
    el('p', 'cond-ok', 'Coming soon: a filterable list of the fish you are likely to see, with size and bag limits.'),
  );
  panel.append(inner);
  document.body.append(panel);
  return { panel };
}
