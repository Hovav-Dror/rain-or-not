/* Minimal responsive SVG charts. */
(function (R) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';

  function niceMax(v) {
    if (!(v > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }

  /**
   * Line chart.
   * opts: { x: [labels], series: [{name,color,values,width,dash}], ref: {value,label,color}, yMax, yFmt, yLabel }
   * x runs left→right; caller decides order.
   */
  R.lineChart = function (box, opts) {
    box.classList.add('fig');
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('direction', 'ltr');
    box.innerHTML = ''; box.appendChild(svg);
    const draw = () => {
      const W = box.clientWidth, H = box.clientHeight;
      if (!W || !H) return;
      const m = { l: 44, r: W < 520 ? 12 : 92, t: 14, b: 34 };
      const iw = W - m.l - m.r, ih = H - m.t - m.b;
      const all = opts.series.flatMap(s => s.values).filter(v => v != null);
      if (opts.ref && opts.ref.value != null) all.push(opts.ref.value);
      if (!all.length) { svg.innerHTML = ''; return; }  // nothing to draw (and Math.min() of nothing is Infinity)
      let yMin = 0, yMax;
      if (opts.yAuto) {
        // Temperature-style axis: whole-degree range around the data, at least 4 units tall.
        const lo = Math.min(...all), hi = Math.max(...all);
        const st = Math.max(1, Math.ceil((hi - lo + 2) / 4));   // whole-degree gridline step, 4 bands
        yMin = Math.round((lo + hi) / 2 - 2 * st); yMax = yMin + 4 * st;
      } else yMax = opts.yMax != null ? opts.yMax : niceMax(Math.max(...all, 0.1) * 1.08);
      const n = opts.x.length;
      const X = i => m.l + (n === 1 ? iw / 2 : i * iw / (n - 1));
      const Y = v => m.t + ih - ((Math.min(Math.max(v, yMin), yMax) - yMin) / (yMax - yMin)) * ih;
      const fmt = opts.yFmt || (v => +v.toFixed(2));
      let s = '';
      for (let k = 0; k <= 4; k++) {
        const v = yMin + (yMax - yMin) * k / 4, y = Y(v);
        s += `<line x1="${m.l}" x2="${m.l + iw}" y1="${y}" y2="${y}" class="grid"/>`;
        s += `<text x="${m.l - 8}" y="${y + 4}" text-anchor="end" class="ax">${R.esc(fmt(v))}</text>`;
      }
      const step = W < 520 && n > 6 ? 2 : 1;
      opts.x.forEach((lab, i) => {
        if ((n - 1 - i) % step) return;
        s += `<text x="${X(i)}" y="${H - 10}" text-anchor="middle" class="ax">${R.esc(lab)}</text>`;
      });
      if (opts.ref && opts.ref.value != null) {
        const y = Y(opts.ref.value);
        s += `<line x1="${m.l}" x2="${m.l + iw}" y1="${y}" y2="${y}" class="ref"/>`;
        s += `<text x="${m.l + 6}" y="${y - 6}" class="reflab">${R.esc(opts.ref.label)}</text>`;
      }
      const ends = [];
      opts.series.forEach(se => {
        let d = '', pen = false;
        se.values.forEach((v, i) => {
          if (v == null) { pen = false; return; }
          d += (pen ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1);
          pen = true;
        });
        s += `<path d="${d}" fill="none" stroke="${se.color}" stroke-width="${se.width || 2.25}" ${se.dash ? 'stroke-dasharray="5 4"' : ''} stroke-linejoin="round" stroke-linecap="round"/>`;
        se.values.forEach((v, i) => { if (v != null) s += `<circle cx="${X(i)}" cy="${Y(v)}" r="3.2" fill="${se.color}"><title>${R.esc(se.name)} · ${R.esc(opts.x[i])}: ${R.esc(fmt(v))}</title></circle>`; });
        let li = se.values.length - 1;
        while (li >= 0 && se.values[li] == null) li--;
        if (li >= 0) ends.push({ y: Y(se.values[li]), x: X(li), name: se.name, color: se.color });
      });
      if (W >= 520) {
        ends.sort((a, b) => a.y - b.y);
        for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
        const lim = m.t + ih + 4;
        for (let i = ends.length - 1; i >= 0; i--) { const cap = i === ends.length - 1 ? lim : ends[i + 1].y - 14; if (ends[i].y > cap) ends[i].y = cap; }
        ends.forEach(e => { s += `<text x="${m.l + iw + 8}" y="${e.y + 4}" class="endlab" fill="${e.color}">${R.esc(e.name)}</text>`; });
      }
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.innerHTML = s;
    };
    if (box._ro) box._ro.disconnect();
    box._ro = new ResizeObserver(draw);
    box._ro.observe(box);
    draw();
  };

  /** HTML legend for chart series. */
  R.legend = series => `<div class="legend">${series.map(s =>
    `<span><i style="background:${s.color}${s.dash ? ';opacity:.6' : ''}"></i>${R.esc(s.name)}</span>`).join('')}</div>`;
})(window.R);
