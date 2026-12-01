const paths = {
  send: 'M22 2 9 15m13-13-7 20-6-7-7-6 20-7Z',
  'cloud-upload': 'M12 16V9m-3 3 3-3 3 3M7 17a5 5 0 1 1 1.2-9.9A6 6 0 0 1 19 10a3.5 3.5 0 0 1 0 7h-3',
  'bar-chart-3': 'M3 3v18h18M8 16v-4m5 4V8m5 8v-6',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20m-10-10c5 5 5 15 0 20-5-5-5-15 0-20Z',
  sparkles: 'M9 2c0 5-2 7-7 7 5 0 7 2 7 7 0-5 2-7 7-7-5 0-7-2-7-7Zm9 11c0 3-1 4-4 4 3 0 4 1 4 4 0-3 1-4 4-4-3 0-4-1-4-4Zm1-11v5m-2.5-2.5h5',
  'file-text': 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8m-8 4h8',
  link: 'M10 13a5 5 0 0 0 7 .3l3-3a5 5 0 0 0-7-7l-2 2m3 5.7a5 5 0 0 0-7-.3l-3 3a5 5 0 0 0 7 7l2-2',
  settings: 'm9 3 .6 2.2 1.1.5 2-.9 2 2-.9 2 .5 1.1 2.2.6v3l-2.2.6-.5 1.1.9 2-2 2-2-.9-1.1.5L9 21H6l-.6-2.2-1.1-.5-2 .9-2-2 .9-2-.5-1.1L0 13.5v-3l1.7-.6.5-1.1-.9-2 2-2 2 .9 1.1-.5L7 3Zm1 9a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
  'chevron-right': 'm9 18 6-6-6-6',
  'arrow-left': 'm12 19-7-7 7-7M5 12h14',
  'refresh-cw': 'M20 7v5h-5M4 17v-5h5m-4.5-2a8 8 0 0 1 13-4.5L20 8M4 16l2.5 2.5A8 8 0 0 0 19.5 14',
  x: 'm18 6-12 12M6 6l12 12',
  check: 'm5 12 4 4L19 6',
  'check-circle-2': 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM8 12l3 3 5-6',
  'arrow-right': 'm12 5 7 7-7 7M5 12h14',
  plus: 'M12 5v14M5 12h14',
  'trash-2': 'M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7',
  'external-link': 'M14 3h7v7m0-7L10 14m11-1v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6',
  'pencil': 'M16 4 20 8M4 20l5-1 12-12a2.8 2.8 0 0 0-4-4L5 15l-1 5Z',
  'shield-check': 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Zm-3-10 2 2 4-4',
  'alert-triangle': 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0ZM12 9v4m0 4h.01',
  'arrow-up-circle': 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-10 4V8m-4 4 4-4 4 4',
  'file-code': 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6m-10 5-2 2 2 2m4-4 2 2-2 2',
  'git-pull-request': 'M18 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7-3h3a2 2 0 0 1 2 2v7M6 9v12',
  tag: 'M12 2H2v10l9.3 9.3a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4L12 2ZM7 7h.01',
};

export function setDemoIcon(element, name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  for (const [key, value] of Object.entries({
    viewBox: '0 0 24 24', width: '18', height: '18', fill: 'none',
    stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round',
    'stroke-linejoin': 'round', 'aria-hidden': 'true',
  })) svg.setAttribute(key, value);
  const path = document.createElementNS(namespace, 'path');
  const resolved = name === 'upload-cloud' ? 'cloud-upload' : name;
  path.setAttribute('d', paths[resolved] || 'M5 5h14v14H5Z');
  if (name === 'settings') path.setAttribute('transform', 'translate(3 0)');
  svg.append(path);
  element.replaceChildren(svg);
}
