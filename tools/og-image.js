/* Draws the link-preview image (1200x630) for social shares: icons/og-image.jpg.
   Run in the browser console on the site (it uses the page's Heebo font), e.g. on http://localhost:8779/:
     const s = document.createElement('script'); s.src = 'tools/og-image.js'; document.head.append(s);
   then: window.ogImage().then(url => ...) gives a JPEG data URL. */
window.ogImage = async function () {
  await document.fonts.load('800 80px Heebo'); await document.fonts.load('500 30px Heebo'); await document.fonts.load('700 30px Heebo');
  const W = 1200, H = 630, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  // background, as the site's header
  g.fillStyle = '#0f1a2e'; g.fillRect(0, 0, W, H);
  const glow = (x, y, r, col) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(15,26,46,0)'); g.fillStyle = gr; g.fillRect(0, 0, W, H); };
  glow(240, -60, 620, 'rgba(30,42,90,0.95)'); glow(1080, 0, 520, 'rgba(22,48,90,0.9)');

  // logo, left
  const svg = await (await fetch('icons/logo.svg', { cache: 'reload' })).text();
  const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await img.decode();
  g.drawImage(img, 70, 150, 390, 260);

  // text, right (RTL)
  g.direction = 'rtl'; g.textAlign = 'right'; g.textBaseline = 'alphabetic';
  const R = W - 70;
  g.fillStyle = '#f1f5ff'; g.font = '800 88px Heebo'; g.fillText('תחזית מזג אוויר', R, 170);
  g.fillStyle = '#93c5fd'; g.font = '700 40px Heebo'; g.fillText('חמישה מודלים מובילים זה לצד זה', R, 235);
  g.fillStyle = '#a9b6cf'; g.font = '500 30px Heebo'; g.fillText('האם ירד גשם, כמה חם יהיה, ועל מי כדאי לסמוך', R, 285);

  // five model cards, as on the forecast page
  const cards = [['אירופי', '2.4', 'גשם קל', '#2563eb'], ['אמריקאי', '1.3', 'גשם קל', '#2563eb'], ['גרמני', '0.8', 'טפטוף', '#22d3ee'],
                 ['קנדי', '1.1', 'גשם קל', '#2563eb'], ['צרפתי', '0', 'יבש', '#334155']];
  const cw = 128, gap = 12, top = 330, ch = 150;
  cards.forEach(([name, mm, word, col], i) => {
    const x = R - (i + 1) * cw - i * gap;
    g.fillStyle = '#111c30'; g.strokeStyle = i === 4 ? '#22304a' : '#2d5bb8'; g.lineWidth = 2;
    g.beginPath(); g.roundRect(x, top, cw, ch, 16); g.fill(); g.stroke();
    g.textAlign = 'center';
    g.fillStyle = '#e2e8f0'; g.font = '700 26px Heebo'; g.fillText(name, x + cw / 2, top + 40);
    g.fillStyle = '#f8fafc'; g.font = '800 44px Heebo'; g.fillText(mm, x + cw / 2, top + 92);
    g.fillStyle = col; g.beginPath(); g.roundRect(x + 14, top + 108, cw - 28, 30, 15); g.fill();
    g.fillStyle = col === '#22d3ee' ? '#06222a' : '#fff'; g.font = '700 19px Heebo'; g.fillText(word, x + cw / 2, top + 130);
  });
  g.textAlign = 'right';
  g.fillStyle = '#cbd5e1'; g.font = '500 28px Heebo'; g.fillText('4 מתוך 5 מודלים צופים גשם', R, 530);

  // address, bottom left
  g.direction = 'ltr'; g.textAlign = 'left';
  g.fillStyle = '#93c5fd'; g.font = '700 30px Heebo'; g.fillText('numbersguys.com/weather', 70, 560);
  return c.toDataURL('image/jpeg', 0.9);
};
