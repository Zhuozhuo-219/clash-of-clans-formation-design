const tabs = [...document.querySelectorAll('.workbench-tabs [role="tab"]')];
const layoutActions = document.querySelector('#layout-actions');
const mark = document.querySelector('#town-hall-mark');
const subtitle = document.querySelector('#workbench-subtitle');
const layoutSubtitle = subtitle.textContent;
let skeletonPanel;

function activateTab(tab) {
  for (const candidate of tabs) {
    const selected = candidate === tab;
    candidate.setAttribute('aria-selected', String(selected));
    candidate.tabIndex = selected ? 0 : -1;
    document.getElementById(candidate.getAttribute('aria-controls')).hidden = !selected;
  }
  const isSkeleton = tab.id === 'skeleton-tab';
  layoutActions.hidden = isSkeleton;
  mark.textContent = isSkeleton ? '19' : '18';
  subtitle.textContent = isSkeleton ? '44 × 44 ｜ TH19 城墙骨架 v0.1' : layoutSubtitle;
  if (isSkeleton && !skeletonPanel) {
    skeletonPanel = import('./skeleton-panel.mjs').then(module => module.initSkeletonPanel()).catch(() => {
      document.querySelector('#skeleton-feedback').textContent = '骨架面板加载失败。请通过本地静态服务器打开页面后重试。';
      skeletonPanel = undefined;
    });
  }
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => activateTab(tab));
  tab.addEventListener('keydown', event => {
    const target = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    tabs[target].focus();
    activateTab(tabs[target]);
  });
}
