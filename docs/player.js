const $ = (id) => document.getElementById(id);
const dialog = document.querySelector('dialog');
const web = [
  ['phone', 390, 844, 21.4, 61.2],
  ['tablet', 768, 1024, 10.8, 32.1],
  ['laptop', 1366, 860, 14.4, 60.7],
];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let time = 0,
  playing = false,
  start = 0,
  loop;
function pauseReplay() {
  playing = false;
  cancelAnimationFrame(loop);
  $('play').textContent = time >= 10 ? 'Replay' : 'Play';
  $('play').setAttribute('aria-label', $('play').textContent + ' recording');
}
const platforms = [
  ['android', 1080, 2400, 30, 36, 'Android · Settings'],
  ['laptop', 1366, 860, 14.4, 60.7, 'Web · Playwright'],
  ['ios', 1206, 2622, 36, 36.7, 'iOS · Settings'],
];
let panels = [],
  tour = false;
function show(platformMode) {
  pauseReplay();
  tour = platformMode;
  const devices = tour ? platforms : web;
  document.querySelector('.note p').textContent = tour
    ? 'Select a screen to compare changes from separate runs.'
    : 'Compare one Playwright journey at three web widths.';
  $('stage').classList.toggle('tour', tour);
  $('stage').setAttribute('aria-label', tour ? 'Recorded platform examples' : 'Recorded web journey');
  $('tour').setAttribute('aria-pressed', String(tour));
  $('webDemo').setAttribute('aria-pressed', String(!tour));
  document.querySelector('.kicker').textContent = tour
    ? 'SCREENLAB   /   LIVE UI DEVELOPMENT'
    : 'SCREENLAB   /   WEB   ·   PLAYWRIGHT.DEV';
  document.querySelector('h1').innerHTML = tour
    ? 'Develop with <em>every screen in view.</em>'
    : 'One click. <em>Three screens.</em>';
  $('screens').replaceChildren();
  panels = devices.map(([id, w, h, x, y, caption]) => {
    const button = document.createElement('button');
    button.className = 'device ' + id;
    button.setAttribute('aria-label', 'Compare ' + id + ' screenshots');
    button.innerHTML =
      '<span class="frame"><img width="' +
      w +
      '" height="' +
      h +
      '" src="frames/before-' +
      id +
      '.png" alt=""><img width="' +
      w +
      '" height="' +
      h +
      '" src="frames/after-' +
      id +
      '.png" alt=""><span class="pulse"></span></span><span class="caption">' +
      w +
      ' × ' +
      h +
      '</span>';
    if (caption) button.querySelector('.caption').textContent = caption;
    $('screens').append(button);
    const pulse = button.querySelector('.pulse');
    pulse.style.left = x + '%';
    pulse.style.top = y + '%';
    button.onclick = () => {
      pauseReplay();
      $('name').textContent = id + ' · ' + w + ' × ' + h;
      $('pair').replaceChildren(
        ...['before', 'after'].map((phase) => {
          const fig = document.createElement('figure');
          fig.innerHTML =
            '<figcaption>' +
            phase +
            '</figcaption><img alt="' +
            phase +
            ' on ' +
            id +
            '" src="frames/' +
            phase +
            '-' +
            id +
            '.png">';
          return fig;
        }),
      );
      dialog.showModal();
      dialog.scrollTop = 0;
    };
    return { pulse, next: button.querySelector('img+img') };
  });
  draw(0);
  pauseReplay();
}
const clamp = (x) => Math.min(1, Math.max(0, x));
function draw(seconds) {
  time = seconds;
  const done = time >= 4.8;
  $('scrub').value = Math.round(time * 100);
  $('clock').textContent = '0:' + String(Math.floor(time)).padStart(2, '0') + ' / 0:10';
  $('verb').textContent = done ? 'expect' : 'click';
  $('argument').textContent = done ? '"Installation"' : '"Get started"';
  $('outcome').textContent = done ? '✓ 3 passed' : '3 targets';
  if (tour) {
    $('verb').textContent = done ? 'After' : 'Before';
    $('argument').textContent = done ? 'Updated screens' : 'Starting screens';
    $('outcome').textContent = 'Recorded runs';
  }
  panels.forEach(({ next, pulse }, i) => {
    const hit = clamp((time - 1.4 - i * 0.16) / 1.55);
    pulse.style.opacity = reduced ? 0 : Math.sin(hit * Math.PI);
    pulse.style.transform = 'translate(-50%,-50%) scale(' + (0.45 + hit * 1.5) + ')';
    const t = clamp((time - 3.05 - i * 0.34) / 1.02);
    const progress = reduced ? Number(t > 0.5) : t * t * (3 - 2 * t);
    next.style.clipPath = 'inset(0 0 ' + (1 - progress) * 100 + '% 0)';
  });
}
function play() {
  if (playing) return pauseReplay();
  if (time >= 10) time = 0;
  playing = true;
  start = performance.now() - time * 1000;
  $('play').textContent = 'Pause';
  $('play').setAttribute('aria-label', 'Pause recording');
  function tick(now) {
    draw(Math.min(10, Math.max(0, (now - start) / 1000)));
    if (time >= 10) return pauseReplay();
    loop = requestAnimationFrame(tick);
  }
  loop = requestAnimationFrame(tick);
}
$('play').onclick = play;
$('before').onclick = () => {
  draw(0);
  pauseReplay();
};
$('after').onclick = () => {
  draw(10);
  pauseReplay();
};
$('scrub').oninput = (e) => {
  draw(e.target.value / 100);
  pauseReplay();
};
$('webDemo').onclick = () => {
  show(false);
  if (!reduced) play();
};
$('tour').onclick = () => {
  show(true);
  if (!reduced) play();
};
show(location.hash !== '#web');
if (!reduced) window.addEventListener('load', play);
