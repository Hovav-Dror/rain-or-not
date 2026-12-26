/* Loaded on demand, one station at a time. No chart dependency or local history cache. */
(function (R) {
  'use strict';
  const metrics = {
    temp: ['טמפרטורה', '°C', 'lo', 'hi'], rain: ['גשם', 'מ״מ', 'rain'],
    humidity: ['לחות', '%', 'rhLo', 'rhHi'], wind: ['רוח מרבית', 'קמ״ש', 'wind'],
    gust: ['משב מרבי', 'קמ״ש', 'gust'], dew: ['נקודת טל מרבית', '°C', 'dew'],
    solar: ['קרינה מצטברת', 'MJ/m²', 'solar'], evap: ['התאדות', 'מ״מ', 'evap'],
    peakSolar: ['קרינת שיא', 'W', 'peakSolar'], avgWind: ['רוח ממוצעת', 'קמ״ש', 'avgWind'],
    gusts: ['משבי רוח', 'קמ״ש', 'gusts'], cold: ['שעות קור', 'שעות', 'cold']
  };
  const finite = Number.isFinite, fmt = v => finite(v) ? +v.toFixed(2) : '–';
  const date = d => d.split('-').reverse().join('.');
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
  const prev = d => (Number(d.slice(0, 4)) - 1) + d.slice(4);
  const wet = v => v >= 0.1;
  function candidates(stations, loc, metric, a, b) {
    const keys = metrics[metric].slice(2);
    return stations.filter(s => finite(s.lat) && finite(s.lon)).map(s => {
      const km = R.distKm(s, loc);
      const last = keys.map(k => s.fields[k]).sort()[0];
      const height = finite(loc.elevation) && finite(s.height) ? Math.abs(loc.elevation - s.height) / 100 : 0;
      const coverage = Math.min(...keys.map(k => s.coverage?.[k] ?? 1));
      const gap = last ? Math.max(0, days(last, b) - 1) : Infinity;
      return { ...s, km, score: km + height + 10*(1-coverage) + Math.min(30, gap) + (s.first > a ? 5 : 0) };
    }).filter(s => s.km <= 25 && keys.every(k => s.fields[k]))
      .sort((x,y) => x.score - y.score);
  }

  function insights(data, end) {
    const items = [];
    const year = +end.slice(0,4), month = end.slice(0,7) + '-01';
    const season = (year - (end.slice(5,7) < '09' ? 1 : 0)) + '-09-01';
    const sum = (a,b) => {
      let n = 0;
      for (let d = a; d <= b; d = R.addDays(d,1)) {
        if (!finite(data[d]?.rain)) return null;
        n += data[d].rain;
      }
      return n;
    };
    let dry = 0, d = end;
    while (finite(data[d]?.rain) && !wet(data[d].rain)) { dry++; d = R.addDays(d,-1); }
    if (wet(data[d]?.rain)) items.push('גשם אחרון ב־' + date(d) + ' · ' + dry + ' ימים יבשים מאז');
    else if (dry) items.push('לפחות ' + dry + ' ימים יבשים ברצף');
    for (const [title,a] of [['מתחילת החודש',month],['מ־1 בספטמבר',season]]) {
      const n = sum(a,end), p = end.endsWith('-02-29') ? null : sum(prev(a),prev(end));
      if (n != null) items.push(title + ' ' + fmt(n) + ' מ״מ' + (p == null ? '' : ' לעומת ' + fmt(p) + ' מ״מ בתקופה המקבילה אשתקד'));
    }
    const old = data[prev(end)];
    if (finite(old?.lo) && finite(old.hi)) items.push('לפני שנה באותו יום ' + fmt(old.lo) + '° עד ' + fmt(old.hi) + '°');
    const yearRows = Object.entries(data).filter(([key,r]) => key >= year + '-01-01' && key <= end && finite(r.lo) && finite(r.hi));
    if (yearRows.length) {
      const hot = yearRows.reduce((x,y) => x[1].hi > y[1].hi ? x : y);
      const cold = yearRows.reduce((x,y) => x[1].lo < y[1].lo ? x : y);
      items.push('מתוך ' + yearRows.length + ' ימים שנמדדו השנה, השיא היה ' + fmt(hot[1].hi) + '° ב־' + date(hot[0]) +
        ' והשפל ' + fmt(cold[1].lo) + '° ב־' + date(cold[0]));
    }
    const weekly = e => {
      const highs = Array.from({length:7}, (_,i) => data[R.addDays(e,-i)]?.hi);
      return highs.every(finite) ? highs.reduce((a,b) => a+b,0)/7 : null;
    };
    const week = weekly(end), past = [];
    for (let i = 1, e = prev(end); i <= 10; i++, e = prev(e)) {
      const v = weekly(e);
      if (v != null) past.push(v);
    }
    if (week != null && past.length >= 2) items.push('ממוצע השיא היומי השבוע ' + fmt(week) + '° לעומת ' +
      fmt(past.reduce((a,b) => a+b,0)/past.length) + '° בשבוע המקביל ב־' + past.length + ' שנים קודמות');
    return items;
  }

  // Keep local peaks visible at phone width. Never bridge missing days.
  function graph(rows, keys, a, b) {
    const n = days(a,b), bins = Math.min(150,n);
    const points = Array.from({length:bins}, () => []);
    rows.forEach(r => points[Math.floor((days(a,r.d)-1)*bins/n)].push(r));
    const values = rows.flatMap(r => keys.map(k => r[k]));
    const low = Math.min(0,...values), high = Math.max(1,...values);
    const y = v => 114 - 104*(v-low)/(high-low);
    const x = i => 6 + (i+.5)*328/bins;
    const colors = ['#66caff','#ffb454'];
    const lines = keys.map((k,j) => {
      let prevPoint;
      return points.map((group,i) => {
        if (!group.length) { prevPoint = null; return ''; }
        const v = (keys.length === 2 && !j ? Math.min : Math.max)(...group.map(r => r[k]));
        const pt = [x(i), y(v)];
        const segment = prevPoint && days(prevPoint.d,group[0].d) === 2 ?
          `<line x1="${prevPoint.x}" y1="${prevPoint.y}" x2="${pt[0]}" y2="${pt[1]}" stroke="${colors[j]}" stroke-width="1.6"/>` : '';
        prevPoint = { x:pt[0], y:pt[1], d:group.at(-1).d };
        return k === 'rain' ? `<rect x="${pt[0]-130/bins}" y="${pt[1]}" width="${260/bins}" height="${114-pt[1]}" fill="${colors[j]}"/>` :
          segment + `<circle cx="${pt[0]}" cy="${pt[1]}" r="${bins>60?1:2.3}" fill="${colors[j]}"/>`;
      }).join('');
    }).join('');
    return `<svg viewBox="0 0 405 125" aria-hidden="true" dir="ltr">${[high,(high+low)/2,low].map(v =>
      `<path d="M5 ${y(v)}H335" stroke="var(--line2)"/><text direction="ltr" text-anchor="start" x="345" y="${y(v)+4}" font-size="13" fill="currentColor">${fmt(v)}</text>`).join('')}${lines}</svg>
      <div dir="ltr" class="hist-axis"><span>${date(a)}</span><span>${date(b)}</span></div>
      <small>${keys.length === 2 ? '🔵 מינימום · 🟠 מקסימום' : ''} ${n>bins ? '· הגרף מציג ערכי קיצון לקבוצות ימים' : ''}</small>`;
  }

  let active = false, stations = [], metric = 'temp', range = '30', selected = '', from, until;
  let request, cached;
  const box = () => R.$('#tab-history');
  const yesterday = () => R.addDays(R.todayStr(), -1);
  const source = s => s.key.startsWith('ims-') ? 'השירות המטאורולוגי · דגימות שעתיות או תכופות יותר' : 'משרד החקלאות דרך גרסאות לעם';
  const label = s => R.esc(s.he) + ' · ' + s.km.toFixed(1) + ' ק״מ' + (finite(s.height) ? ' · גובה ' + s.height + ' מ׳' : '');
  const options = (items, value) => items.map(([k,v]) => `<option value="${R.esc(k)}"${k === value ? ' selected' : ''}>${v}</option>`).join('');
  function render(data, a, b) {
    const [,unit,...keys] = metrics[metric];
    const rows = Object.entries(data).filter(([d,r]) => d >= a && d <= b && keys.every(k => finite(r[k])))
      .map(([d,r]) => ({ ...r, d })).sort((x,y) => x.d.localeCompare(y.d));
    const target = R.$('#hist-result');
    if (!rows.length) { target.textContent = 'אין מדידות בטווח הזה. אפשר לבחור תחנה אחרת או להרחיב את התקופה.'; return; }
    const n = days(a,b), complete = rows.length === n;
    const min = rows.reduce((x,y) => x[keys[0]] < y[keys[0]] ? x : y);
    const k = keys.at(-1), max = rows.reduce((x,y) => x[k] > y[k] ? x : y);
    const sum = ['rain','solar','evap','cold'].includes(metric);
    const reading = v => `<bdi dir="ltr">${fmt(v)} ${unit}</bdi>`;
    const title = sum ? reading(rows.reduce((s,r) => s+r[k],0)) + (complete ? ' בסך הכול' : ' בימים שנמדדו בלבד') :
      `מינימום ${reading(min[keys[0]])} · ${date(min.d)}`;
    const notes = insights(data,b);
    const day = rows.at(-1);
    const daily = Object.values(metrics).filter(([,u,...ks]) => ks.every(k => finite(day[k])))
      .map(([title,unit,...ks]) => `<div class="hist-axis"><span>${title}</span><bdi dir="ltr">${ks.map(k => fmt(day[k])).join(' – ')} ${unit}</bdi></div>`).join('');
    target.innerHTML = `<h3>${title}</h3><div>שיא ${reading(max[k])} · ${date(max.d)}
      ${metric === 'rain' ? ' · ' + rows.filter(r => wet(r.rain)).length + ' ימי גשם' : ''}</div>
      <small class="muted">נמדדו ${rows.length} מתוך ${n} ימים${complete ? '' : ' · חסרים נתונים'}</small>
      ${graph(rows,keys,a,b)}
      <details><summary>כל המדדים בתחנה · ${date(day.d)}</summary>${daily}</details>
      ${notes.length ? '<h3>בתחנה עד ' + date(b) + '</h3><ul>' + notes.map(s => '<li>'+s+'</li>').join('')+'</ul>' : ''}
      <details class="hist-table"><summary>מדידות יומיות · <bdi dir="ltr">${unit}</bdi></summary><div id="hist-days"></div></details>`;
    const detail = target.querySelector('.hist-table');
    let count = 0;
    function page() {
      const list = target.querySelector('#hist-days');
      list.querySelector('button')?.remove();
      const chunk = rows.slice(Math.max(0, rows.length-count-31),rows.length-count).reverse();
      count += chunk.length;
      list.insertAdjacentHTML('beforeend', chunk.map(r => `<div class="hist-axis"><time>${date(r.d)}</time><bdi dir="ltr">${keys.map(k => fmt(r[k])).join(' / ')} ${unit}</bdi></div>`).join('') +
        (count < rows.length ? '<button class="chip">ימים קודמים</button>' : ''));
      list.querySelector('button')?.addEventListener('click', page);
    }
    detail.addEventListener('toggle', () => { if (detail.open && !count) page(); });
  }

  function unpack(data) {
    if (!Array.isArray(data?.values) || !Array.isArray(data.keys)) return data;
    const rows = {};
    for (const [offset,...values] of data.values) {
      const row = {};
      data.keys.forEach((k,i) => { if (finite(values[i])) row[k] = values[i]; });
      rows[R.addDays(data.start,offset)] = row;
    }
    return rows;
  }
  async function get(file, signal) {
    const res = await fetch('ims/history/' + file + '.json', {signal});
    if (!res.ok) throw Error('history');
    return unpack(await res.json());
  }
  async function draw() {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    const b = range === 'custom' ? until : yesterday();
    const a = range === 'custom' ? from : range === '0' ? '1900-01-01' : R.addDays(b,1-Number(range));
    const near = k => candidates(stations,R.state.loc,k,a,b);
    const has = (s,k) => metrics[k].slice(2).every(field => s.fields[field]);
    const choices = Object.entries(metrics).filter(([k]) => stations.some(s => has(s,k)));
    if (!choices.length) { box().textContent = 'אין מדידות זמינות.'; return; }
    if (!metrics[metric] || !choices.some(([k]) => metric === k)) metric = choices[0][0];
    const list = near(metric);
    const others = stations.filter(s => has(s,metric) && !list.some(l => l.key === s.key))
      .sort((x,y) => x.he.localeCompare(y.he,'he'));
    const st = list.find(s => s.key === selected) || others.find(s => s.key === selected) || list[0];
    if (st?.key !== selected) selected = '';
    const auto = list.length ? 'אוטומטי · '+label(list[0]) : 'אין תחנה קרובה · בחירה ידנית';
    const stationOptions = options([['',auto],...list.map(s => [s.key,label(s)])], selected) +
      (others.length ? '<optgroup label="תחנות נוספות בארץ">'+options(others.map(s => [s.key,R.esc(s.he) +
        (finite(s.lat) && finite(s.lon) ? ' · '+R.distKm(s,R.state.loc).toFixed(1)+' ק״מ' : ' · ללא מיקום מדויק')]),selected)+'</optgroup>' : '');
    box().innerHTML = `<h2>היסטוריה · ${R.esc(R.state.loc.name)}</h2>
      <div class="hist-select"><label>מדד<select id="hist-metric">${options(choices.map(([k,v]) => [k,v[0]]),metric)}</select></label>
      <label>תקופה<select id="hist-range">${options([['7','שבוע'],['30','30 יום'],['90','90 יום'],['365','365 יום'],['0','הכול'],['custom','בחירת תאריכים']],range)}</select></label></div>
      ${range === 'custom' ? `<div class="hist-select"><label>מיום<input id="hist-a" type="date" min="1900-01-01" value="${from}" max="${yesterday()}"></label><label>עד יום<input id="hist-b" type="date" min="1900-01-01" value="${until}" max="${yesterday()}"></label></div>` : ''}
      <label>תחנת מדידה<select id="hist-station">${stationOptions}</select></label>
      <small class="muted">${st ? source(st)+' · '+date(st.first)+' עד '+date(st.last)+' · המדידות בתחנה עשויות להיות שונות מהמיקום שלך' : 'אין מדד זה בטווח 25 ק״מ. אפשר לבחור תחנה אחרת בארץ.'}</small>
      <div id="hist-result" aria-live="polite">טוען מדידות…</div>`;
    box().onchange = e => {
      const v = e.target.value;
      switch (e.target.id) {
        case 'hist-metric': metric=v; break;
        case 'hist-range': range=v; break;
        case 'hist-station': selected=v; break;
        case 'hist-a': from=v; break;
        case 'hist-b': until=v; break;
        default: return;
      }
      draw();
    };
    if (!st) { R.$('#hist-result').textContent = ''; return; }
    if (!a || !b || a > b || b > yesterday() || a < '1900-01-01') { R.$('#hist-result').textContent = 'יש לבחור טווח תקין עד אתמול.'; return; }
    try {
      const data = cached?.key === st.key ? cached.data : await get(st.key,signal);
      if (signal.aborted) return;
      cached = { key:st.key, data };
      render(data,range === '0' ? st.first : a,range === '0' ? st.last : b);
    } catch {
      if (!signal.aborted) R.$('#hist-result').textContent = 'המדידות לא נטענו. אפשר לנסות תחנה אחרת.';
    }
  }
  async function show(on) {
    active = on;
    request?.abort();
    cached = null;
    selected = '';
    if (!on) { box().innerHTML = ''; stations = []; return; }
    if (!from) { until = yesterday(); from = R.addDays(until,-29); }
    request = new AbortController();
    const {signal} = request;
    box().textContent = 'מאתר תחנות קרובות…';
    const lists = await Promise.all(['ims','agro'].map(k => get(k,signal).catch(() => [])));
    if (signal.aborted) return;
    stations = lists.flat().filter(s => /^(ims|agro)-[a-zA-Z0-9_-]+$/.test(s.key));
    if (!stations.length) {
      box().innerHTML = 'נתוני התחנות אינם זמינים כרגע. <button class="chip">לנסות שוב</button>';
      box().querySelector('button').onclick = () => show(true);
      return;
    }
    await draw();
  }
  R.onLoc(() => { if (active) show(true); });
  R.historyView = { show, candidates, insights, unpack };
})(window.R);
